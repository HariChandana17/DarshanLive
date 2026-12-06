import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

type Role = 'host' | 'viewer';
type ReactionKind = 'namaste' | 'diya' | 'flower' | 'heart';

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
}

interface RoomState {
  id: string;
  title: string;
  hostName: string;
  hostId: string | null;
  hostWs: WebSocket | null;
  isLive: boolean;
  hostMicMuted: boolean;
  startedAt: number | null;
  viewers: Map<string, ViewerEntry>;
  chatHistory: ChatMessage[];
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

interface ClientMeta {
  clientId: string;
  roomId: string;
  role: Role;
  name: string;
  msgTimestamps: number[];
  isAlive: boolean;
}

const rooms = new Map<string, RoomState>();
const clientMetaMap = new Map<WebSocket, ClientMeta>();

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

function getOrCreateRoom(roomId: string): RoomState {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      id: roomId,
      title: 'Family Puja Live',
      hostName: 'Family Host',
      hostId: null,
      hostWs: null,
      isLive: false,
      hostMicMuted: false,
      startedAt: null,
      viewers: new Map(),
      chatHistory: [],
      cleanupTimer: null,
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
    isLive: room.isLive,
    hostMicMuted: room.hostMicMuted,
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
  }, 5 * 60 * 1000);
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
    room.isLive = false;
    room.startedAt = null;
    broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });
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

  wss.on('connection', (ws) => {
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
        // Leave any previous room on the same socket cleanly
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
          if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN) {
            sendJson(ws, {
              type: 'error',
              message: 'Another host is already streaming in this room. Choose a different room code.',
            });
            return;
          }
          const clientId = crypto.randomUUID();
          const title = sanitizeText(msg.title, 80);
          if (title) room.title = title;
          room.hostName = name;
          room.hostId = clientId;
          room.hostWs = ws;
          room.isLive = false;
          room.startedAt = null;

          clientMetaMap.set(ws, {
            clientId,
            roomId,
            role: 'host',
            name,
            msgTimestamps: [],
            isAlive: true,
          });

          sendJson(ws, {
            type: 'room:joined',
            clientId,
            role: 'host',
            state: getPublicRoomSummary(room),
            chatHistory: room.chatHistory,
            viewers: Array.from(room.viewers.values()).map((v) => ({ id: v.id, name: v.name })),
          });

          broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });
          return;
        }

        // Viewer joining
        const clientId = crypto.randomUUID();
        room.viewers.set(clientId, { id: clientId, name, ws });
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
        const title = sanitizeText(msg.title, 80);
        if (title) room.title = title;

        broadcastRoom(room, { type: 'room:state', state: getPublicRoomSummary(room) });

        if (msg.isLive === true) {
          sendJson(room.hostWs, {
            type: 'viewer:sync',
            viewers: Array.from(room.viewers.values()).map((v) => ({ id: v.id, name: v.name })),
          });
        }
        return;
      }

      if (msg.type === 'stream:request-offer') {
        if (meta.role !== 'viewer') return;
        if (room.hostWs && room.hostWs.readyState === WebSocket.OPEN && room.isLive) {
          sendJson(room.hostWs, {
            type: 'viewer:joined',
            viewerId: meta.clientId,
            viewerName: meta.name,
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
      handleDisconnect(ws);
    });

    ws.on('error', () => {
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
