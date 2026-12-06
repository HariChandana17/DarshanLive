export type Role = 'host' | 'viewer';

export type ReactionKind = 'namaste' | 'diya' | 'flower' | 'heart';

export type VideoQuality = '480p' | '720p' | '1080p';

export interface RoomSummary {
  roomId: string;
  title: string;
  hostName: string;
  hostConnected: boolean;
  isLive: boolean;
  hostMicMuted?: boolean;
  startedAt: number | null;
  viewerCount: number;
}

export interface AudioDeviceOption {
  deviceId: string;
  label: string;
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
}

export const VIDEO_QUALITY_OPTIONS: QualityOption[] = [
  { value: '1080p', label: 'Full HD (1080p)', width: 1920, height: 1080 },
  { value: '720p', label: 'HD (720p)', width: 1280, height: 720 },
  { value: '480p', label: 'Data Saver (480p)', width: 854, height: 480 },
];

export const STANDBY_IMAGE_URL = '/src/assets/images/puja_standby_diya_1796535980729.jpg';
