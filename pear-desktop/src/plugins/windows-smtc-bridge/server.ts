import { WebSocket, WebSocketServer } from 'ws';

import { LoggerPrefix } from '@/utils';

import { parseCommand } from './protocol';

import type { BridgeCommand, BridgeState } from './types';

const HOST = '127.0.0.1';
const RETRY_DELAY_MS = 10_000;

export class BridgeServer {
  private server?: WebSocketServer;
  private retryTimer?: NodeJS.Timeout;
  private lastState?: string;

  constructor(
    private readonly port: number,
    private readonly onCommand: (command: BridgeCommand) => void,
  ) {}

  start() {
    const server = new WebSocketServer({
      host: HOST,
      port: this.port,
      maxPayload: 4096,
      // Browsers always send an Origin header and native clients don't.
      // Without this, any website could connect and control playback.
      verifyClient: ({ origin }: { origin?: string }) => !origin,
    });
    this.server = server;

    server.on('connection', (socket) => {
      socket.on('error', (error) =>
        console.warn(LoggerPrefix, 'SMTC bridge client error', error),
      );
      socket.on('message', (data) => {
        const command = parseCommand((data as Buffer).toString('utf8'));
        if (command) this.onCommand(command);
      });

      if (this.lastState) socket.send(this.lastState);
    });

    server.on('error', (error) => {
      console.error(
        LoggerPrefix,
        `SMTC bridge could not listen on port ${this.port}, retrying`,
        error,
      );
      server.close();
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.start(), RETRY_DELAY_MS);
    });
  }

  broadcast(state: BridgeState) {
    const message = JSON.stringify(state);
    if (message === this.lastState) return;
    this.lastState = message;

    for (const client of this.server?.clients ?? []) {
      if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  }

  stop() {
    clearTimeout(this.retryTimer);
    for (const client of this.server?.clients ?? []) client.terminate();
    this.server?.close();
    this.server = undefined;
  }
}
