// What the in-player blocker removes. It's updated from the web, so it can be fixed
// without a new release. It's only ever data, never code.

export interface BlockerRules {
  version: number;
  /** Removed from video responses */
  playerKeys: string[];
}

export const RULES_URL =
  'https://raw.githubusercontent.com/Thygoo/Barbeat/main/adblock-rules.json';

export const DEFAULT_RULES: BlockerRules = {
  version: 1,
  playerKeys: ['playerAds', 'adPlacements', 'adSlots'],
};

const MAX_SIZE = 64 * 1024;
const MAX_NAMES = 100;
const NAME = /^[A-Za-z][A-Za-z0-9_]{1,63}$/;

/** Returns null unless everything is valid, so a broken file never replaces working rules */
export const parseRules = (text: string): BlockerRules | null => {
  if (text.length > MAX_SIZE) return null;

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof data !== 'object' || data === null) return null;

  const { version, playerKeys } = data as Record<string, unknown>;
  if (typeof version !== 'number' || !Number.isSafeInteger(version)) {
    return null;
  }
  if (version < 1) return null;
  if (!Array.isArray(playerKeys) || playerKeys.length > MAX_NAMES) return null;
  if (
    !playerKeys.every(
      (key): key is string => typeof key === 'string' && NAME.test(key),
    )
  ) {
    return null;
  }

  return { version, playerKeys };
};
