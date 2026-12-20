import { promises } from 'node:fs';
import path from 'node:path';

import { app, net } from 'electron';

import {
  DEFAULT_RULES,
  parseRules,
  RULES_URL,
  type BlockerRules,
} from './rules';

const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;

export class RulesUpdater {
  private rules = DEFAULT_RULES;
  private timer?: ReturnType<typeof setInterval>;
  private readonly file = path.join(
    app.getPath('userData'),
    'adblock-rules.json',
  );
  private readonly cached = this.readCache();

  constructor(private readonly onChange: (rules: BlockerRules) => void) {}

  async get(): Promise<BlockerRules> {
    await this.cached;
    return this.rules;
  }

  start() {
    this.stop();
    const update = () => {
      this.update().catch(console.error);
    };
    this.timer = setInterval(update, UPDATE_INTERVAL_MS);
    update();
  }

  stop() {
    clearInterval(this.timer);
  }

  private async readCache() {
    try {
      const cached = parseRules(await promises.readFile(this.file, 'utf-8'));
      if (cached && cached.version > this.rules.version) this.rules = cached;
    } catch {
      // Nothing was downloaded yet
    }
  }

  private async update() {
    await this.cached;

    try {
      const response = await net.fetch(RULES_URL, {
        signal: AbortSignal.timeout(15_000),
        cache: 'no-cache',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const latest = parseRules(await response.text());
      if (!latest) throw new Error('The downloaded rules are not valid');
      if (latest.version <= this.rules.version) return;

      this.rules = latest;
      console.log(`Updated blocker rules to version ${latest.version}`);
      this.onChange(latest);
      await promises.writeFile(this.file, JSON.stringify(latest));
    } catch (error) {
      console.warn(
        'Failed to update blocker rules, keeping the current',
        error,
      );
    }
  }
}
