import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioDeviceOption,
  ChatMessage,
  FloatingBlessing,
  HostPreferences,
  MuteAudioMode,
  ReactionKind,
  Role,
  RoomSummary,
  SavedRecording,
  VIDEO_QUALITY_OPTIONS,
  VideoQuality,
  ViewerQuality,
} from '../types';
import {
  clearCustomMuteAudio,
  loadCustomMuteAudio,
  saveCustomMuteAudio,
  triggerTempleBellChime,
} from '../utils/muteAudioStorage';

export interface JoinParams {
  roomId: string;
  role: Role;
  name: string;
  title?: string;
  pin?: string;
  quality?: VideoQuality;
  skipSessionPost?: boolean;
}

const PREFS_STORAGE_KEY = 'darshan_host_prefs_v1';
const RECORD_SEGMENT_MS = 30 * 60 * 1000;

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

function qualityRank(q: VideoQuality): number {
  if (q === '1080p') return 3;
  if (q === '720p') return 2;
  return 1;
}

function getPreset(q: VideoQuality) {
  return VIDEO_QUALITY_OPTIONS.find((opt) => opt.value === q) ?? VIDEO_QUALITY_OPTIONS[1];
}

function getSupportedRecordingMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function triggerFileDownload(url: string, filename: string) {
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
    }, 500);
  } catch {
    // User can still download manually from Saved Recordings list
  }
}

export function loadSavedHostPreferences(): HostPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<HostPreferences>;
      const q =
        parsed.quality === '480p' || parsed.quality === '720p' || parsed.quality === '1080p'
          ? parsed.quality
          : '720p';
      if (parsed.roomId && typeof parsed.roomId === 'string') {
        return {
          roomId: parsed.roomId,
          hostName: typeof parsed.hostName === 'string' ? parsed.hostName : '',
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'Family Puja & Aarti',
          quality: q,
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  const words = ['puja', 'aarti', 'diya', 'prayer'];
  const word = words[Math.floor(Math.random() * words.length)];
  const suffix = Math.random().toString(36).slice(2, 6);
  return {
    roomId: `${word}-${suffix}`,
    hostName: '',
    title: 'Family Puja & Aarti',
    quality: '720p',
  };
}

export function saveHostPreferences(prefs: HostPreferences) {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage write errors
  }
}

