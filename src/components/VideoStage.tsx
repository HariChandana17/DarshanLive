import { useEffect, useRef, useState } from 'react';
import { Flame, Flower2, Heart, HandHeart, Maximize2, Volume2, VolumeX, RefreshCw, Radio } from 'lucide-react';
import { FloatingBlessing, ReactionKind, Role, STANDBY_IMAGE_URL } from '../types';

interface VideoStageProps {
  role: Role;
  isLive: boolean;
  hostConnected: boolean;
  startedAt: number | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  cameraEnabled: boolean;
  facingMode: 'user' | 'environment';
  blessings: FloatingBlessing[];
  viewerMuted: boolean;
  onToggleViewerMuted: () => void;
  onRequestReconnect: () => void;
}

function formatDuration(startedAt: number | null, nowMs: number): string {
  if (!startedAt) return '00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function BlessingIcon({ kind }: { kind: ReactionKind }) {
  switch (kind) {
    case 'diya':
      return <Flame className="w-4 h-4 text-amber-300" />;
    case 'flower':
      return <Flower2 className="w-4 h-4 text-orange-300" />;
    case 'heart':
      return <Heart className="w-4 h-4 text-rose-300 fill-rose-300" />;
    case 'namaste':
    default:
      return <HandHeart className="w-4 h-4 text-amber-200" />;
  }
}

