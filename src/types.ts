export type Role = 'host' | 'viewer';

export type ReactionKind = 'namaste' | 'diya' | 'flower' | 'heart';

export type VideoQuality = '480p' | '720p' | '1080p';
export type ViewerQuality = 'auto' | VideoQuality;
export type MuteAudioMode = 'bell' | 'custom' | 'silent';

export interface RoomSummary {
  roomId: string;
  title: string;
  hostName: string;
  hostConnected: boolean;
  hasPin?: boolean;
  hostQuality?: VideoQuality;
  isLive: boolean;
  hostMicMuted?: boolean;
  hostMuteAudioActive?: boolean;
  startedAt: number | null;
  viewerCount: number;
}

export interface HostPreferences {
  roomId: string;
  hostName: string;
  title: string;
  quality: VideoQuality;
}

export interface AudioDeviceOption {
  deviceId: string;
  label: string;
}

export interface SavedRecording {
  id: string;
  partNumber: number;
  filename: string;
  url: string;
  sizeBytes: number;
  durationSec: number;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  role: Role;
  text: string;
  timestamp: number;
}

export interface FloatingBlessing {
  id: string;
  senderName: string;
  kind: ReactionKind;
}

export interface QualityOption {
  value: VideoQuality;
  label: string;
  width: number;
  height: number;
  maxBitrate: number;
}

export const VIDEO_QUALITY_OPTIONS: QualityOption[] = [
  { value: '1080p', label: 'Full HD (1080p)', width: 1920, height: 1080, maxBitrate: 4_500_000 },
  { value: '720p', label: 'HD (720p)', width: 1280, height: 720, maxBitrate: 2_500_000 },
  { value: '480p', label: 'Saver (480p)', width: 854, height: 480, maxBitrate: 950_000 },
];

export const VIEWER_QUALITY_OPTIONS: Array<{ value: ViewerQuality; label: string }> = [
  { value: 'auto', label: 'Match Host (HD)' },
  { value: '1080p', label: 'Full HD (1080p)' },
  { value: '720p', label: 'HD (720p)' },
  { value: '480p', label: 'Saver (480p)' },
];

export const STANDBY_IMAGE_URL = '/src/assets/images/puja_standby_diya_1796535980729.jpg';
