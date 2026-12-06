import { FormEvent, useEffect, useState } from 'react';
import { Camera, Flame, HeartHandshake, KeyRound, Radio, RefreshCw, Share2, Video } from 'lucide-react';
import { JoinParams, loadSavedHostPreferences } from '../hooks/usePujaStream';
import { Role, RoomSummary, STANDBY_IMAGE_URL, VIDEO_QUALITY_OPTIONS, VideoQuality } from '../types';

interface LandingViewProps {
  initialTab: Role;
  initialRoomCode: string;
  invitedRoomInfo: (RoomSummary & { exists: boolean }) | null;
  connecting: boolean;
  error: string | null;
  onSubmitJoin: (params: JoinParams) => void;
}

function generateDefaultRoomCode(): string {
  const words = ['puja', 'aarti', 'diya', 'prayer'];
  const word = words[Math.floor(Math.random() * words.length)];
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${word}-${suffix}`;
}

function extractRoomCode(input: string): string {
  const trimmed = input.trim();
  if (trimmed.includes('watch=')) {
    try {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://example.com/${trimmed}`);
      const watchParam = url.searchParams.get('watch');
      if (watchParam) return watchParam;
    } catch {
      const match = trimmed.match(/watch=([a-zA-Z0-9-]+)/);
      if (match) return match[1];
    }
  }
  return trimmed
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
}

