import type { PluginConfig } from '@/types/plugins';

export type Segment = [start: number, end: number];

export type BridgeState = {
  type: 'state';
  app: 'pear-desktop';
  title: string;
  artist: string;
  artwork: string;
  isPlaying: boolean;
  isLiked: boolean;
  /** Seconds */
  progress: number;
  /** Seconds */
  duration: number;
  /** True while the playhead is inside a SponsorBlock segment */
  sponsorBlockActive: boolean;
};

export const COMMAND_ACTIONS = [
  'togglePlay',
  'next',
  'prev',
  'seek',
  'toggleLike',
  'skipSegment',
] as const;

export type CommandAction = (typeof COMMAND_ACTIONS)[number];

export type BridgeCommand = {
  type: 'command';
  action: CommandAction;
  /** Target position in seconds, only used by `seek` */
  value?: number;
};

export type SmtcBridgeConfig = PluginConfig & {
  port: number;
  /** Look up SponsorBlock segments so they can be skipped from the flyout */
  sponsorBlock: boolean;
};