export function VideoStage({
  role,
  isLive,
  hostConnected,
  startedAt,
  localStream,
  remoteStream,
  cameraEnabled,
  facingMode,
  blessings,
  viewerMuted,
  onToggleViewerMuted,
  onRequestReconnect,
}: VideoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isLive || !startedAt) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isLive, startedAt]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    const activeStream = role === 'host' ? localStream : remoteStream;
    if (!activeStream) {
      videoEl.srcObject = null;
      return;
    }

    videoEl.srcObject = activeStream;
    videoEl.muted = role === 'host' ? true : viewerMuted;

    const attemptPlay = async () => {
      try {
        await videoEl.play();
        setNeedsTapToPlay(false);
      } catch {
        // Browser autoplay policy blocked unmuted playback; mute and show unmute prompt
        if (role === 'viewer') {
          videoEl.muted = true;
          setNeedsTapToPlay(true);
          try {
            await videoEl.play();
          } catch {
            // Wait for user click
          }
        }
      }
    };

    void attemptPlay();
  }, [localStream, remoteStream, role, viewerMuted]);

  const handleUnmuteTap = async () => {
    const videoEl = videoRef.current;
    if (role === 'viewer' && viewerMuted) {
      onToggleViewerMuted();
    }
    if (videoEl) {
      videoEl.muted = false;
      try {
        await videoEl.play();
        setNeedsTapToPlay(false);
      } catch {
        // Ignore
      }
    }
  };

  const handleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else if (el.requestFullscreen) {
      void el.requestFullscreen();
    }
  };

  const showStandbyForViewer = role === 'viewer' && (!isLive || !remoteStream);
  const showCameraPausedForHost = role === 'host' && (!localStream || !cameraEnabled);

  return (
    <div
      ref={containerRef}
      className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#12100E] border border-[#E7E1D8] select-none"
    >
      {/* Active Video Element */}
      <video
        ref={videoRef}
        playsInline
        autoPlay
        muted={role === 'host' || viewerMuted}
        className={`w-full h-full object-cover ${
          role === 'host' && facingMode === 'user' ? '-scale-x-100' : ''
        } ${showStandbyForViewer || showCameraPausedForHost ? 'opacity-0' : 'opacity-100'} transition-opacity duration-200`}
      />

      {/* Viewer Standby / Waiting Overlay */}
      {showStandbyForViewer && (
        <div className="absolute inset-0 flex items-center justify-center">
          {!imgFailed ? (
            <img
              src={STANDBY_IMAGE_URL}
              alt="Brass diya lit beside marigold flowers on a home altar"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#2B1D14] via-[#1A1410] to-[#12100E]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/45 to-black/30" />
          <div className="relative z-10 text-center px-6 max-w-md">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-white/15 backdrop-blur-sm text-amber-200 mb-3">
              {isLive ? <Radio className="w-6 h-6" /> : <Flame className="w-6 h-6" />}
            </div>
            <h3 className="font-display text-xl sm:text-2xl font-semibold text-white mb-1.5">
              {isLive
                ? 'Connecting video feed...'
                : hostConnected
                  ? 'Host is preparing the altar'
                  : 'Waiting for the ceremony to begin'}
            </h3>
            <p className="text-sm text-stone-200 leading-relaxed">
              {isLive
                ? 'Establishing a direct video connection with the host.'
                : 'Stay on this page—the video will appear automatically as soon as the host goes live.'}
            </p>
            {isLive && (
              <button
                type="button"
                onClick={onRequestReconnect}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-white text-[#181512] text-sm font-medium hover:bg-stone-100 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Reconnect Video
              </button>
            )}
          </div>
        </div>
      )}

      {/* Host Camera Off / Preview Placeholder */}
      {showCameraPausedForHost && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#181512] text-stone-200 px-6 text-center">
          <Flame className="w-8 h-8 text-amber-400 mb-2" />
          <p className="text-base font-medium text-white">
            {!localStream ? 'Camera preview unavailable' : 'Camera is turned off'}
          </p>
          <p className="text-sm text-stone-400 mt-1">
            {!localStream
              ? 'Allow camera access or click Retry Camera below.'
              : 'Viewers cannot see your video while camera is off.'}
          </p>
        </div>
      )}

      {/* Top Live Telemetry Strip (real live streaming indicator only) */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
        {isLive ? (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#12100E]/75 backdrop-blur-sm text-white text-xs font-medium">
            <span className="inline-flex items-center gap-1.5 text-[#FF7A45]">
              <span className="w-2 h-2 rounded-full bg-[#FF5A1F] animate-pulse" />
              LIVE
            </span>
            <span aria-hidden="true" className="text-white/40">·</span>
            <span className="font-mono tabular-nums text-white/95">
              {formatDuration(startedAt, nowMs)}
            </span>
          </div>
        ) : (
          <div className="inline-flex items-center px-3 py-1.5 rounded-lg bg-[#12100E]/70 backdrop-blur-sm text-stone-200 text-xs font-medium">
            {role === 'host' ? 'Camera Preview (Not Live Yet)' : 'Standby'}
          </div>
        )}
      </div>

      {/* Floating Blessings */}
      <div className="absolute bottom-14 right-4 flex flex-col items-end gap-1.5 pointer-events-none overflow-hidden">
        {blessings.map((b) => (
          <div
            key={b.id}
            className="animate-blessing-float inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#12100E]/75 backdrop-blur-sm text-white text-xs"
          >
            <BlessingIcon kind={b.kind} />
            <span className="max-w-[120px] truncate">{b.senderName}</span>
          </div>
        ))}
      </div>

      {/* Tap to Unmute Prompt for Viewer if Autoplay Blocked Audio */}
      {role === 'viewer' && isLive && remoteStream && (needsTapToPlay || viewerMuted) && (
        <div className="absolute bottom-3 left-3 z-20">
          <button
            type="button"
            onClick={handleUnmuteTap}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#C84B11] hover:bg-[#A93D0C] text-white text-sm font-medium shadow-md transition-colors cursor-pointer"
          >
            <VolumeX className="w-4 h-4" />
            Tap to Unmute Audio
          </button>
        </div>
      )}

      {/* Bottom-Right Player Actions */}
      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-2">
        {role === 'viewer' && isLive && remoteStream && !viewerMuted && !needsTapToPlay && (
          <button
            type="button"
            onClick={onToggleViewerMuted}
            aria-label="Mute stream audio"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#12100E]/70 hover:bg-[#12100E]/90 text-white backdrop-blur-sm transition-colors cursor-pointer"
          >
            <Volume2 className="w-5 h-5" />
          </button>
        )}
        <button
          type="button"
          onClick={handleFullscreen}
          aria-label="Toggle fullscreen"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-[#12100E]/70 hover:bg-[#12100E]/90 text-white backdrop-blur-sm transition-colors cursor-pointer"
        >
          <Maximize2 className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
}