export function LandingView({
  initialTab,
  initialRoomCode,
  invitedRoomInfo,
  connecting,
  error,
  onSubmitJoin,
}: LandingViewProps) {
  const [savedPrefs] = useState(() => loadSavedHostPreferences());
  const [activeTab, setActiveTab] = useState<Role>(initialTab);
  const [hostName, setHostName] = useState(savedPrefs.hostName);
  const [ceremonyTitle, setCeremonyTitle] = useState(savedPrefs.title);
  const [hostRoomCode, setHostRoomCode] = useState(savedPrefs.roomId);
  const [hostPin, setHostPin] = useState('');
  const [hostQuality, setHostQuality] = useState<VideoQuality>(savedPrefs.quality);

  const [viewerName, setViewerName] = useState('');
  const [viewerRoomInput, setViewerRoomInput] = useState(initialRoomCode);
  const [localError, setLocalError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialRoomCode) {
      setViewerRoomInput(initialRoomCode);
    }
  }, [initialRoomCode]);

  const handleHostSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const cleanedCode = extractRoomCode(hostRoomCode);
    if (cleanedCode.length < 3) {
      setLocalError('Room code must be at least 3 letters or numbers.');
      return;
    }
    const cleanedPin = hostPin.trim();
    if (cleanedPin && cleanedPin.length < 4) {
      setLocalError('Host PIN must be at least 4 characters (or leave blank).');
      return;
    }
    onSubmitJoin({
      role: 'host',
      roomId: cleanedCode,
      name: hostName.trim() || 'Family Host',
      title: ceremonyTitle.trim() || 'Family Puja & Aarti',
      pin: cleanedPin || undefined,
      quality: hostQuality,
    });
  };

  const handleViewerSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const cleanedCode = extractRoomCode(viewerRoomInput);
    if (cleanedCode.length < 3) {
      setLocalError('Please enter a valid room code or paste the invite link.');
      return;
    }
    onSubmitJoin({
      role: 'viewer',
      roomId: cleanedCode,
      name: viewerName.trim() || 'Family Member',
    });
  };

  const activeError = localError || error;
  const isInviteFlow = Boolean(initialRoomCode);

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 lg:py-14">
      <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
        {/* Left Column: Intro + Single Action Surface */}
        <div className="lg:col-span-6 flex flex-col justify-center">
          <p className="text-xs sm:text-sm text-[#6B6156] mb-3">
            {isInviteFlow && invitedRoomInfo?.exists
              ? `Invited to ${invitedRoomInfo.title} · Hosted by ${invitedRoomInfo.hostName}`
              : 'Private family stream · Saved room link with auto-rejoin'}
          </p>

          <h1 className="font-display text-3xl sm:text-5xl font-semibold tracking-tight text-[#181512] leading-[1.1] text-balance mb-4">
            {isInviteFlow && invitedRoomInfo?.exists
              ? `Join ${invitedRoomInfo.title}`
              : 'Share your family puja live, from anywhere.'}
          </h1>

          <p className="text-base text-[#5C5349] leading-relaxed max-w-xl mb-7">
            {isInviteFlow
              ? 'Enter your name below to watch the live video feed and greet family members in real time.'
              : 'Stream clear HD video and voice directly from your phone or laptop camera. Relatives join with one link and send blessings in real time.'}
          </p>

          {/* Main Form Card */}
          <div className="bg-white border border-[#E7E1D8] rounded-2xl p-5 sm:p-6">
            {/* Segmented Switcher */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3EFE9] rounded-xl mb-5" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'host'}
                onClick={() => {
                  setLocalError(null);
                  setActiveTab('host');
                }}
                className={`min-h-[44px] px-3 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
                  activeTab === 'host'
                    ? 'bg-white text-[#181512] shadow-xs'
                    : 'text-[#5C5349] hover:text-[#181512]'
                }`}
              >
                <Video className="w-4 h-4 shrink-0" />
                <span>Host a Puja</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'viewer'}
                onClick={() => {
                  setLocalError(null);
                  setActiveTab('viewer');
                }}
                className={`min-h-[44px] px-3 py-2 text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
                  activeTab === 'viewer'
                    ? 'bg-white text-[#181512] shadow-xs'
                    : 'text-[#5C5349] hover:text-[#181512]'
                }`}
              >
                <Radio className="w-4 h-4 shrink-0" />
                <span>Join as Family</span>
              </button>
            </div>

            {activeError && (
              <div
                role="alert"
                className="mb-4 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
              >
                {activeError}
              </div>
            )}

            {activeTab === 'host' ? (
              <form onSubmit={handleHostSubmit} className="space-y-4">
                <div>
                  <label htmlFor="ceremony-title" className="block text-xs font-medium text-[#443D35] mb-1.5">
                    Ceremony Title
                  </label>
                  <input
                    id="ceremony-title"
                    type="text"
                    maxLength={80}
                    value={ceremonyTitle}
                    onChange={(e) => setCeremonyTitle(e.target.value)}
                    placeholder="e.g., Morning Satyanarayan Puja"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11]"
                  />
                </div>

                <div className="grid sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="host-name" className="block text-xs font-medium text-[#443D35] mb-1.5">
                      Your Name
                    </label>
                    <input
                      id="host-name"
                      type="text"
                      maxLength={40}
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      placeholder="e.g., Priya"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11]"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="host-room" className="block text-xs font-medium text-[#443D35]">
                        Saved Room Code
                      </label>
                      <button
                        type="button"
                        onClick={() => setHostRoomCode(generateDefaultRoomCode())}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C84B11] hover:text-[#A93D0C] cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>New Code</span>
                      </button>
                    </div>
                    <input
                      id="host-room"
                      type="text"
                      maxLength={32}
                      value={hostRoomCode}
                      onChange={(e) => setHostRoomCode(e.target.value)}
                      placeholder="sharma-puja"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm font-mono text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11]"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="host-pin" className="flex items-center gap-1.5 text-xs font-medium text-[#443D35] mb-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-[#857A6D]" />
                      <span>Host PIN (for rejoin)</span>
                    </label>
                    <input
                      id="host-pin"
                      type="password"
                      inputMode="numeric"
                      maxLength={20}
                      value={hostPin}
                      onChange={(e) => setHostPin(e.target.value)}
                      placeholder="Optional 4+ digit PIN"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm font-mono text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11]"
                    />
                  </div>
                  <div>
                    <label htmlFor="host-quality" className="block text-xs font-medium text-[#443D35] mb-1.5">
                      Video Quality
                    </label>
                    <select
                      id="host-quality"
                      value={hostQuality}
                      onChange={(e) => setHostQuality(e.target.value as VideoQuality)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11] cursor-pointer"
                    >
                      {VIDEO_QUALITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={connecting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#C84B11] hover:bg-[#A93D0C] disabled:opacity-60 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>{connecting ? 'Preparing Stream...' : 'Open Camera Preview'}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleViewerSubmit} className="space-y-4">
                <div>
                  <label htmlFor="viewer-name" className="block text-xs font-medium text-[#443D35] mb-1.5">
                    Your Name
                  </label>
                  <input
                    id="viewer-name"
                    type="text"
                    maxLength={40}
                    value={viewerName}
                    onChange={(e) => setViewerName(e.target.value)}
                    placeholder="e.g., Dadi, Uncle Raj"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11]"
                  />
                </div>

                <div>
                  <label htmlFor="viewer-room" className="block text-xs font-medium text-[#443D35] mb-1.5">
                    Room Code or Invite Link
                  </label>
                  <input
                    id="viewer-room"
                    type="text"
                    value={viewerRoomInput}
                    onChange={(e) => setViewerRoomInput(e.target.value)}
                    placeholder="Paste invite link or room code (e.g., puja-4k2m)"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm font-mono text-[#181512] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={connecting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#181512] hover:bg-[#2E2822] disabled:opacity-60 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Radio className="w-4 h-4 shrink-0" />
                  <span>{connecting ? 'Joining Stream...' : 'Watch Live Stream'}</span>
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Right Column: Serene Altar Visual */}
        <div className="lg:col-span-6">
          <div className="relative rounded-2xl overflow-hidden border border-[#E7E1D8] bg-[#181512] min-h-[280px] sm:min-h-[360px] lg:h-full">
            {!imgFailed ? (
              <img
                src={STANDBY_IMAGE_URL}
                alt="Traditional brass oil lamp glowing softly beside marigold and jasmine flowers"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover min-h-[280px] lg:absolute lg:inset-0"
              />
            ) : (
              <div className="w-full h-full min-h-[280px] flex items-center justify-center bg-gradient-to-br from-[#2B1D14] to-[#12100E]">
                <Flame className="w-12 h-12 text-amber-300" />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6 text-white">
              <p className="font-display text-xl sm:text-2xl font-medium leading-snug">
                Bring everyone home for the aarti.
              </p>
              <p className="text-xs sm:text-sm text-stone-200 mt-1.5">
                HD video feed · Real-time family chat · Works on mobile and desktop
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 3-Step Guide */}
      <section id="how-it-works" className="mt-14 pt-10 border-t border-[#E7E1D8]">
        <div className="grid sm:grid-cols-3 gap-8">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#E7E1D8] flex items-center justify-center text-[#C84B11]">
              <Camera className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-[#181512]">01. Start your camera</h3>
            <p className="text-sm text-[#5C5349] leading-relaxed">
              Open Host a Puja, check the framing of your altar, and switch between front or rear camera anytime.
            </p>
          </div>

          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#E7E1D8] flex items-center justify-center text-[#C84B11]">
              <Share2 className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-[#181512]">02. Share one invite link</h3>
            <p className="text-sm text-[#5C5349] leading-relaxed">
              Copy your saved room link and send it in your family group chat—no apps or accounts needed.
            </p>
          </div>

          <div className="space-y-2">
            <div className="w-10 h-10 rounded-xl bg-white border border-[#E7E1D8] flex items-center justify-center text-[#C84B11]">
              <HeartHandshake className="w-5 h-5" />
            </div>
            <h3 className="text-base font-semibold text-[#181512]">03. Celebrate together</h3>
            <p className="text-sm text-[#5C5349] leading-relaxed">
              Watch the puja live in crisp HD with clear voice audio while relatives greet each other and send blessings.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
