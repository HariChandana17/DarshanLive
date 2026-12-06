import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const HOST_COOKIE_NAME = 'darshan_host_session';
const HOST_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

type Role = 'host' | 'viewer';
type ReactionKind = 'namaste' | 'diya' | 'flower' | 'heart';
type VideoQuality = '480p' | '720p' | '1080p';
type ViewerQuality = 'auto' | VideoQuality;

interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  role: Role;
  text: string;
  timestamp: number;
}

interface ViewerEntry {
  id: string;
  name: string;
  ws: WebSocket;
  preferredQuality: ViewerQuality;
}

interface RoomState {
  id: string;
  title: string;
  hostName: string;
  hostId: string | null;
  hostWs: WebSocket | null;
  hostPinHash: string | null;
  activeHostTokenId: string | null;
  hostQuality: VideoQuality;
  isLive: boolean;
  hostMicMuted: boolean;
  hostMuteAudioActive: boolean;
  startedAt: number | null;
  viewers: Map<string, ViewerEntry>;
  chatHistory: ChatMessage[];
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  hostGraceTimer: ReturnType<typeof setTimeout> | null;
}

interface ClientMeta {
  clientId: string;
  roomId: string;
  role: Role;
  name: string;
  msgTimestamps: number[];
  isAlive: boolean;
}

interface HostCookiePayload {
  roomId: string;
  hostTokenId: string;
  hostName: string;
  title: string;
  quality: VideoQuality;
  exp: number;
}

const rooms = new Map<string, RoomState>();
const clientMetaMap = new Map<WebSocket, ClientMeta>();
const wsHostSessionMap = new Map<WebSocket, HostCookiePayload | null>();

const DEFAULT_ICE_SERVERS: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

function getIceServers() {
  const raw = process.env.ICE_SERVERS_JSON?.trim();
  if (!raw) return DEFAULT_ICE_SERVERS;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // Ignore malformed custom ICE config and fall back to defaults
  }
  return DEFAULT_ICE_SERVERS;
}

function sanitizeRoomId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return cleaned.length >= 3 ? cleaned : null;
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function sanitizeQuality(raw: unknown): VideoQuality {
  if (raw === '480p' || raw === '720p' || raw === '1080p') return raw;
  return '720p';
}

function sanitizeViewerQuality(raw: unknown): ViewerQuality {
  if (raw === 'auto' || raw === '480p' || raw === '720p' || raw === '1080p') return raw;
  return 'auto';
}

