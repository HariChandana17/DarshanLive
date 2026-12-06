import { useEffect, useRef, useState } from 'react';
import {
  BellRing,
  Check,
  Circle,
  Copy,
  Download,
  LogOut,
  Mic,
  MicOff,
  Music,
  Radio,
  RefreshCw,
  Share2,
  Square,
  SwitchCamera,
  Upload,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ChatPanel } from './components/ChatPanel';
import { LandingView } from './components/LandingView';
import { VideoStage } from './components/VideoStage';
import { loadSavedHostPreferences, usePujaStream } from './hooks/usePujaStream';
import {
  MuteAudioMode,
  Role,
  RoomSummary,
  VIDEO_QUALITY_OPTIONS,
  VIEWER_QUALITY_OPTIONS,
  VideoQuality,
  ViewerQuality,
} from './types';

function formatRecDuration(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readInitialWatchCode(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  return params.get('watch')?.trim() ?? '';
}

export default function App() {
  const initialWatchCode = readInitialWatchCode();
  const [landingTab, setLandingTab] = useState<Role>(initialWatchCode ? 'viewer' : 'host');
  const [invitedRoomInfo, setInvitedRoomInfo] = useState<(RoomSummary & { exists: boolean }) | null>(null);
  const [viewerMuted, setViewerMuted] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [confirmEndBeforeLeave, setConfirmEndBeforeLeave] = useState(false);
  const muteAudioInputRef = useRef<HTMLInputElement>(null);

  const stream = usePujaStream({ isInviteLink: Boolean(initialWatchCode) });

  useEffect(() => {
    if (!initialWatchCode) return;
    fetch(`/api/rooms/${encodeURIComponent(initialWatchCode)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setInvitedRoomInfo(data);
      })
      .catch(() => {
        // Ignore preview fetch error
      });
  }, [initialWatchCode]);

  const activeRoomId = stream.roomState?.roomId ?? '';

  const buildInviteUrl = (roomId: string) => {
    const url = new URL(window.location.href);
    url.search = `?watch=${encodeURIComponent(roomId)}`;
    url.hash = '';
    return url.toString();
  };

  const handleCopyInvite = async () => {
    if (!activeRoomId) return;
    const shareUrl = buildInviteUrl(activeRoomId);

    if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try {
        await navigator.share({
          title: stream.roomState?.title ?? 'Family Puja Live',
          text: `Join our family puja live stream (Room: ${activeRoomId})`,
          url: shareUrl,
        });
        return;
      } catch {
        // Fall through to clipboard copy
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  const handleGoHome = () => {
    if (stream.joined && stream.role === 'host' && stream.roomState?.isLive && !confirmEndBeforeLeave) {
      setConfirmEndBeforeLeave(true);
      setTimeout(() => setConfirmEndBeforeLeave(false), 4000);
      return;
    }
    setConfirmEndBeforeLeave(false);
    stream.leaveRoom();
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  };

  const handleNavClick = (targetTab: Role) => {
    if (stream.joined) {
      handleGoHome();
    }
    setLandingTab(targetTab);
  };

  const handleInstantStartPuja = () => {
    const prefs = loadSavedHostPreferences();
    setLandingTab('host');
    void stream.joinRoom({
      role: 'host',
      roomId: prefs.roomId,
      name: prefs.hostName || 'Family Host',
      title: prefs.title || 'Family Puja & Aarti',
      quality: prefs.quality,
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#181512]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 h-14 sm:h-16 border-b border-[#E7E1D8] bg-white/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={handleGoHome}
            className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#181512] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Darshan Live
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#5C5349]">
            <button
              type="button"
              onClick={() => handleNavClick('host')}
              className="hover:text-[#181512] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Host Puja
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('viewer')}
              className="hover:text-[#181512] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Join Stream
            </button>
            {!stream.joined && (
              <a
                href="#how-it-works"
                className="hover:text-[#181512] transition-colors whitespace-nowrap shrink-0"
              >
                How It Works
              </a>
            )}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {stream.joined ? (
              <button
                type="button"
                onClick={handleCopyInvite}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#C84B11] hover:bg-[#A93D0C] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedInvite ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                <span>{copiedInvite ? 'Link Copied' : 'Share Invite'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleInstantStartPuja}
                disabled={stream.connecting || stream.restoringSession}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#181512] hover:bg-[#2E2822] disabled:opacity-60 text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Video className="w-4 h-4" />
                <span>{stream.connecting ? 'Opening...' : 'Start Puja'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      {!stream.joined ? (
        <LandingView
          initialTab={landingTab}
          initialRoomCode={initialWatchCode}
          invitedRoomInfo={invitedRoomInfo}
          connecting={stream.connecting}
          error={stream.error}
          onSubmitJoin={(params) => {
            void stream.joinRoom(params);
          }}
        />
      ) : (
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6">
          <div className="grid lg:grid-cols-12 gap-5 lg:gap-6 items-start">
            {/* Video + Controls Column */}
            <section className="lg:col-span-8 space-y-4">
              {stream.mediaError && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-3"
                >
                  <span>{stream.mediaError}</span>
                  <button
                    type="button"
                    onClick={() => void stream.acquireCamera()}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#181512] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                  >
                    Retry Camera
                  </button>
                </div>
              )}

              <VideoStage
                role={stream.role}
                isLive={Boolean(stream.roomState?.isLive)}
                hostConnected={Boolean(stream.roomState?.hostConnected)}
                hostMicMuted={Boolean(stream.roomState?.hostMicMuted)}
                hostMuteAudioActive={Boolean(stream.roomState?.hostMuteAudioActive)}
                startedAt={stream.roomState?.startedAt ?? null}
                localStream={stream.localStream}
                remoteStream={stream.remoteStream}
                cameraEnabled={stream.cameraEnabled}
                facingMode={stream.facingMode}
                blessings={stream.blessings}
                viewerMuted={viewerMuted}
                reconnectingVideo={stream.reconnectingVideo}
                onSetViewerMuted={setViewerMuted}
                onRequestReconnect={stream.requestReconnectVideo}
              />

              {/* Stream Info & Controls Card */}
              <div className="bg-white border border-[#E7E1D8] rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h1 className="font-display text-xl sm:text-2xl font-semibold text-[#181512] truncate">
                      {stream.roomState?.title ?? 'Family Puja Live'}
                    </h1>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-[#5C5349]">
                      <span>Hosted by {stream.roomState?.hostName ?? 'Family Host'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Users className="w-3.5 h-3.5 text-[#857A6D]" />
                        {stream.roomState?.viewerCount ?? 0} watching
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Room: {activeRoomId}</span>
                    </div>
                  </div>

                  {/* Leave Button */}
                  <button
                    type="button"
                    onClick={handleGoHome}
                    className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      confirmEndBeforeLeave
                        ? 'bg-red-600 border-red-600 text-white'
                        : 'bg-white border-[#E7E1D8] text-[#443D35] hover:bg-[#FAF8F5]'
                    }`}
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{confirmEndBeforeLeave ? 'Tap Again to End & Leave' : 'Leave'}</span>
                  </button>
                </div>

                {/* Role-Specific Toolbar */}
                {stream.role === 'host' ? (
                  <div className="pt-3 border-t border-[#E7E1D8] space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {stream.roomState?.isLive ? (
                        <button
                          type="button"
                          onClick={() => void stream.toggleLive(false)}
                          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#181512] hover:bg-[#2E2822] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Radio className="w-4 h-4 text-[#FF7A45]" />
                          <span>End Live Stream</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void stream.toggleLive(true)}
                          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C84B11] hover:bg-[#A93D0C] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Radio className="w-4 h-4" />
                          <span>Go Live Now</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={stream.toggleMic}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                          stream.micEnabled
                            ? 'bg-[#FAF8F5] border-[#E7E1D8] text-[#181512] hover:bg-[#F3EFE9]'
                            : 'bg-red-50 border-red-200 text-red-800'
                        }`}
                      >
                        {stream.micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                        <span>{stream.micEnabled ? 'Mic On' : 'Mic Muted'}</span>
                        {stream.micEnabled && (
                          <span
                            aria-hidden="true"
                            className="w-10 h-1.5 rounded-full bg-[#E7E1D8] overflow-hidden inline-block"
                          >
                            <span
                              className="block h-full bg-emerald-600 transition-[width] duration-75"
                              style={{ width: `${Math.max(8, stream.micLevel)}%` }}
                            />
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={stream.toggleCamera}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                          stream.cameraEnabled
                            ? 'bg-[#FAF8F5] border-[#E7E1D8] text-[#181512] hover:bg-[#F3EFE9]'
                            : 'bg-red-50 border-red-200 text-red-800'
                        }`}
                      >
                        {stream.cameraEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                        <span>{stream.cameraEnabled ? 'Camera On' : 'Camera Off'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void stream.flipCamera()}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] border border-[#E7E1D8] text-sm font-medium text-[#181512] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <SwitchCamera className="w-4 h-4" />
                        <span>Flip Camera</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void stream.toggleMusicMode()}
                        title="Enable Bell & Chant Mode to keep temple bells natural without noise filtering"
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                          stream.musicMode
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-[#FAF8F5] border-[#E7E1D8] text-[#5C5349]'
                        }`}
                      >
                        <Music className="w-4 h-4" />
                        <span>{stream.musicMode ? 'Bell & Chant Mode' : 'Voice Focus'}</span>
                      </button>

                      <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512]">
                        <span className="text-xs text-[#5C5349]">Quality</span>
                        <select
                          aria-label="Stream video quality"
                          value={stream.videoQuality}
                          onChange={(e) => void stream.changeQuality(e.target.value as VideoQuality)}
                          className="bg-transparent text-sm font-medium focus:outline-none cursor-pointer"
                        >
                          {VIDEO_QUALITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      {stream.audioDevices.length > 1 && (
                        <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512]">
                          <span className="text-xs text-[#5C5349]">Mic</span>
                          <select
                            aria-label="Microphone device"
                            value={stream.selectedMicId}
                            onChange={(e) => void stream.changeMicDevice(e.target.value)}
                            className="bg-transparent text-sm font-medium max-w-[160px] truncate focus:outline-none cursor-pointer"
                          >
                            {stream.audioDevices.map((dev) => (
                              <option key={dev.deviceId} value={dev.deviceId}>
                                {dev.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      {stream.isRecording ? (
                        <button
                          type="button"
                          onClick={stream.stopRecording}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>Stop & Save</span>
                          <span aria-hidden="true" className="text-white/50">·</span>
                          <span className="font-mono tabular-nums text-xs">
                            {formatRecDuration(stream.recordingElapsedSec)} (Part {stream.recordingPart})
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void stream.startRecording()}
                          title="Records locally in 30-minute parts without interrupting the live stream"
                          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] border border-[#E7E1D8] text-sm font-medium text-[#181512] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Circle className="w-3.5 h-3.5 text-rose-600 fill-rose-600" />
                          <span>Record</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleCopyInvite}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] border border-[#E7E1D8] text-sm font-medium text-[#181512] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {copiedInvite ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                        <span>{copiedInvite ? 'Copied Link' : 'Copy Invite Link'}</span>
                      </button>
                    </div>

                    {/* Mute Background Audio Strip */}
                    <div className="pt-3 border-t border-[#E7E1D8] flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5C5349]">
                          <BellRing className="w-3.5 h-3.5 text-[#C84B11]" />
                          When mic is muted:
                        </span>

                        <select
                          aria-label="Audio played when microphone is muted"
                          value={stream.muteAudioMode}
                          onChange={(e) => stream.changeMuteAudioMode(e.target.value as MuteAudioMode)}
                          className="min-h-[40px] px-3 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-xs sm:text-sm font-medium text-[#181512] focus:outline-none cursor-pointer"
                        >
                          <option value="bell">Temple Bell Chime (Built-in)</option>
                          {stream.customAudioName && (
                            <option value="custom">Custom: {stream.customAudioName}</option>
                          )}
                          <option value="silent">Stay Silent</option>
                        </select>

                        <input
                          ref={muteAudioInputRef}
                          type="file"
                          accept="audio/*"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              void stream.selectCustomMuteAudioFile(file);
                            }
                            e.target.value = '';
                          }}
                        />

                        <button
                          type="button"
                          onClick={() => muteAudioInputRef.current?.click()}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] border border-[#E7E1D8] text-xs sm:text-sm font-medium text-[#181512] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{stream.customAudioName ? 'Change Audio File' : 'Choose Device Audio'}</span>
                        </button>

                        {stream.customAudioName && (
                          <button
                            type="button"
                            onClick={() => void stream.removeCustomMuteAudio()}
                            aria-label="Remove custom mute audio"
                            title="Remove custom audio file"
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] border border-[#E7E1D8] text-[#5C5349] transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {stream.muteAudioMode !== 'silent' && (
                        <button
                          type="button"
                          onClick={stream.toggleHearMuteAudioLocally}
                          className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                            stream.hearMuteAudioLocally
                              ? 'bg-amber-50 border-amber-200 text-amber-900'
                              : 'bg-[#FAF8F5] border-[#E7E1D8] text-[#5C5349]'
                          }`}
                        >
                          {stream.hearMuteAudioLocally ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                          <span>{stream.hearMuteAudioLocally ? 'Previewing on Speaker' : 'Silent Locally'}</span>
                        </button>
                      )}
                    </div>

                    {/* Saved 30-minute Recording Downloads */}
                    {stream.savedRecordings.length > 0 && (
                      <div className="pt-3 border-t border-[#E7E1D8] space-y-2">
                        <p className="text-xs font-medium text-[#5C5349]">
                          Saved Recordings (auto-saves every 30 min)
                        </p>
                        <div className="divide-y divide-[#F0EAE1]">
                          {stream.savedRecordings.map((rec) => (
                            <div key={rec.id} className="py-2 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-[#181512] truncate">{rec.filename}</p>
                                <p className="text-xs text-[#6B6156] font-mono tabular-nums">
                                  Part {rec.partNumber} · {formatRecDuration(rec.durationSec)} · {formatFileSize(rec.sizeBytes)}
                                </p>
                              </div>
                              <a
                                href={rec.url}
                                download={rec.filename}
                                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#181512] hover:bg-[#2E2822] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Download</span>
                              </a>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="pt-3 border-t border-[#E7E1D8] flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setViewerMuted((m) => !m)}
                        className={`min-h-[44px] px-4 py-2 rounded-xl border text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                          viewerMuted
                            ? 'bg-[#C84B11] border-[#C84B11] text-white'
                            : 'bg-[#FAF8F5] border-[#E7E1D8] text-[#181512] hover:bg-[#F3EFE9]'
                        }`}
                      >
                        {viewerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                        <span>{viewerMuted ? 'Turn On Sound' : 'Sound On'}</span>
                      </button>

                      <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512]">
                        <span className="text-xs text-[#5C5349]">Quality</span>
                        <select
                          aria-label="Viewer video quality"
                          value={stream.viewerQuality}
                          onChange={(e) => stream.changeViewerQuality(e.target.value as ViewerQuality)}
                          className="bg-transparent text-sm font-medium focus:outline-none cursor-pointer"
                        >
                          {VIEWER_QUALITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <button
                        type="button"
                        onClick={stream.requestReconnectVideo}
                        disabled={stream.reconnectingVideo}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] disabled:opacity-70 border border-[#E7E1D8] text-sm font-medium text-[#181512] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className={`w-4 h-4 ${stream.reconnectingVideo ? 'animate-spin' : ''}`} />
                        <span>{stream.reconnectingVideo ? 'Reconnecting...' : 'Refresh Stream'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCopyInvite}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#F3EFE9] border border-[#E7E1D8] text-sm font-medium text-[#181512] inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {copiedInvite ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                        <span>{copiedInvite ? 'Copied Link' : 'Copy Invite Link'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Real-Time Chat Column */}
            <div className="lg:col-span-4">
              <ChatPanel
                messages={stream.messages}
                viewerCount={stream.roomState?.viewerCount ?? 0}
                currentClientId={stream.clientId}
                wsConnected={stream.wsConnected}
                onSendMessage={stream.sendChat}
                onSendReaction={stream.sendReaction}
              />
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
