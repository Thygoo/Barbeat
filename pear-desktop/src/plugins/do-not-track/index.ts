import {
  contextBridge,
  ipcRenderer,
  webFrame,
  type BrowserWindow,
} from 'electron';

import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import {
  isBlockerEnabled,
  loadTrackerBlockerEngine,
  unloadTrackerBlockerEngine,
} from './blocker';
import { inject, isInjected, setRules } from './injectors/inject';
import injectCliqzPreload from './injectors/inject-cliqz-preload';
import { RulesUpdater } from './rules-updater';
import { blockers } from './types';

import type { BlockerRules } from './rules';

const GET_RULES = 'do-not-track:get-rules';
const RULES_CHANGED = 'do-not-track:rules-changed';

const injectInPlayer = async (script: string) => {
  // The built-in rules apply until these arrive, as waiting could let the page load first
  ipcRenderer.on(RULES_CHANGED, (_, rules: BlockerRules) => setRules(rules));
  ipcRenderer
    .invoke(GET_RULES)
    .then((rules: BlockerRules) => setRules(rules))
    .catch(console.error);

  inject(contextBridge);
  await webFrame.executeJavaScript(script);
};

export interface TrackerBlockerConfig {
  /**
   * Whether to enable the tracker blocker.
   * @default true
   */
  enabled: boolean;
  /**
   * When enabled, the tracker blocker will cache the blocklists.
   * @default true
   */
  cache: boolean;
  /**
   * Which tracker blocker to use.
   * @default blockers.InPlayer
   */
  blocker: (typeof blockers)[keyof typeof blockers];
  /**
   * Additional list of filters to use.
   * @example ["https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt"]
   * @default []
   */
  additionalBlockLists: string[];
  /**
   * Disable the default blocklists.
   * @default false
   */
  disableDefaultLists: boolean;
}

export default createPlugin({
  name: () => t('plugins.do-not-track.name'),
  description: () => t('plugins.do-not-track.description'),
  restartNeeded: false,
  config: {
    enabled: false,
    cache: true,
    blocker: blockers.InPlayer,
    additionalBlockLists: [],
    disableDefaultLists: false,
  } as TrackerBlockerConfig,
  menu: async ({ getConfig, setConfig }) => {
    const config = await getConfig();

    return [
      {
        label: t('plugins.do-not-track.menu.blocker'),
        submenu: Object.values(blockers).map((blocker) => ({
          label: blocker,
          type: 'radio',
          checked: (config.blocker || blockers.WithBlocklists) === blocker,
          click() {
            setConfig({ blocker });
          },
        })),
      },
    ];
  },
  backend: {
    mainWindow: null as BrowserWindow | null,
    rulesUpdater: null as RulesUpdater | null,
    async start({ getConfig, ipc, window }) {
      const rulesUpdater = new RulesUpdater((rules) =>
        ipc.send(RULES_CHANGED, rules),
      );
      this.rulesUpdater = rulesUpdater;
      ipc.handle(GET_RULES, () => rulesUpdater.get());

      const config = await getConfig();
      this.mainWindow = window;

      if (config.blocker === blockers.InPlayer) {
        rulesUpdater.start();
      } else {
        await loadTrackerBlockerEngine(
          window.webContents.session,
          config.cache,
          config.additionalBlockLists,
          config.disableDefaultLists,
        );
      }
    },
    stop({ ipc, window }) {
      this.rulesUpdater?.stop();
      ipc.removeHandler(GET_RULES);

      if (isBlockerEnabled(window.webContents.session)) {
        unloadTrackerBlockerEngine(window.webContents.session);
      }
    },
    async onConfigChange(newConfig) {
      if (newConfig.blocker === blockers.InPlayer) this.rulesUpdater?.start();
      else this.rulesUpdater?.stop();

      if (this.mainWindow) {
        if (
          newConfig.blocker === blockers.WithBlocklists &&
          !isBlockerEnabled(this.mainWindow.webContents.session)
        ) {
          await loadTrackerBlockerEngine(
            this.mainWindow.webContents.session,
            newConfig.cache,
            newConfig.additionalBlockLists,
            newConfig.disableDefaultLists,
          );
        }
      }
    },
  },
  preload: {
    // see #1478
    script: `const _prunerFn = window._pruner;
    window._pruner = undefined;
    JSON.parse = new Proxy(JSON.parse, {
      apply() {
        return _prunerFn(Reflect.apply(...arguments));
      },
    });
    Response.prototype.json = new Proxy(Response.prototype.json, {
      apply() {
        return Reflect.apply(...arguments).then((o) => _prunerFn(o));
      },
    }); 0`,
    async start({ getConfig }) {
      const config = await getConfig();

      if (config.blocker === blockers.InPlayer && !isInjected()) {
        await injectInPlayer(this.script);
      } else if (config.blocker === blockers.WithBlocklists) {
        await injectCliqzPreload();
      }
    },
    async onConfigChange(newConfig) {
      if (newConfig.blocker === blockers.InPlayer && !isInjected()) {
        await injectInPlayer(this.script);
      }
    },
  },
});