export function usePujaStream(options?: { isInviteLink?: boolean }) {
  const initialPrefs = useRef<HostPreferences>(loadSavedHostPreferences());
  const isInviteLink = Boolean(options?.isInviteLink);

  const [joined, setJoined] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [restoringSession, setRestoringSession] = useState(!isInviteLink);
  const [role, setRole] = useState<Role>('viewer');
  const [clientId, setClientId] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<RoomSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [blessings, setBlessings] = useState<FloatingBlessing[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [reconnectingVideo, setReconnectingVideo] = useState(false);

  // Media states
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);
  const [micLevel, setMicLevel] = useState(0);
  const [audioDevices, setAudioDevices] = useState<AudioDeviceOption[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [videoQuality, setVideoQuality] = useState<VideoQuality>(initialPrefs.current.quality);
  const [viewerQuality, setViewerQuality] = useState<ViewerQuality>('auto');
  const [musicMode, setMusicMode] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Mute-audio & recording states
  const [muteAudioMode, setMuteAudioMode] = useState<MuteAudioMode>('bell');
  const [customAudioName, setCustomAudioName] = useState<string | null>(null);
  const [hearMuteAudioLocally, setHearMuteAudioLocally] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingPart, setRecordingPart] = useState(1);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [savedRecordings, setSavedRecordings] = useState<SavedRecording[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const joinParamsRef = useRef<JoinParams | null>(null);
  const intentionalLeaveRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectVideoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>(FALLBACK_ICE);

  const rawMediaStreamRef = useRef<MediaStream | null>(null);
  const outgoingStreamRef = useRef<MediaStream | null>(null);
  const hostPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const viewerQualityMapRef = useRef<Map<string, ViewerQuality>>(new Map());
  const hostQualityRef = useRef<VideoQuality>(initialPrefs.current.quality);
  const viewerQualityRef = useRef<ViewerQuality>('auto');
  const viewerPeerRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());

  // Web Audio mixer refs
  const micEnabledRef = useRef(true);
  const muteAudioModeRef = useRef<MuteAudioMode>('bell');
  const hearLocallyRef = useRef(false);
  const customAudioUrlRef = useRef<string | null>(null);
  const mixerCtxRef = useRef<AudioContext | null>(null);
  const mixerDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const micGainRef = useRef<GainNode | null>(null);
  const muteAudioGainRef = useRef<GainNode | null>(null);
  const muteAudioElRef = useRef<HTMLAudioElement | null>(null);
  const muteMediaSrcRef = useRef<MediaElementAudioSourceNode | null>(null);
  const bellIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micMeterRafRef = useRef<number>(0);
  const usingMixedTrackRef = useRef(false);

  // Recorder refs
  const recorderRef = useRef<MediaRecorder | null>(null);
  const isRecordingRef = useRef(false);
  const recordingPartRef = useRef(1);
  const segmentStartedAtRef = useRef<number>(0);
  const segmentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const elapsedTickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const savedRecordingsRef = useRef<SavedRecording[]>([]);

  useEffect(() => {
    hostQualityRef.current = videoQuality;
  }, [videoQuality]);

  useEffect(() => {
    viewerQualityRef.current = viewerQuality;
  }, [viewerQuality]);

  useEffect(() => {
    micEnabledRef.current = micEnabled;
  }, [micEnabled]);

  useEffect(() => {
    muteAudioModeRef.current = muteAudioMode;
  }, [muteAudioMode]);

  useEffect(() => {
    hearLocallyRef.current = hearMuteAudioLocally;
  }, [hearMuteAudioLocally]);

  useEffect(() => {
    savedRecordingsRef.current = savedRecordings;
  }, [savedRecordings]);

  // Restore cached custom mute audio file from IndexedDB
  useEffect(() => {
    let active = true;
    void loadCustomMuteAudio().then((stored) => {
      if (!active || !stored) return;
      const url = URL.createObjectURL(stored.blob);
      customAudioUrlRef.current = url;
      setCustomAudioName(stored.name);
      setMuteAudioMode('custom');
      muteAudioModeRef.current = 'custom';
    });
    return () => {
      active = false;
    };
  }, []);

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

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const stopBellLoop = useCallback(() => {
    if (bellIntervalRef.current) {
      clearInterval(bellIntervalRef.current);
      bellIntervalRef.current = null;
    }
  }, []);

  const stopCustomAudioEl = useCallback(() => {
    if (muteAudioElRef.current) {
      muteAudioElRef.current.pause();
    }
  }, []);

  const replaceAudioTrackOnPeers = useCallback(async (nextAudioTrack: MediaStreamTrack | null) => {
    if (!nextAudioTrack) return;
    const videoTrack = rawMediaStreamRef.current?.getVideoTracks()[0] ?? null;
    outgoingStreamRef.current = new MediaStream(
      videoTrack ? [videoTrack, nextAudioTrack] : [nextAudioTrack],
    );
    for (const pc of hostPeersRef.current.values()) {
      for (const transceiver of pc.getTransceivers()) {
        const kind = transceiver.sender.track?.kind ?? transceiver.receiver.track?.kind;
        if (kind === 'audio') {
          await transceiver.sender.replaceTrack(nextAudioTrack);
        }
      }
    }
  }, []);

  const syncMuteAudioRouting = useCallback(async () => {
    const ctx = mixerCtxRef.current;
    const micGain = micGainRef.current;
    const muteGain = muteAudioGainRef.current;
    const dest = mixerDestRef.current;
    if (!ctx || !micGain || !muteGain || !dest) return;

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Ignore if not inside user gesture yet
      }
    }

    if (ctx.state === 'running' && !usingMixedTrackRef.current) {
      const mixedTrack = dest.stream.getAudioTracks()[0] ?? null;
      if (mixedTrack) {
        usingMixedTrackRef.current = true;
        await replaceAudioTrackOnPeers(mixedTrack);
      }
    }

    const isMicOn = micEnabledRef.current;
    const mode = muteAudioModeRef.current;
    const now = ctx.currentTime;

    micGain.gain.setTargetAtTime(isMicOn ? 1 : 0, now, 0.03);

    // Local speaker monitoring toggle
    try {
      muteGain.disconnect(ctx.destination);
    } catch {
      // Not connected yet
    }
    if (hearLocallyRef.current && !isMicOn && mode !== 'silent') {
      muteGain.connect(ctx.destination);
    }

    if (!isMicOn && mode !== 'silent') {
      muteGain.gain.setTargetAtTime(0.65, now, 0.06);

      if (mode === 'custom' && customAudioUrlRef.current) {
        stopBellLoop();
        if (!muteAudioElRef.current || muteAudioElRef.current.src !== customAudioUrlRef.current) {
          if (muteMediaSrcRef.current) {
            try {
              muteMediaSrcRef.current.disconnect();
            } catch {
              // Ignore
            }
            muteMediaSrcRef.current = null;
          }
          if (muteAudioElRef.current) {
            muteAudioElRef.current.pause();
          }
          const audioEl = new Audio(customAudioUrlRef.current);
          audioEl.loop = true;
          audioEl.preload = 'auto';
          const srcNode = ctx.createMediaElementSource(audioEl);
          srcNode.connect(muteGain);
          muteAudioElRef.current = audioEl;
          muteMediaSrcRef.current = srcNode;
        }
        try {
          await muteAudioElRef.current.play();
        } catch {
          // Fallback to temple bell if custom playback blocked
          triggerTempleBellChime(ctx, muteGain);
        }
      } else {
        stopCustomAudioEl();
        if (!bellIntervalRef.current) {
          triggerTempleBellChime(ctx, muteGain);
          bellIntervalRef.current = setInterval(() => {
            if (mixerCtxRef.current && muteAudioGainRef.current && !micEnabledRef.current) {
              triggerTempleBellChime(mixerCtxRef.current, muteAudioGainRef.current);
            }
          }, 4500);
        }
      }
    } else {
      muteGain.gain.setTargetAtTime(0, now, 0.04);
      stopCustomAudioEl();
      stopBellLoop();
    }
  }, [replaceAudioTrackOnPeers, stopBellLoop, stopCustomAudioEl]);

  const teardownAudioMixer = useCallback(() => {
    if (micMeterRafRef.current) {
      cancelAnimationFrame(micMeterRafRef.current);
      micMeterRafRef.current = 0;
    }
    stopBellLoop();
    stopCustomAudioEl();
    if (muteMediaSrcRef.current) {
      try {
        muteMediaSrcRef.current.disconnect();
      } catch {
        // Ignore
      }
      muteMediaSrcRef.current = null;
    }
    muteAudioElRef.current = null;
    if (mixerCtxRef.current) {
      void mixerCtxRef.current.close().catch(() => undefined);
      mixerCtxRef.current = null;
    }
    mixerDestRef.current = null;
    micGainRef.current = null;
    muteAudioGainRef.current = null;
    usingMixedTrackRef.current = false;
  }, [stopBellLoop, stopCustomAudioEl]);

  const setupAudioMixer = useCallback(
    async (rawStream: MediaStream): Promise<MediaStreamTrack | null> => {
      teardownAudioMixer();
      const rawAudioTrack = rawStream.getAudioTracks()[0] ?? null;
      if (!rawAudioTrack) {
        setMicLevel(0);
        return null;
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        return rawAudioTrack;
      }

      try {
        const ctx = new AudioCtx();
        mixerCtxRef.current = ctx;

        const dest = ctx.createMediaStreamDestination();
        mixerDestRef.current = dest;

        const micSource = ctx.createMediaStreamSource(new MediaStream([rawAudioTrack]));
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        micSource.connect(analyser);

        const micGain = ctx.createGain();
        micGain.gain.value = micEnabledRef.current ? 1 : 0;
        micSource.connect(micGain);
        micGain.connect(dest);
        micGainRef.current = micGain;

        const muteGain = ctx.createGain();
        muteGain.gain.value = 0;
        muteGain.connect(dest);
        muteAudioGainRef.current = muteGain;

        // Live mic level meter loop
        const meterData = new Uint8Array(analyser.frequencyBinCount);
        const tickMeter = () => {
          if (!micEnabledRef.current) {
            setMicLevel(0);
          } else {
            analyser.getByteFrequencyData(meterData);
            let sum = 0;
            for (let i = 0; i < meterData.length; i += 1) {
              sum += meterData[i];
            }
            const avg = sum / meterData.length;
            setMicLevel(Math.min(100, Math.round((avg / 90) * 100)));
          }
          micMeterRafRef.current = requestAnimationFrame(tickMeter);
        };
        micMeterRafRef.current = requestAnimationFrame(tickMeter);

        if (ctx.state === 'suspended') {
          try {
            await ctx.resume();
          } catch {
            // Will resume on first user interaction
          }
        }

        if (ctx.state === 'running') {
          usingMixedTrackRef.current = true;
          void syncMuteAudioRouting();
          return dest.stream.getAudioTracks()[0] ?? rawAudioTrack;
        }

        // If still suspended (e.g. auto-rejoin on refresh), use rawAudioTrack until next click wakes AudioContext
        usingMixedTrackRef.current = false;
        const wakeOnGesture = () => {
          void syncMuteAudioRouting();
        };
        window.addEventListener('pointerdown', wakeOnGesture, { once: true });
        return rawAudioTrack;
      } catch {
        return rawAudioTrack;
      }
    },
    [syncMuteAudioRouting, teardownAudioMixer],
  );

  const closeAllPeers = useCallback(() => {
    for (const pc of hostPeersRef.current.values()) {
      pc.close();
    }
    hostPeersRef.current.clear();
    viewerQualityMapRef.current.clear();
    if (viewerPeerRef.current) {
      viewerPeerRef.current.close();
      viewerPeerRef.current = null;
    }
    pendingCandidatesRef.current.clear();
  }, []);

  const stopLocalMedia = useCallback(() => {
    teardownAudioMixer();
    if (rawMediaStreamRef.current) {
      for (const track of rawMediaStreamRef.current.getTracks()) {
        track.stop();
      }
      rawMediaStreamRef.current = null;
    }
    outgoingStreamRef.current = null;
    setLocalStream(null);
  }, [teardownAudioMixer]);

  const applySenderQuality = useCallback(
    async (pc: RTCPeerConnection, hostQuality: VideoQuality, requestedViewerQuality: ViewerQuality) => {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (!videoSender) return;

      const hostRank = qualityRank(hostQuality);
      const effectiveTier: VideoQuality =
        requestedViewerQuality === 'auto'
          ? hostQuality
          : qualityRank(requestedViewerQuality) < hostRank
            ? requestedViewerQuality
            : hostQuality;

      const hostPreset = getPreset(hostQuality);
      const targetPreset = getPreset(effectiveTier);
      const scaleDown = Math.max(1, Number((hostPreset.height / targetPreset.height).toFixed(2)));

      try {
        const params = videoSender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = targetPreset.maxBitrate;
        params.encodings[0].scaleResolutionDownBy = scaleDown;
        params.degradationPreference = 'maintain-resolution';
        await videoSender.setParameters(params);
      } catch {
        try {
          const params = videoSender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = targetPreset.maxBitrate;
          params.encodings[0].scaleResolutionDownBy = scaleDown;
          await videoSender.setParameters(params);
        } catch {
          // Ignore browser-specific parameter rejection
        }
      }
    },
    [],
  );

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
      const targetQuality = opts?.quality ?? hostQualityRef.current;
      const targetChant = opts?.chantMode ?? musicMode;
      const targetMicId = opts?.micDeviceId !== undefined ? opts.micDeviceId : selectedMicId;
      const preset = getPreset(targetQuality);

      setMediaError(null);
      try {
        let rawStream: MediaStream;
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: !targetChant,
          autoGainControl: true,
          ...(targetMicId ? { deviceId: { ideal: targetMicId } } : {}),
        };

        try {
          rawStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: targetFacing },
              width: { min: 640, ideal: preset.width },
              height: { min: 360, ideal: preset.height },
              frameRate: { ideal: 30 },
            },
            audio: audioConstraints,
          });
        } catch {
          rawStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true,
          });
        }

        if (rawStream.getAudioTracks().length === 0) {
          setMediaError('Camera started, but no microphone was detected. Remote viewers will not hear audio.');
        }

        rawStream.getVideoTracks().forEach((t) => {
          t.enabled = cameraEnabled;
          if ('contentHint' in t) {
            t.contentHint = 'detail';
          }
        });

        const outgoingAudioTrack = await setupAudioMixer(rawStream);
        const videoTrack = rawStream.getVideoTracks()[0] ?? null;
        const outgoingTracks: MediaStreamTrack[] = [];
        if (videoTrack) outgoingTracks.push(videoTrack);
        if (outgoingAudioTrack) outgoingTracks.push(outgoingAudioTrack);
        const outgoing = new MediaStream(outgoingTracks);

        for (const [viewerId, pc] of hostPeersRef.current.entries()) {
          for (const transceiver of pc.getTransceivers()) {
            const kind = transceiver.sender.track?.kind ?? transceiver.receiver.track?.kind;
            if (kind === 'video' && videoTrack) {
              await transceiver.sender.replaceTrack(videoTrack);
            } else if (kind === 'audio' && outgoingAudioTrack) {
              await transceiver.sender.replaceTrack(outgoingAudioTrack);
            }
          }
          const vq = viewerQualityMapRef.current.get(viewerId) ?? 'auto';
          await applySenderQuality(pc, targetQuality, vq);
        }

        if (rawMediaStreamRef.current) {
          for (const oldTrack of rawMediaStreamRef.current.getTracks()) {
            oldTrack.stop();
          }
        }

        rawMediaStreamRef.current = rawStream;
        outgoingStreamRef.current = outgoing;
        setLocalStream(rawStream);
        void refreshAudioDevices(rawStream);
        return outgoing;
      } catch (err) {
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera and microphone access was blocked. Please allow permissions in your browser settings.'
            : 'Could not access your camera or microphone. Check that no other app is using it.';
        setMediaError(msg);
        return null;
      }
    },
    [
      applySenderQuality,
      cameraEnabled,
      facingMode,
      musicMode,
      refreshAudioDevices,
      selectedMicId,
      setupAudioMixer,
    ],
  );

  // 30-minute segment recording helpers
  const startRecorderSegment = useCallback(
    (partNum: number) => {
      const videoTrack = rawMediaStreamRef.current?.getVideoTracks()[0] ?? null;
      const audioTrack =
        outgoingStreamRef.current?.getAudioTracks()[0] ??
        rawMediaStreamRef.current?.getAudioTracks()[0] ??
        null;

      if (!videoTrack && !audioTrack) {
        setMediaError('Camera preview is not active yet to start recording.');
        isRecordingRef.current = false;
        setIsRecording(false);
        return;
      }

      const tracks: MediaStreamTrack[] = [];
      if (videoTrack) tracks.push(videoTrack);
      if (audioTrack) tracks.push(audioTrack);
      const recordStream = new MediaStream(tracks);

      const mimeType = getSupportedRecordingMimeType();
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(recordStream, { mimeType })
          : new MediaRecorder(recordStream);
      } catch {
        recorder = new MediaRecorder(recordStream);
      }

      const chunks: BlobPart[] = [];
      const startedMs = Date.now();
      segmentStartedAtRef.current = startedMs;
      recordingPartRef.current = partNum;
      setRecordingPart(partNum);
      setRecordingElapsedSec(0);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunks.push(e.data);
        }
      };

      recorder.onstop = () => {
        const finalType = recorder.mimeType || mimeType || 'video/webm';
        const blob = new Blob(chunks, { type: finalType });
        if (blob.size > 0) {
          const ext = finalType.includes('mp4') ? 'mp4' : 'webm';
          const roomSlug = (joinParamsRef.current?.roomId || 'puja-stream').replace(/[^a-z0-9-]/gi, '-');
          const filename = `${roomSlug}-part-${partNum}.${ext}`;
          const url = URL.createObjectURL(blob);
          const durationSec = Math.max(1, Math.round((Date.now() - startedMs) / 1000));

          const entry: SavedRecording = {
            id: makeId(),
            partNumber: partNum,
            filename,
            url,
            sizeBytes: blob.size,
            durationSec,
            createdAt: Date.now(),
          };
          setSavedRecordings((prev) => [...prev, entry]);
          triggerFileDownload(url, filename);
        }

        if (isRecordingRef.current) {
          startRecorderSegment(partNum + 1);
        }
      };

      recorderRef.current = recorder;
      recorder.start(1000);

      if (segmentTimerRef.current) clearTimeout(segmentTimerRef.current);
      segmentTimerRef.current = setTimeout(() => {
        if (recorderRef.current && recorderRef.current.state !== 'inactive' && isRecordingRef.current) {
          recorderRef.current.stop();
        }
      }, RECORD_SEGMENT_MS);
    },
    [],
  );

  const startRecording = useCallback(async () => {
    if (isRecordingRef.current) return;
    if (mixerCtxRef.current && mixerCtxRef.current.state === 'suspended') {
      await syncMuteAudioRouting();
    }
    isRecordingRef.current = true;
    setIsRecording(true);
    const nextPart = savedRecordingsRef.current.length + 1;

    if (elapsedTickRef.current) clearInterval(elapsedTickRef.current);
    elapsedTickRef.current = setInterval(() => {
      if (segmentStartedAtRef.current) {
        setRecordingElapsedSec(Math.max(0, Math.floor((Date.now() - segmentStartedAtRef.current) / 1000)));
      }
    }, 1000);

    startRecorderSegment(nextPart);
  }, [startRecorderSegment, syncMuteAudioRouting]);

  const stopRecording = useCallback(() => {
    isRecordingRef.current = false;
    setIsRecording(false);
    setRecordingElapsedSec(0);
    if (segmentTimerRef.current) {
      clearTimeout(segmentTimerRef.current);
      segmentTimerRef.current = null;
    }
    if (elapsedTickRef.current) {
      clearInterval(elapsedTickRef.current);
      elapsedTickRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    recorderRef.current = null;
  }, []);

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
    async (viewerId: string, requestedQuality?: ViewerQuality) => {
      const stream = outgoingStreamRef.current;
      if (!stream) return;

      const vq = requestedQuality ?? viewerQualityMapRef.current.get(viewerId) ?? 'auto';
      viewerQualityMapRef.current.set(viewerId, vq);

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

      await applySenderQuality(pc, hostQualityRef.current, vq);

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
    [applySenderQuality, sendWs],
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
        setRemoteStream(new MediaStream(Array.from(tracksById.values())));
        setReconnectingVideo(false);
        if (reconnectVideoTimerRef.current) {
          clearTimeout(reconnectVideoTimerRef.current);
          reconnectVideoTimerRef.current = null;
        }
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
          sendWs({ type: 'stream:request-offer', forceReset: true, quality: viewerQualityRef.current });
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
        setReconnectingVideo(false);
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
            pin: params.pin,
            quality: params.role === 'host' ? hostQualityRef.current : viewerQualityRef.current,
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

        if (msg.type === 'session:replaced') {
          intentionalLeaveRef.current = true;
          return;
        }

        if (msg.type === 'room:joined') {
          setConnecting(false);
          setJoined(true);
          setRole(msg.role === 'host' ? 'host' : 'viewer');
          setClientId(typeof msg.clientId === 'string' ? msg.clientId : null);
          const nextState = msg.state as RoomSummary | undefined;
          if (nextState) setRoomState(nextState);
          if (Array.isArray(msg.chatHistory)) {
            setMessages(msg.chatHistory as ChatMessage[]);
          }

          if (msg.role === 'host' && nextState?.isLive && Array.isArray(msg.viewers)) {
            for (const v of msg.viewers) {
              if (v && typeof v.id === 'string') {
                await createHostOfferForViewer(v.id, v.quality as ViewerQuality | undefined);
              }
            }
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
            setReconnectingVideo(false);
          }
          return;
        }

        if (msg.type === 'viewer:joined' && typeof msg.viewerId === 'string') {
          await createHostOfferForViewer(msg.viewerId, msg.quality as ViewerQuality | undefined);
          return;
        }

        if (msg.type === 'viewer:sync' && Array.isArray(msg.viewers)) {
          for (const v of msg.viewers) {
            if (v && typeof v.id === 'string') {
              await createHostOfferForViewer(v.id, v.quality as ViewerQuality | undefined);
            }
          }
          return;
        }

        if (msg.type === 'viewer:quality' && typeof msg.viewerId === 'string') {
          const nextQ = (msg.quality as ViewerQuality) ?? 'auto';
          viewerQualityMapRef.current.set(msg.viewerId, nextQ);
          const pc = hostPeersRef.current.get(msg.viewerId);
          if (pc) {
            await applySenderQuality(pc, hostQualityRef.current, nextQ);
          }
          return;
        }

        if (msg.type === 'viewer:left' && typeof msg.viewerId === 'string') {
          const pc = hostPeersRef.current.get(msg.viewerId);
          if (pc) {
            pc.close();
            hostPeersRef.current.delete(msg.viewerId);
          }
          viewerQualityMapRef.current.delete(msg.viewerId);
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
          }, 1800);
        }
      };
    },
    [applySenderQuality, createHostOfferForViewer, flushPendingCandidates, handleOfferAsViewer],
  );

  const joinRoom = useCallback(
    async (params: JoinParams) => {
      intentionalLeaveRef.current = false;
      setError(null);

      if (params.role === 'host') {
        const chosenQuality = params.quality ?? hostQualityRef.current;
        hostQualityRef.current = chosenQuality;
        setVideoQuality(chosenQuality);

        saveHostPreferences({
          roomId: params.roomId,
          hostName: params.name,
          title: params.title ?? 'Family Puja & Aarti',
          quality: chosenQuality,
        });

        if (!params.skipSessionPost) {
          setConnecting(true);
          try {
            const res = await fetch('/api/host/session', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'DarshanLive',
              },
              body: JSON.stringify({
                roomId: params.roomId,
                name: params.name,
                title: params.title,
                pin: params.pin,
                quality: chosenQuality,
              }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              setError(typeof data.error === 'string' ? data.error : 'Could not start host session.');
              setConnecting(false);
              return;
            }
          } catch {
            setError('Could not connect to server. Please try again.');
            setConnecting(false);
            return;
          }
        }
      }

      joinParamsRef.current = params;
      setRole(params.role);
      setMessages([]);
      setRemoteStream(null);

      if (params.role === 'host') {
        await acquireCamera({ quality: params.quality ?? hostQualityRef.current });
      }
      connectWebSocket(params);
    },
    [acquireCamera, connectWebSocket],
  );

  useEffect(() => {
    if (isInviteLink) {
      setRestoringSession(false);
      return;
    }

    let cancelled = false;
    fetch('/api/host/session')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.authenticated && data.session) {
          const s = data.session as {
            roomId: string;
            hostName: string;
            title: string;
            quality: VideoQuality;
          };
          void joinRoom({
            role: 'host',
            roomId: s.roomId,
            name: s.hostName,
            title: s.title,
            quality: s.quality,
            skipSessionPost: true,
          });
        }
      })
      .catch(() => {
        // Ignore restore failure
      })
      .finally(() => {
        if (!cancelled) setRestoringSession(false);
      });

    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leaveRoom = useCallback(() => {
    intentionalLeaveRef.current = true;
    const wasHost = role === 'host';
    joinParamsRef.current = null;

    if (isRecordingRef.current) {
      stopRecording();
    }

    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (reconnectVideoTimerRef.current) {
      clearTimeout(reconnectVideoTimerRef.current);
      reconnectVideoTimerRef.current = null;
    }

    if (wasHost) {
      sendWs({ type: 'stream:status', isLive: false, muteAudioActive: false });
      void fetch('/api/host/session', {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'DarshanLive' },
      }).catch(() => undefined);
    }

    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    closeAllPeers();
    stopLocalMedia();

    for (const rec of savedRecordingsRef.current) {
      URL.revokeObjectURL(rec.url);
    }
    setSavedRecordings([]);

    setJoined(false);
    setConnecting(false);
    setWsConnected(false);
    setReconnectingVideo(false);
    setRoomState(null);
    setRemoteStream(null);
    setMessages([]);
    setBlessings([]);
    setError(null);
    setMediaError(null);
  }, [closeAllPeers, role, sendWs, stopLocalMedia, stopRecording]);

  const toggleLive = useCallback(
    async (nextLive: boolean, customTitle?: string) => {
      if (nextLive && !outgoingStreamRef.current) {
        const acquired = await acquireCamera();
        if (!acquired) return;
      }
      if (nextLive) {
        await syncMuteAudioRouting();
      }
      if (!nextLive) {
        closeAllPeers();
      }
      sendWs({
        type: 'stream:status',
        isLive: nextLive,
        micMuted: !micEnabledRef.current,
        muteAudioActive: !micEnabledRef.current && muteAudioModeRef.current !== 'silent',
        quality: hostQualityRef.current,
        title: customTitle,
      });
    },
    [acquireCamera, closeAllPeers, sendWs, syncMuteAudioRouting],
  );

  const toggleCamera = useCallback(() => {
    const stream = rawMediaStreamRef.current;
    if (!stream) return;
    const next = !cameraEnabled;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
    setCameraEnabled(next);
  }, [cameraEnabled]);

  const toggleMic = useCallback(() => {
    const next = !micEnabledRef.current;
    micEnabledRef.current = next;
    setMicEnabled(next);

    const rawAudio = rawMediaStreamRef.current?.getAudioTracks()[0];
    if (rawAudio && !usingMixedTrackRef.current) {
      rawAudio.enabled = next;
    }
    void syncMuteAudioRouting();

    sendWs({
      type: 'stream:status',
      micMuted: !next,
      muteAudioActive: !next && muteAudioModeRef.current !== 'silent',
    });
  }, [sendWs, syncMuteAudioRouting]);

  const changeMuteAudioMode = useCallback(
    (mode: MuteAudioMode) => {
      muteAudioModeRef.current = mode;
      setMuteAudioMode(mode);
      void syncMuteAudioRouting();
      sendWs({
        type: 'stream:status',
        muteAudioActive: !micEnabledRef.current && mode !== 'silent',
      });
    },
    [sendWs, syncMuteAudioRouting],
  );

  const selectCustomMuteAudioFile = useCallback(
    async (file: File) => {
      if (customAudioUrlRef.current) {
        URL.revokeObjectURL(customAudioUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      customAudioUrlRef.current = url;
      setCustomAudioName(file.name);
      muteAudioModeRef.current = 'custom';
      setMuteAudioMode('custom');

      await saveCustomMuteAudio(file);
      await syncMuteAudioRouting();
      sendWs({
        type: 'stream:status',
        muteAudioActive: !micEnabledRef.current,
      });
    },
    [sendWs, syncMuteAudioRouting],
  );

  const removeCustomMuteAudio = useCallback(async () => {
    if (customAudioUrlRef.current) {
      URL.revokeObjectURL(customAudioUrlRef.current);
      customAudioUrlRef.current = null;
    }
    setCustomAudioName(null);
    muteAudioModeRef.current = 'bell';
    setMuteAudioMode('bell');
    await clearCustomMuteAudio();
    await syncMuteAudioRouting();
  }, [syncMuteAudioRouting]);

  const toggleHearMuteAudioLocally = useCallback(() => {
    const next = !hearLocallyRef.current;
    hearLocallyRef.current = next;
    setHearMuteAudioLocally(next);
    void syncMuteAudioRouting();
  }, [syncMuteAudioRouting]);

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
      hostQualityRef.current = quality;
      setVideoQuality(quality);

      const saved = loadSavedHostPreferences();
      saveHostPreferences({ ...saved, quality });

      sendWs({ type: 'stream:status', quality });
      await acquireCamera({ quality });
    },
    [acquireCamera, sendWs],
  );

  const changeViewerQuality = useCallback(
    (quality: ViewerQuality) => {
      viewerQualityRef.current = quality;
      setViewerQuality(quality);
      sendWs({ type: 'stream:quality', quality });
    },
    [sendWs],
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
    setReconnectingVideo(true);
    if (reconnectVideoTimerRef.current) {
      clearTimeout(reconnectVideoTimerRef.current);
    }
    reconnectVideoTimerRef.current = setTimeout(() => {
      setReconnectingVideo(false);
    }, 6000);

    if (viewerPeerRef.current) {
      viewerPeerRef.current.close();
      viewerPeerRef.current = null;
    }
    pendingCandidatesRef.current.clear();

    const sent = sendWs({
      type: 'stream:request-offer',
      forceReset: true,
      quality: viewerQualityRef.current,
    });

    if (!sent && joinParamsRef.current) {
      connectWebSocket(joinParamsRef.current);
    }
  }, [connectWebSocket, sendWs]);

  useEffect(() => {
    return () => {
      intentionalLeaveRef.current = true;
      isRecordingRef.current = false;
      if (segmentTimerRef.current) clearTimeout(segmentTimerRef.current);
      if (elapsedTickRef.current) clearInterval(elapsedTickRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (reconnectVideoTimerRef.current) clearTimeout(reconnectVideoTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
      closeAllPeers();
      stopLocalMedia();
      if (customAudioUrlRef.current) {
        URL.revokeObjectURL(customAudioUrlRef.current);
      }
      for (const rec of savedRecordingsRef.current) {
        URL.revokeObjectURL(rec.url);
      }
    };
  }, [closeAllPeers, stopLocalMedia]);

  return {
    joined,
    connecting,
    restoringSession,
    wsConnected,
    reconnectingVideo,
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
    viewerQuality,
    musicMode,
    muteAudioMode,
    customAudioName,
    hearMuteAudioLocally,
    isRecording,
    recordingPart,
    recordingElapsedSec,
    savedRecordings,
    joinRoom,
    leaveRoom,
    toggleLive,
    toggleCamera,
    toggleMic,
    changeMuteAudioMode,
    selectCustomMuteAudioFile,
    removeCustomMuteAudio,
    toggleHearMuteAudioLocally,
    startRecording,
    stopRecording,
    changeMicDevice,
    flipCamera,
    changeQuality,
    changeViewerQuality,
    toggleMusicMode,
    acquireCamera,
    sendChat,
    sendReaction,
    requestReconnectVideo,
  };
}
