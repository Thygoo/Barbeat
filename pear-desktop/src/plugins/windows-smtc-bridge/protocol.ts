import {
  COMMAND_ACTIONS,
  type BridgeCommand,
  type CommandAction,
  type Segment,
} from './types';

/** Parses a message from a client, returns null for anything that isn't a valid command */
export const parseCommand = (raw: string): BridgeCommand | null => {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof data !== 'object' || data === null) return null;

  const { type, action, value } = data as Record<string, unknown>;
  if (type !== 'command') return null;
  if (!COMMAND_ACTIONS.includes(action as CommandAction)) return null;

  if (action === 'seek') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return null;
    }
    return { type, action, value };
  }

  return { type, action: action as CommandAction };
};

// The end is slightly early, so landing exactly on it after a skip doesn't count as being inside
const SEGMENT_END_TOLERANCE = 0.25;

export const findActiveSegment = (
  segments: Segment[],
  time: number,
): Segment | undefined =>
  segments.find(
    ([start, end]) => time >= start && time < end - SEGMENT_END_TOLERANCE,
  );

/** Asks Google's image server for a bigger cover than the 60px one in the player bar */
export const upscaleArtwork = (url: string): string =>
  /^https:\/\/[^/]+\.(googleusercontent|ggpht)\.com\//.test(url)
    ? url.replace(/=w\d+-h\d+/, '=w544-h544')
    : url;
