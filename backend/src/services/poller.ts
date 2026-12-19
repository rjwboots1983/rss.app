import type { FeedService } from "./feed-service.ts";

/**
 * Opt-in background poller (always disabled in TEST mode and off by default in DEV).
 * Uses a re-entrancy guard so overlapping ticks never pile up.
 */
export class FeedPoller {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly feedService: FeedService,
    private readonly intervalMs: number,
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      await this.feedService.refreshAllSources();
    } finally {
      this.running = false;
    }
  }
}