function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  try {
    const expectedBuf = Buffer.from(hexHash, 'hex');
    const actualBuf = crypto.scryptSync(pin, salt, 32);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

function signHostCookie(payload: HostCookiePayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyHostCookieToken(token: string | undefined): HostCookiePayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const data = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as HostCookiePayload;
    if (!parsed || typeof parsed.roomId !== 'string' || typeof parsed.hostTokenId !== 'string') {
      return null;
    }
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isTrustedOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  const expectedHost = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && expectedHost) {
    try {
      const parsed = new URL(origin);
      if (parsed.host === expectedHost.split(',')[0].trim()) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  return req.headers['x-requested-with'] === 'DarshanLive' || !origin;
}

function setHostCookieHeader(req: Request, res: Response, tokenValue: string) {
  const isSecureContext =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    req.hostname === 'localhost' ||
    req.hostname === '127.0.0.1';

  const parts = [
    `${HOST_COOKIE_NAME}=${encodeURIComponent(tokenValue)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(HOST_SESSION_TTL_MS / 1000)}`,
  ];
  if (isSecureContext) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearHostCookieHeader(req: Request, res: Response) {
  const isSecureContext =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    req.hostname === 'localhost' ||
    req.hostname === '127.0.0.1';

  const parts = [`${HOST_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isSecureContext) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getOrCreateRoom(roomId: string): RoomState {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      id: roomId,
      title: 'Family Puja Live',
      hostName: 'Family Host',
      hostId: null,
      hostWs: null,
      hostPinHash: null,
      activeHostTokenId: null,
      hostQuality: '720p',
      isLive: false,
      hostMicMuted: false,
      hostMuteAudioActive: false,
      startedAt: null,
      viewers: new Map(),
      chatHistory: [],
      cleanupTimer: null,
      hostGraceTimer: null,
    };
    rooms.set(roomId, room);
  }
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  return room;
}

function getPublicRoomSummary(room: RoomState) {
  return {
    roomId: room.id,
    title: room.title,
    hostName: room.hostName,
    hostConnected: Boolean(room.hostWs && room.hostWs.readyState === WebSocket.OPEN),
    hasPin: Boolean(room.hostPinHash),
    hostQuality: room.hostQuality,
    isLive: room.isLive,
    hostMicMuted: room.hostMicMuted,
    hostMuteAudioActive: room.hostMuteAudioActive,
    startedAt: room.startedAt,
    viewerCount: room.viewers.size,
  };
}

function sendJson(ws: WebSocket | null, payload: unknown) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify(payload));
}

function broadcastRoom(room: RoomState, payload: unknown) {
  const encoded = JSON.stringify(payload);
  if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN) {
    room.hostWs.send(encoded);
  }
  for (const viewer of room.viewers.values()) {
    if (viewer.ws.readyState === WebSocket.OPEN) {
      viewer.ws.send(encoded);
    }
  }
}

function scheduleCleanupIfEmpty(room: RoomState) {
  const hasHost = Boolean(room.hostWs && room.hostWs.readyState === WebSocket.OPEN);
  if (hasHost || room.viewers.size > 0) return;
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  room.cleanupTimer = setTimeout(() => {
    const current = rooms.get(room.id);
    if (!current) return;
    const stillHasHost = Boolean(current.hostWs && current.hostWs.readyState === WebSocket.OPEN);
    if (!stillHasHost && current.viewers.size === 0) {
      rooms.delete(room.id);
    }
  }, 15 * 60 * 1000);
}

function handleDisconnect(ws: WebSocket) {
  const meta = clientMetaMap.get(ws);
  if (!meta) return;
  clientMetaMap.delete(ws);

  const room = rooms.get(meta.roomId);
  if (!room) return;

  if (meta.role === 'host' && room.hostWs === ws) {
    room.hostWs = null;
    room.hostId = null;

    if (room.isLive) {
      // Keep live state briefly so an accidental refresh restores seamlessly
      if (room.hostGraceTimer) clearTimeout(room.hostGraceTimer);
      room.hostGraceTimer = setTimeout(() => {
        const current = rooms.get(meta.roomId);
        if (!current || (current.hostWs && current.hostWs.readyState === WebSocket.OPEN)) return;
        current.isLive = false;
        current.startedAt = null;
        broadcastRoom(current, { type: 'room:state', state: getPublicRoomSummary(current) });
        scheduleCleanupIfEmpty(current);
      }, 10000);
    } else {
      broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });
    }
  } else if (meta.role === 'viewer') {
    room.viewers.delete(meta.clientId);
    if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN) {
      sendJson(room.hostWs, { type: 'viewer:left', viewerId: meta.clientId });
    }
    broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });
  }

  scheduleCleanupIfEmpty(room);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/ice-config', (_req, res) => {
    res.json({ iceServers: getIceServers() });
  });

  app.get('/api/rooms/:roomId', (req, res) => {
    const roomId = sanitizeRoomId(req.params.roomId);
    if (!roomId) {
      res.status(400).json({ error: 'Invalid room code' });
      return;
    }
    const room = rooms.get(roomId);
    if (!room) {
      res.json({ exists: false, roomId });
      return;
    }
    res.json({ exists: true, ...getPublicRoomSummary(room) });
  });

  app.get('/api/host/session', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const payload = verifyHostCookieToken(cookies[HOST_COOKIE_NAME]);
    if (!payload) {
      res.json({ authenticated: false });
      return;
    }
    const existingRoom = rooms.get(payload.roomId);
    if (existingRoom && existingRoom.activeHostTokenId && existingRoom.activeHostTokenId !== payload.hostTokenId) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      session: {
        roomId: payload.roomId,
        hostName: payload.hostName,
        title: payload.title,
        quality: payload.quality,
        hasPin: Boolean(existingRoom?.hostPinHash),
      },
    });
  });

  app.post('/api/host/session', (req, res) => {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }

    const roomId = sanitizeRoomId(req.body?.roomId);
    const hostName = sanitizeText(req.body?.name, 40) || 'Family Host';
    const title = sanitizeText(req.body?.title, 80) || 'Family Puja & Aarti';
    const pin = sanitizeText(req.body?.pin, 20);
    const quality = sanitizeQuality(req.body?.quality);

    if (!roomId) {
      res.status(400).json({ error: 'Please enter a valid room code (at least 3 letters or numbers).' });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const existingCookie = verifyHostCookieToken(cookies[HOST_COOKIE_NAME]);
    const room = getOrCreateRoom(roomId);

    const cookieOwnsRoom =
      Boolean(existingCookie && existingCookie.roomId === roomId) &&
      (!room.activeHostTokenId || existingCookie?.hostTokenId === room.activeHostTokenId);

    if (!cookieOwnsRoom) {
      if (room.hostPinHash) {
        if (!pin || !verifyPin(pin, room.hostPinHash)) {
          res.status(401).json({
            error: 'This room is protected by a Host PIN. Enter the matching PIN or choose another room code.',
          });
          return;
        }
      } else if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN) {
        res.status(409).json({
          error: 'Another host is currently using this room without a PIN. Choose a different room code.',
        });
        return;
      }
    }

    if (pin && (!room.hostPinHash || cookieOwnsRoom)) {
      if (pin.length < 4) {
        res.status(400).json({ error: 'Host PIN must be at least 4 characters.' });
        return;
      }
      room.hostPinHash = hashPin(pin);
    }

    const hostTokenId = cookieOwnsRoom && existingCookie ? existingCookie.hostTokenId : crypto.randomUUID();
    room.activeHostTokenId = hostTokenId;
    room.hostName = hostName;
    room.title = title;
    room.hostQuality = quality;

    const cookiePayload: HostCookiePayload = {
      roomId,
      hostTokenId,
      hostName,
      title,
      quality,
      exp: Date.now() + HOST_SESSION_TTL_MS,
    };
    setHostCookieHeader(req, res, signHostCookie(cookiePayload));

    res.json({
      ok: true,
      session: {
        roomId,
        hostName,
        title,
        quality,
        hasPin: Boolean(room.hostPinHash),
      },
    });
  });

  app.delete('/api/host/session', (req, res) => {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    clearHostCookieHeader(req, res);
    res.json({ ok: true });
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 64 * 1024,
  });

  const heartbeatInterval = setInterval(() => {
    for (const [ws, meta] of clientMetaMap.entries()) {
      if (!meta.isAlive) {
        ws.terminate();
        handleDisconnect(ws);
        continue;
      }
      meta.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }, 25000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  wss.on('connection', (ws, req) => {
    const cookies = parseCookies(req.headers.cookie);
    const cookieSession = verifyHostCookieToken(cookies[HOST_COOKIE_NAME]);
    wsHostSessionMap.set(ws, cookieSession);

    ws.on('pong', () => {
      const meta = clientMetaMap.get(ws);
      if (meta) meta.isAlive = true;
    });

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'room:join') {
        if (clientMetaMap.has(ws)) {
          handleDisconnect(ws);
        }

        const roomId = sanitizeRoomId(msg.roomId);
        const role: Role = msg.role === 'host' ? 'host' : 'viewer';
        const name = sanitizeText(msg.name, 40) || (role === 'host' ? 'Family Host' : 'Family Guest');

        if (!roomId) {
          sendJson(ws, { type: 'error', message: 'Please enter a valid room code (at least 3 letters or numbers).' });
          return;
        }

        const room = getOrCreateRoom(roomId);

        if (role === 'host') {
          const pin = sanitizeText(msg.pin, 20);
          const wsCookie = wsHostSessionMap.get(ws);
          const hasMatchingCookie =
            Boolean(wsCookie && wsCookie.roomId === roomId) &&
            (!room.activeHostTokenId || wsCookie?.hostTokenId === room.activeHostTokenId);
          const hasMatchingPin = Boolean(room.hostPinHash && pin && verifyPin(pin, room.hostPinHash));

          if (room.hostPinHash && !hasMatchingCookie && !hasMatchingPin) {
            sendJson(ws, {
              type: 'error',
              message: 'Incorrect or missing Host PIN for this room.',
            });
            return;
          }

          if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN) {
            if (hasMatchingCookie || hasMatchingPin) {
              // Cleanly supersede stale host connection after page refresh or takeover
              const oldWs = room.hostWs;
              clientMetaMap.delete(oldWs);
              sendJson(oldWs, { type: 'session:replaced' });
              oldWs.close();
            } else {
              sendJson(ws, {
                type: 'error',
                message: 'Another host is already streaming in this room. Enter the Host PIN or use a different room code.',
              });
              return;
            }
          }

          if (room.hostGraceTimer) {
            clearTimeout(room.hostGraceTimer);
            room.hostGraceTimer = null;
          }

          const clientId = crypto.randomUUID();
          const title = sanitizeText(msg.title, 80);
          if (title) room.title = title;
          room.hostName = name;
          room.hostId = clientId;
          room.hostWs = ws;
          if (msg.quality) {
            room.hostQuality = sanitizeQuality(msg.quality);
          }

          clientMetaMap.set(ws, {
            clientId,
            roomId,
            role: 'host',
            name,
            msgTimestamps: [],
            isAlive: true,
          });

          const viewerList = Array.from(room.viewers.values()).map((v) => ({
            id: v.id,
            name: v.name,
            quality: v.preferredQuality,
          }));

          sendJson(ws, {
            type: 'room:joined',
            clientId,
            role: 'host',
            state: getPublicRoomSummary(room),
            chatHistory: room.chatHistory,
            viewers: viewerList,
          });

          broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });
          return;
        }

        // Viewer joining
        const clientId = crypto.randomUUID();
        const preferredQuality = sanitizeViewerQuality(msg.quality);
        room.viewers.set(clientId, { id: clientId, name, ws, preferredQuality });
        clientMetaMap.set(ws, {
          clientId,
          roomId,
          role: 'viewer',
          name,
          msgTimestamps: [],
          isAlive: true,
        });

        sendJson(ws, {
          type: 'room:joined',
          clientId,
          role: 'viewer',
          state: getPublicRoomSummary(room),
          chatHistory: room.chatHistory,
        });

        broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });

        if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN && room.isLive) {
          sendJson(room.hostWs, {
            type: 'viewer:joined',
            viewerId: clientId,
            viewerName: name,
            quality: preferredQuality,
          });
        }
        return;
      }

      const meta = clientMetaMap.get(ws);
      if (!meta) return;
      const room = rooms.get(meta.roomId);
      if (!room) return;

      if (msg.type === 'stream:status') {
        if (meta.role !== 'host' || room.hostWs !== ws) return;
        if (typeof msg.isLive === 'boolean') {
          const nextLive = msg.isLive;
          if (nextLive && !room.isLive) {
            room.startedAt = Date.now();
          } else if (!nextLive) {
            room.startedAt = null;
          }
          room.isLive = nextLive;
        }
        if (typeof msg.micMuted === 'boolean') {
          room.hostMicMuted = msg.micMuted;
        }
        if (typeof msg.muteAudioActive === 'boolean') {
          room.hostMuteAudioActive = msg.muteAudioActive;
        }
        if (msg.quality) {
          room.hostQuality = sanitizeQuality(msg.quality);
        }
        const title = sanitizeText(msg.title, 80);
        if (title) room.title = title;

        broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });

        if (msg.isLive === true) {
          sendJson(room.hostWs, {
            type: 'viewer:sync',
            viewers: Array.from(room.viewers.values()).map((v) => ({
              id: v.id,
              name: v.name,
              quality: v.preferredQuality,
            })),
          });
        }
        return;
      }

      if (msg.type === 'stream:request-offer') {
        if (meta.role !== 'viewer') return;
        const viewer = room.viewers.get(meta.clientId);
        if (viewer && msg.quality) {
          viewer.preferredQuality = sanitizeViewerQuality(msg.quality);
        }
        if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN && room.isLive) {
          sendJson(room.hostWs, {
            type: 'viewer:joined',
            viewerId: meta.clientId,
            viewerName: meta.name,
            forceReset: Boolean(msg.forceReset),
            quality: viewer?.preferredQuality ?? 'auto',
          });
        }
        return;
      }

      if (msg.type === 'stream:quality') {
        if (meta.role !== 'viewer') return;
        const viewer = room.viewers.get(meta.clientId);
        if (!viewer) return;
        const nextQuality = sanitizeViewerQuality(msg.quality);
        viewer.preferredQuality = nextQuality;
        if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN && room.isLive) {
          sendJson(room.hostWs, {
            type: 'viewer:quality',
            viewerId: meta.clientId,
            quality: nextQuality,
          });
        }
        return;
      }

      if (msg.type === 'webrtc:offer') {
        if (meta.role !== 'host' || room.hostWs !== ws) return;
        const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
        const viewer = room.viewers.get(targetId);
        if (viewer) {
          sendJson(viewer.ws, {
            type: 'webrtc:offer',
            fromId: meta.clientId,
            sdp: msg.sdp,
          });
        }
        return;
      }

      if (msg.type === 'webrtc:answer') {
        if (meta.role !== 'viewer') return;
        if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN) {
          sendJson(room.hostWs, {
            type: 'webrtc:answer',
            fromId: meta.clientId,
            sdp: msg.sdp,
          });
        }
        return;
      }

      if (msg.type === 'webrtc:ice') {
        if (meta.role === 'host' && room.hostWs === ws) {
          const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
          const viewer = room.viewers.get(targetId);
          if (viewer) {
            sendJson(viewer.ws, {
              type: 'webrtc:ice',
              fromId: meta.clientId,
              candidate: msg.candidate,
            });
          }
        } else if (meta.role === 'viewer') {
          if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN) {
            sendJson(room.hostWs, {
              type: 'webrtc:ice',
              fromId: meta.clientId,
              candidate: msg.candidate,
            });
          }
        }
        return;
      }

      if (msg.type === 'chat:send') {
        const now = Date.now();
        meta.msgTimestamps = meta.msgTimestamps.filter((t) => now - t < 10000);
        if (meta.msgTimestamps.length >= 15) return;
        meta.msgTimestamps.push(now);

        const text = sanitizeText(msg.text, 400);
        if (!text) return;

        const incomingId = sanitizeText(msg.id, 64);
        const messageId = incomingId || crypto.randomUUID();
        if (room.chatHistory.some((m) => m.id === messageId)) return;

        const chatMessage: ChatMessage = {
          id: messageId,
          senderId: meta.clientId,
          senderName: meta.name,
          role: meta.role,
          text,
          timestamp: now,
        };

        room.chatHistory.push(chatMessage);
        if (room.chatHistory.length > 100) {
          room.chatHistory.shift();
        }

        broadcastRoom(room, { type: 'chat:message', message: chatMessage });
        return;
      }

      if (msg.type === 'reaction:send') {
        const kind = msg.kind;
        if (kind !== 'namaste' && kind !== 'diya' && kind !== 'flower' && kind !== 'heart') return;
        broadcastRoom(room, {
          type: 'reaction:event',
          id: crypto.randomUUID(),
          senderName: meta.name,
          kind: kind as ReactionKind,
        });
      }
    });

    ws.on('close', () => {
      wsHostSessionMap.delete(ws);
      handleDisconnect(ws);
    });

    ws.on('error', () => {
      wsHostSessionMap.delete(ws);
      handleDisconnect(ws);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Darshan Live server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
