import { t } from '@/i18n';
import { Platform } from '@/types/plugins';
import { createPlugin, LoggerPrefix } from '@/utils';

import { MediaBridge } from './renderer';
import { fetchSegments } from './segments';
import { BridgeServer } from './server';

import type {
  BridgeCommand,
  BridgeState,
  Segment,
  SmtcBridgeConfig,
} from './types';

let server: BridgeServer | undefined;
let bridge: MediaBridge | undefined;

export default createPlugin({
  name: () => t('plugins.windows-smtc-bridge.name'),
  description: () => t('plugins.windows-smtc-bridge.description'),
  restartNeeded: true,
  platform: Platform.Windows,
  config: {
    enabled: true,
    port: 9864,
    sponsorBlock: true,
  } satisfies SmtcBridgeConfig,

  backend: {
    async start({ getConfig, ipc, window }) {
      const { port, sponsorBlock } = await getConfig();

      server = new BridgeServer(port, (command) => {
        if (!window.isDestroyed()) ipc.send('smtc-bridge:command', command);
      });
      server.start();

      ipc.on('smtc-bridge:state', (state: BridgeState) =>
        server?.broadcast(state),
      );
      ipc.on('smtc-bridge:get-segments', async (videoId: string) => {
        if (!sponsorBlock) return;
        try {
          const segments = await fetchSegments(videoId);
          if (!window.isDestroyed()) {
            ipc.send('smtc-bridge:segments', videoId, segments);
          }
        } catch (error) {
          console.warn(LoggerPrefix, 'Failed to get segments', error);
        }
      });
    },
    stop() {
      server?.stop();
      server = undefined;
    },
  },

  renderer: {
    onPlayerApiReady(api, { ipc }) {
      bridge = new MediaBridge(
        api,
        (state) => ipc.send('smtc-bridge:state', state),
        (videoId) => ipc.send('smtc-bridge:get-segments', videoId),
      );
      ipc.on('smtc-bridge:command', (command: BridgeCommand) =>
        bridge?.handleCommand(command),
      );
      ipc.on('smtc-bridge:segments', (videoId: string, segments: Segment[]) =>
        bridge?.setSegments(videoId, segments),
      );
      bridge.start();
    },
    stop({ ipc }) {
      ipc.removeAllListeners('smtc-bridge:command');
      ipc.removeAllListeners('smtc-bridge:segments');
      bridge?.stop();
      bridge = undefined;
    },
  },
});
