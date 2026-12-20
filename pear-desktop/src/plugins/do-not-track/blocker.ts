import fs, { promises } from 'node:fs';
import path from 'node:path';

import { ElectronBlocker } from '@ghostery/adblocker-electron';
import { app, net } from 'electron';
import * as z from 'zod';

const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let blocker: ElectronBlocker | undefined;

const TbSourcesSchema = z.object({
  tb: z.array(z.string()),
});

export const loadTrackerBlockerEngine = async (
  session?: Electron.Session,
  cache: boolean = true,
  additionalBlockLists: string[] = [],
  disableDefaultLists: boolean | unknown[] = false,
) => {
  // Only use cache if no additional blocklists are passed
  const cacheDirectory = path.join(app.getPath('userData'), 'tb_cache');
  if (!fs.existsSync(cacheDirectory)) {
    fs.mkdirSync(cacheDirectory);
  }
  const cachingOptions =
    cache && additionalBlockLists.length === 0
      ? {
          path: path.join(cacheDirectory, 'tb-engine.bin'),
          read: promises.readFile,
          write: promises.writeFile,
        }
      : undefined;
  const cacheAge = cachingOptions
    ? await promises.stat(cachingOptions.path).then(
        ({ mtimeMs }) => Date.now() - mtimeMs,
        () => Infinity,
      )
    : Infinity;
  const tbSources = TbSourcesSchema.safeParse(
    await net
      .fetch(
        'https://raw.githubusercontent.com/organization/tb-list/refs/heads/main/tb.json',
      )
      .then((response) => response.json())
      .catch(() => null),
  );
  const lists = [
    ...((disableDefaultLists && !Array.isArray(disableDefaultLists)) ||
    (Array.isArray(disableDefaultLists) && disableDefaultLists.length > 0)
      ? []
      : tbSources.success
        ? tbSources.data.tb
        : []),
    ...additionalBlockLists,
  ];

  const load = (useCache: boolean) => {
    if (!useCache && lists.length === 0 && !disableDefaultLists) {
      throw new Error('The default blocklists could not be downloaded');
    }

    return ElectronBlocker.fromLists(
      async (url: string) => {
        const response = await net.fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
        return response;
      },
      lists,
      {
        enableCompression: true,
        // When generating the engine for caching, do not load network filters
        // So that enhancing the session works as expected
        // Allowing to define multiple webRequest listeners
        loadNetworkFilters: session !== undefined,
      },
      cachingOptions && {
        ...cachingOptions,
        // An unreadable cache makes it download the lists again
        read: useCache
          ? cachingOptions.read
          : () => Promise.reject(new Error('Outdated')),
      },
    );
  };

  try {
    if (cacheAge < CACHE_MAX_AGE_MS) {
      blocker = await load(true);
    } else {
      try {
        blocker = await load(false);
      } catch (error) {
        if (cacheAge === Infinity) throw error;
        console.warn('Failed to update blocklists, using the old ones', error);
        blocker = await load(true);
      }
    }
    if (session) {
      blocker.enableBlockingInSession(session);
    }
  } catch (error) {
    console.error('Error loading blocker engine', error);
  }
};

export const unloadTrackerBlockerEngine = (session: Electron.Session) => {
  if (blocker) {
    blocker.disableBlockingInSession(session);
  }
};

export const isBlockerEnabled = (session: Electron.Session) =>
  blocker !== undefined && blocker.isBlockingEnabled(session);
