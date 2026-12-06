import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioDeviceOption,
  ChatMessage,
  FloatingBlessing,
  ReactionKind,
  Role,
  RoomSummary,
  VIDEO_QUALITY_OPTIONS,
  VideoQuality,
} from '../types';

interface JoinParams {
  roomId: string;
  role: Role;
  name: string;
  title?: string;
}

const FALLBACK_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function usePujaStream() {
  const [joined, setJoined] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [role, setRole] = useState<Role>('viewer');
  const [clientId, setClientId] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<RoomSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [blessings, setBlessings] = useState<FloatingBlessing[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  // Media states
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [audioDevices, setAudioDevices] = useState<AudioDeviceOption[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [videoQuality, setVideoQuality] = useState<VideoQuality>('720p');
  const [musicMode, setMusicMode] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const joinParamsRef = useRef<JoinParams | null>(null);
  const intentionalLeaveRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>(FALLBACK_ICE);

  const localStreamRef = useRef<MediaStream | null>(null);
  const hostPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const viewerPeerRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());

  useEffect(() => {
    fetch('/api/ice-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceServersRef.current = data.iceServers;
        }
      })
      .catch(() => {
        // Keep fallback STUN servers
      });
  }, []);

  // Live host microphone level meter so host can confirm voice is captured
  useEffect(() => {
    if (!localStream || !micEnabled) {
      setMicLevel(0);
      return;
    }
    const audioTracks = localStream.getAudioTracks();
    if (audioTracks.length === 0) {
      setMicLevel(0);
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let rafId = 0;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          sum += data[i];
        }
        const avg = sum / data.length;
        const normalized = Math.min(100, Math.round((avg / 90) * 100));
        setMicLevel(normalized);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    } catch {
      setMicLevel(0);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (ctx) {
        void ctx.close().catch(() => undefined);
      }
    };
  }, [localStream, micEnabled]);

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const closeAllPeers = useCallback(() => {
    for (const pc of hostPeersRef.current.values()) {
      pc.close();
    }
    hostPeersRef.current.clear();
    if (viewerPeerRef.current) {
      viewerPeerRef.current.close();
      viewerPeerRef.current = null;
    }
    pendingCandidatesRef.current.clear();
  }, []);

  const stopLocalMedia = useCallback(() => {
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    setLocalStream(null);
  }, []);

  const refreshAudioDevices = useCallback(async (activeStream?: MediaStream) => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${idx + 1}`,
        }));
      setAudioDevices(mics);
      const currentAudioTrack = activeStream?.getAudioTracks()[0];
      const currentDeviceId = currentAudioTrack?.getSettings().deviceId;
      if (currentDeviceId) {
        setSelectedMicId(currentDeviceId);
      } else if (mics.length > 0) {
        setSelectedMicId((prev) => prev || mics[0].deviceId);
      }
    } catch {
      // Ignore enumerateDevices failure
    }
  }, []);

  const acquireCamera = useCallback(
    async (opts?: {
      facing?: 'user' | 'environment';
      quality?: VideoQuality;
      chantMode?: boolean;
      micDeviceId?: string;
    }) => {
      const targetFacing = opts?.facing ?? facingMode;
      const targetQuality = opts?.quality ?? videoQuality;
      const targetChant = opts?.chantMode ?? musicMode;
      const targetMicId = opts?.micDeviceId !== undefined ? opts.micDeviceId : selectedMicId;
      const preset = VIDEO_QUALITY_OPTIONS.find((q) => q.value === targetQuality) ?? VIDEO_QUALITY_OPTIONS[1];

      setMediaError(null);
      try {
        let stream: MediaStream;
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: !targetChant,
          autoGainControl: true,
          ...(targetMicId ? { deviceId: { ideal: targetMicId } } : {}),
        };

        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: targetFacing },
              width: { ideal: preset.width },
              height: { ideal: preset.height },
              frameRate: { ideal: 30 },
            },
            audio: audioConstraints,
          });
        } catch {
          // Fallback to permissive constraints if device doesn't support exact facingMode/resolution/deviceId
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true,
          });
        }

        if (stream.getAudioTracks().length === 0) {
          setMediaError('Camera started, but no microphone was detected. Remote viewers will not hear audio.');
        }

        // Preserve mute/video-off states across camera swaps
        stream.getVideoTracks().forEach((t) => {
          t.enabled = cameraEnabled;
        });
        stream.getAudioTracks().forEach((t) => {
          t.enabled = micEnabled;
        });

        // Swap tracks on existing WebRTC connections seamlessly
        const newVideoTrack = stream.getVideoTracks()[0] ?? null;
        const newAudioTrack = stream.getAudioTracks()[0] ?? null;

        for (const pc of hostPeersRef.current.values()) {
          for (const transceiver of pc.getTransceivers()) {
            const kind = transceiver.sender.track?.kind ?? transceiver.receiver.track?.kind;
            if (kind === 'video' && newVideoTrack) {
              await transceiver.sender.replaceTrack(newVideoTrack);
            } else if (kind === 'audio' && newAudioTrack) {
              await transceiver.sender.replaceTrack(newAudioTrack);
            }
          }
        }

        if (localStreamRef.current) {
          for (const oldTrack of localStreamRef.current.getTracks()) {
            oldTrack.stop();
          }
        }

        localStreamRef.current = stream;
        setLocalStream(stream);
        void refreshAudioDevices(stream);
        return stream;
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera and microphone access was blocked. Please allow permissions in your browser settings.'
            : 'Could not access your camera or microphone. Check that no other app is using it.';
        setMediaError(msg);
        return null;
      }
    },
    [cameraEnabled, facingMode, micEnabled, musicMode, refreshAudioDevices, selectedMicId, videoQuality],
  );

  const flushPendingCandidates = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingCandidatesRef.current.get(peerId);
    if (!queued || queued.length === 0) return;
    pendingCandidatesRef.current.delete(peerId);
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale ICE candidate
      }
    }
  }, []);

  const createHostOfferForViewer = useCallback(
    async (viewerId: string) => {
      const stream = localStreamRef.current;
      if (!stream) return;

      const existing = hostPeersRef.current.get(viewerId);
      if (existing) {
        existing.close();
        hostPeersRef.current.delete(viewerId);
      }

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      hostPeersRef.current.set(viewerId, pc);

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'webrtc:ice',
            targetId: viewerId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'closed' || pc.connectionState === 'failed') {
          if (hostPeersRef.current.get(viewerId) === pc) {
            pc.close();
            hostPeersRef.current.delete(viewerId);
          }
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendWs({
          type: 'webrtc:offer',
          targetId: viewerId,
          sdp: pc.localDescription,
        });
      } catch {
        pc.close();
        hostPeersRef.current.delete(viewerId);
      }
    },
    [sendWs],
  );

  const handleOfferAsViewer = useCallback(
    async (fromId: string, sdp: RTCSessionDescriptionInit) => {
      if (viewerPeerRef.current) {
        viewerPeerRef.current.close();
        viewerPeerRef.current = null;
      }

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      viewerPeerRef.current = pc;

      const tracksById = new Map<string, MediaStreamTrack>();

      pc.ontrack = (event) => {
        tracksById.set(event.track.id, event.track);
        if (event.streams && event.streams[0]) {
          for (const t of event.streams[0].getTracks()) {
            tracksById.set(t.id, t);
          }
        }
        // Always pass a fresh MediaStream reference so React updates when both video and audio arrive
        setRemoteStream(new MediaStream(Array.from(tracksById.values())));
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'webrtc:ice',
            targetId: fromId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') {
          sendWs({ type: 'stream:request-offer' });
        }
      };

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingCandidates(fromId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendWs({
          type: 'webrtc:answer',
          targetId: fromId,
          sdp: pc.localDescription,
        });
      } catch {
        pc.close();
        if (viewerPeerRef.current === pc) {
          viewerPeerRef.current = null;
        }
      }
    },
    [flushPendingCandidates, sendWs],
  );

  const connectWebSocket = useCallback(
    (params: JoinParams) => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }

      setConnecting(true);
      setError(null);

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomId: params.roomId,
            role: params.role,
            name: params.name,
            title: params.title,
          }),
        );
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'error') {
          setError(typeof msg.message === 'string' ? msg.message : 'Unable to connect.');
          setConnecting(false);
          return;
        }

        if (msg.type === 'room:joined') {
          setConnecting(false);
          setJoined(true);
          setRole(msg.role === 'host' ? 'host' : 'viewer');
          setClientId(typeof msg.clientId === 'string' ? msg.clientId : null);
          if (msg.state) setRoomState(msg.state as RoomSummary);
          if (Array.isArray(msg.chatHistory)) {
            setMessages(msg.chatHistory as ChatMessage[]);
          }
          return;
        }

        if (msg.type === 'room:state' && msg.state) {
          const nextState = msg.state as RoomSummary;
          setRoomState(nextState);
          if (!nextState.isLive && params.role === 'viewer') {
            if (viewerPeerRef.current) {
              viewerPeerRef.current.close();
              viewerPeerRef.current = null;
            }
            setRemoteStream(null);
          }
          return;
        }

        if (msg.type === 'viewer:joined' && typeof msg.viewerId === 'string') {
          await createHostOfferForViewer(msg.viewerId);
          return;
        }

        if (msg.type === 'viewer:sync' && Array.isArray(msg.viewers)) {
          for (const v of msg.viewers) {
            if (v && typeof v.id === 'string') {
              await createHostOfferForViewer(v.id);
            }
          }
          return;
        }

        if (msg.type === 'viewer:left' && typeof msg.viewerId === 'string') {
          const pc = hostPeersRef.current.get(msg.viewerId);
          if (pc) {
            pc.close();
            hostPeersRef.current.delete(msg.viewerId);
          }
          return;
        }

        if (msg.type === 'webrtc:offer' && typeof msg.fromId === 'string' && msg.sdp) {
          await handleOfferAsViewer(msg.fromId, msg.sdp as RTCSessionDescriptionInit);
          return;
        }

        if (msg.type === 'webrtc:answer' && typeof msg.fromId === 'string' && msg.sdp) {
          const pc = hostPeersRef.current.get(msg.fromId);
          if (pc) {
            try {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
              await flushPendingCandidates(msg.fromId, pc);
            } catch {
              // Ignore invalid SDP answer
            }
          }
          return;
        }

        if (msg.type === 'webrtc:ice' && typeof msg.fromId === 'string' && msg.candidate) {
          const cand = msg.candidate as RTCIceCandidateInit;
          const pc =
            params.role === 'host'
              ? hostPeersRef.current.get(msg.fromId)
              : viewerPeerRef.current;

          if (pc && pc.remoteDescription) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            } catch {
              // Ignore invalid ICE candidate
            }
          } else {
            const list = pendingCandidatesRef.current.get(msg.fromId) ?? [];
            list.push(cand);
            pendingCandidatesRef.current.set(msg.fromId, list);
          }
          return;
        }

        if (msg.type === 'chat:message' && msg.message) {
          const incoming = msg.message as ChatMessage;
          setMessages((prev) => {
            if (prev.some((m) => m.id === incoming.id)) return prev;
            return [...prev.slice(-99), incoming];
          });
          return;
        }

        if (msg.type === 'reaction:event' && typeof msg.id === 'string') {
          const blessing: FloatingBlessing = {
            id: msg.id,
            senderName: typeof msg.senderName === 'string' ? msg.senderName : 'Family',
            kind: msg.kind as ReactionKind,
          };
          setBlessings((prev) => [...prev.slice(-14), blessing]);
          setTimeout(() => {
            setBlessings((prev) => prev.filter((b) => b.id !== blessing.id));
          }, 2700);
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!intentionalLeaveRef.current && joinParamsRef.current) {
          reconnectTimerRef.current = setTimeout(() => {
            if (joinParamsRef.current) {
              connectWebSocket(joinParamsRef.current);
            }
          }, 2000);
        }
      };
    },
    [createHostOfferForViewer, flushPendingCandidates, handleOfferAsViewer],
  );

  const joinRoom = useCallback(
    async (params: JoinParams) => {
      intentionalLeaveRef.current = false;
      joinParamsRef.current = params;
      setRole(params.role);
      setMessages([]);
      setRemoteStream(null);

      if (params.role === 'host') {
        await acquireCamera();
      }
      connectWebSocket(params);
    },
    [acquireCamera, connectWebSocket],
  );

  const leaveRoom = useCallback(() => {
    intentionalLeaveRef.current = true;
    joinParamsRef.current = null;
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    closeAllPeers();
    stopLocalMedia();
    setJoined(false);
    setConnecting(false);
    setWsConnected(false);
    setRoomState(null);
    setRemoteStream(null);
    setMessages([]);
    setBlessings([]);
    setError(null);
    setMediaError(null);
  }, [closeAllPeers, stopLocalMedia]);

  const toggleLive = useCallback(
    async (nextLive: boolean, customTitle?: string) => {
      if (nextLive && !localStreamRef.current) {
        const acquired = await acquireCamera();
        if (!acquired) return;
      }
      if (!nextLive) {
        closeAllPeers();
      }
      sendWs({
        type: 'stream:status',
        isLive: nextLive,
        micMuted: !micEnabled,
        title: customTitle,
      });
    },
    [acquireCamera, closeAllPeers, micEnabled, sendWs],
  );

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !cameraEnabled;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setCameraEnabled(next);
  }, [cameraEnabled]);

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !micEnabled;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setMicEnabled(next);
    sendWs({
      type: 'stream:status',
      micMuted: !next,
    });
  }, [micEnabled, sendWs]);

  const changeMicDevice = useCallback(
    async (deviceId: string) => {
      setSelectedMicId(deviceId);
      await acquireCamera({ micDeviceId: deviceId });
    },
    [acquireCamera],
  );

  const flipCamera = useCallback(async () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    await acquireCamera({ facing: nextFacing });
  }, [acquireCamera, facingMode]);

  const changeQuality = useCallback(
    async (quality: VideoQuality) => {
      setVideoQuality(quality);
      await acquireCamera({ quality });
    },
    [acquireCamera],
  );

  const toggleMusicMode = useCallback(async () => {
    const next = !musicMode;
    setMusicMode(next);
    await acquireCamera({ chantMode: next });
  }, [acquireCamera, musicMode]);

  const sendChat = useCallback(
    (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;
      sendWs({
        type: 'chat:send',
        id: makeId(),
        text: cleaned,
      });
    },
    [sendWs],
  );

  const sendReaction = useCallback(
    (kind: ReactionKind) => {
      sendWs({
        type: 'reaction:send',
        kind,
      });
    },
    [sendWs],
  );

  const requestReconnectVideo = useCallback(() => {
    sendWs({ type: 'stream:request-offer' });
  }, [sendWs]);

  useEffect(() => {
    return () => {
      intentionalLeaveRef.current = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
      closeAllPeers();
      stopLocalMedia();
    };
  }, [closeAllPeers, stopLocalMedia]);

  return {
    joined,
    connecting,
    wsConnected,
    role,
    clientId,
    roomState,
    messages,
    blessings,
    error,
    mediaError,
    localStream,
    remoteStream,
    cameraEnabled,
    micEnabled,
    micLevel,
    audioDevices,
    selectedMicId,
    facingMode,
    videoQuality,
    musicMode,
    joinRoom,
    leaveRoom,
    toggleLive,
    toggleCamera,
    toggleMic,
    changeMicDevice,
    flipCamera,
    changeQuality,
    toggleMusicMode,
    acquireCamera,
    sendChat,
    sendReaction,
    requestReconnectVideo,
  };
}
