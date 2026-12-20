import { LikeType } from '@/types/datahost-get-state';

import { findActiveSegment, upscaleArtwork } from './protocol';

import type { BridgeCommand, BridgeState, Segment } from './types';
import type { MusicPlayer } from '@/types/music-player';

const POLL_INTERVAL_MS = 1000;
const MAX_POSITION_DRIFT = 2;
const VIDEO_EVENTS = [
  'play',
  'playing',
  'pause',
  'seeked',
  'timeupdate',
  'durationchange',
  'loadedmetadata',
  'emptied',
] as const;

// YouTube Music is replacing <ytmusic-player-bar> with <ytmusic-miniplayer>, and which one
// is on the page depends on the account, so every selector covers both
const SELECTORS = {
  title: 'ytmusic-player-bar .title, ytmusic-miniplayer .ytmusicTrackInfoTitle',
  // The byline is "artist • album • year", and only the artists are wanted
  byline:
    'ytmusic-player-bar .byline, ytmusic-miniplayer .ytmusicTrackInfoBylineItem',
  artwork:
    'ytmusic-player-bar img.image, ytmusic-miniplayer img.ytmusicTrackInfoThumbnail',
  next: '.next-button.ytmusic-player-bar, ytmusic-miniplayer .ytmusicPlayerControlsNextButton button',
  previous:
    '.previous-button.ytmusic-player-bar, ytmusic-miniplayer .ytmusicPlayerControlsPreviousButton button',
  like: '#like-button-renderer, ytmusic-miniplayer like-button-view-model button',
} as const;

type LikeButtonRenderer = HTMLElement & {
  updateLikeStatus?: (status: LikeType) => void;
};

const text = (selector: string) =>
  document.querySelector<HTMLElement>(selector)?.textContent?.trim() ?? '';

const click = (selector: string) =>
  document.querySelector<HTMLElement>(selector)?.click();

const finite = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

export class MediaBridge {
  private segments: Segment[] = [];
  private videoId = '';
  private lastSent = '';
  private video: HTMLVideoElement | null = null;
  private lastPosition = {
    duration: 0,
    progress: 0,
    isPlaying: false,
    rate: 1,
    time: 0,
  };
  private timer?: ReturnType<typeof setInterval>;
  private readonly likeObserver = new MutationObserver(() => this.update());
  private observedLikeButton: Element | null = null;

  constructor(
    private readonly api: MusicPlayer,
    private readonly sendState: (state: BridgeState) => void,
    private readonly requestSegments: (videoId: string) => void,
  ) {}

  start() {
    this.timer = setInterval(this.update, POLL_INTERVAL_MS);
    this.update();
  }

  stop() {
    clearInterval(this.timer);
    this.likeObserver.disconnect();
    this.observedLikeButton = null;
    this.detachVideo();
  }

  setSegments(videoId: string, segments: Segment[]) {
    if (videoId !== this.videoId) return; // The song changed in the meantime
    this.segments = segments;
    this.update();
  }

  handleCommand({ action, value }: BridgeCommand) {
    switch (action) {
      case 'togglePlay':
        if (this.video?.paused ?? true) this.api.playVideo();
        else this.api.pauseVideo();
        break;
      case 'next':
        click(SELECTORS.next);
        break;
      case 'prev':
        click(SELECTORS.previous);
        break;
      case 'seek':
        if (value !== undefined) this.api.seekTo(value);
        break;
      case 'toggleLike':
        this.toggleLike();
        break;
      case 'skipSegment': {
        const segment = findActiveSegment(
          this.segments,
          this.api.getCurrentTime(),
        );
        if (segment) this.api.seekTo(segment[1]);
        break;
      }
    }
  }

  private readonly update = () => {
    this.attachVideo();
    this.observeLikeButton();

    const videoId = this.api.getVideoData()?.video_id ?? '';
    if (videoId !== this.videoId) {
      this.videoId = videoId;
      this.segments = [];
      if (videoId) this.requestSegments(videoId);
    }

    const state = this.readState();
    this.updateMediaSession(state);

    const serialized = JSON.stringify(state);
    if (serialized === this.lastSent) return;
    this.lastSent = serialized;
    this.sendState(state);
  };

  private readState(): BridgeState {
    const data = this.api.getVideoData();
    const progress = finite(this.api.getCurrentTime());
    // The new player bar shows a notice instead of the song during ads
    const isAd = !!document.querySelector('#movie_player.ad-showing');

    return {
      type: 'state',
      app: 'pear-desktop',
      title: (!isAd && text(SELECTORS.title)) || (data?.title ?? ''),
      artist:
        (!isAd && text(SELECTORS.byline).split('•')[0].trim()) ||
        (data?.author ?? ''),
      artwork: upscaleArtwork(
        document.querySelector<HTMLImageElement>(SELECTORS.artwork)?.src ?? '',
      ),
      isPlaying: !!this.video && !this.video.paused && !this.video.ended,
      isLiked: this.isLiked(),
      progress: Math.floor(progress),
      duration: Math.floor(finite(this.api.getDuration())),
      sponsorBlockActive: !!findActiveSegment(this.segments, progress),
    };
  }

  private updateMediaSession(state: BridgeState) {
    const { mediaSession } = navigator;
    if (!state.title) return;

    const current = mediaSession.metadata;
    if (
      current?.title !== state.title ||
      current?.artist !== state.artist ||
      (state.artwork && current?.artwork[0]?.src !== state.artwork)
    ) {
      mediaSession.metadata = new MediaMetadata({
        title: state.title,
        artist: state.artist,
        album: current?.title === state.title ? current.album : '',
        artwork: state.artwork.startsWith('https://')
          ? [{ src: state.artwork, sizes: '544x544' }]
          : [],
      });
      this.registerActionHandlers();
    }

    mediaSession.playbackState = state.isPlaying ? 'playing' : 'paused';
    this.updatePositionState(state);
  }

  // Windows advances the position by itself, so it's only sent when it would be wrong
  private updatePositionState({ duration, progress, isPlaying }: BridgeState) {
    if (duration <= 0) return;

    const rate = this.video?.playbackRate || 1;
    const now = performance.now() / 1000;
    const last = this.lastPosition;
    const expected =
      last.progress + (last.isPlaying ? (now - last.time) * last.rate : 0);
    if (
      last.duration === duration &&
      last.rate === rate &&
      last.isPlaying === isPlaying &&
      Math.abs(expected - progress) < MAX_POSITION_DRIFT
    ) {
      return;
    }

    this.lastPosition = { duration, progress, isPlaying, rate, time: now };
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(progress, duration),
      playbackRate: rate,
    });
  }

  // The site registers its own handlers on song changes, so these are applied again with the metadata
  private registerActionHandlers() {
    const { mediaSession } = navigator;
    const run = (command: Omit<BridgeCommand, 'type'>) => () =>
      this.handleCommand({ type: 'command', ...command });

    mediaSession.setActionHandler('play', () => this.api.playVideo());
    mediaSession.setActionHandler('pause', () => this.api.pauseVideo());
    mediaSession.setActionHandler('nexttrack', run({ action: 'next' }));
    mediaSession.setActionHandler('previoustrack', run({ action: 'prev' }));
    mediaSession.setActionHandler('seekto', ({ seekTime }) => {
      if (typeof seekTime === 'number') this.api.seekTo(seekTime);
    });
  }

  private get likeButton() {
    return document.querySelector<LikeButtonRenderer>(SELECTORS.like);
  }

  private isLiked() {
    const button = this.likeButton;
    return (
      button?.getAttribute('like-status') === LikeType.Like ||
      button?.getAttribute('aria-pressed') === 'true'
    );
  }

  private toggleLike() {
    const button = this.likeButton?.matches('button')
      ? this.likeButton
      : this.likeButton?.querySelector<HTMLElement>(
          '#button-shape-like button',
        );
    if (button) {
      button.click();
      return;
    }

    this.likeButton?.updateLikeStatus?.(
      this.isLiked() ? LikeType.Indifferent : LikeType.Like,
    );
  }

  private observeLikeButton() {
    const button = this.likeButton;
    if (button === this.observedLikeButton) return;

    this.likeObserver.disconnect();
    this.observedLikeButton = button;
    if (button) {
      this.likeObserver.observe(button, {
        attributeFilter: ['like-status', 'aria-pressed'],
      });
    }
  }

  private attachVideo() {
    const video = document.querySelector<HTMLVideoElement>('video');
    if (video === this.video) return;

    this.detachVideo();
    this.video = video;
    for (const event of VIDEO_EVENTS) {
      video?.addEventListener(event, this.update);
    }
  }

  private detachVideo() {
    for (const event of VIDEO_EVENTS) {
      this.video?.removeEventListener(event, this.update);
    }
    this.video = null;
  }
}
