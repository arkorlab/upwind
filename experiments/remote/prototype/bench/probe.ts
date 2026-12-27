import type { CDPSession, Page } from 'playwright';

/** Milliseconds on this machine's monotonic clock. Everything a sample reports is on it. */
export const now = () => Number(process.hrtime.bigint()) / 1e6;

export interface Expectation {
  selector: string;
  /** A computed style property. Without one the element's text is what must match. */
  property?: string;
  value: string;
}

interface Seen {
  domAt: number;
  paintedAt: number;
  /** Values the element showed on the way that were neither the one before nor the one expected. */
  others: string[];
}

/** Runs in the page, before anything of the application does. */
function install() {
  const read = ({ selector, property }: Expectation) => {
    const element = document.querySelector(selector);
    if (!element) return undefined;
    return property
      ? getComputedStyle(element).getPropertyValue(property)
      : (element.textContent ?? '');
  };
  const page = window as any;
  page.__boot = Math.random();
  page.__watch = (expected: Expectation) =>
    new Promise<Seen>((resolve) => {
      const before = read(expected);
      const others: string[] = [];
      let done = false;
      const check = () => {
        if (done) return;
        const value = read(expected);
        if (value !== expected.value) {
          if (value !== undefined && value !== before && others.at(-1) !== value)
            others.push(value);
          return;
        }
        done = true;
        observer.disconnect();
        const domAt = performance.now();
        // The next frame has the change in it. A message posted from its callback is handled after
        // that frame was painted, so this is when the pixels were handed to the compositor. The
        // display's own delay is not in it, and is the same for a local dev server.
        requestAnimationFrame(() => {
          const channel = new MessageChannel();
          channel.port1.onmessage = () => resolve({ domAt, paintedAt: performance.now(), others });
          channel.port2.postMessage(0);
        });
      };
      const observer = new MutationObserver(check);
      observer.observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      const frame = () => {
        check();
        if (!done) requestAnimationFrame(frame);
      };
      frame();
    });
}

export interface NetworkEvent {
  at: number;
  kind: 'ws' | 'request' | 'response';
  detail: string;
  bytes: number;
}

export class Probe {
  readonly page: Page;
  readonly events: NetworkEvent[] = [];
  #offset = 0;
  #boot = 0;

  private constructor(page: Page) {
    this.page = page;
  }

  static async open(page: Page, url: string): Promise<Probe> {
    const probe = new Probe(page);
    await page.addInitScript(install);
    const session = await page.context().newCDPSession(page);
    await session.send('Network.enable');
    probe.#listen(session);
    await page.goto(url, { waitUntil: 'load', timeout: 180_000 });
    await page.waitForFunction(() => (window as any).__boot !== undefined);
    await probe.calibrate();
    return probe;
  }

  // CDP's monotonic timestamps are Chromium's TimeTicks, which is the clock `now` reads: CLOCK_MONOTONIC
  // on Linux and mach_absolute_time on macOS. `calibrate` checks that rather than trusting it.
  #listen(session: CDPSession) {
    const urls = new Map<string, string>();
    session.on('Network.webSocketFrameReceived', ({ timestamp, response }) => {
      const type = /"type":"?([\w-]+)/.exec(response.payloadData)?.[1] ?? '';
      this.events.push({
        at: timestamp * 1000,
        kind: 'ws',
        detail: type,
        bytes: response.payloadData.length,
      });
    });
    session.on('Network.requestWillBeSent', ({ timestamp, request, requestId }) => {
      const url = new URL(request.url);
      urls.set(requestId, url.pathname);
      const rsc = url.searchParams.has('_rsc') ? ' rsc' : '';
      this.events.push({
        at: timestamp * 1000,
        kind: 'request',
        detail: `${url.pathname}${rsc}`,
        bytes: 0,
      });
    });
    session.on('Network.loadingFinished', ({ timestamp, requestId, encodedDataLength }) => {
      this.events.push({
        at: timestamp * 1000,
        kind: 'response',
        detail: urls.get(requestId) ?? '',
        bytes: encodedDataLength,
      });
    });
  }

  /**
   * Finds what to add to the page's `performance.now()` to be on this process's clock. The error is at
   * most half the fastest exchange of the lot, which is returned.
   */
  async calibrate(): Promise<number> {
    let best = Infinity;
    for (let i = 0; i < 40; i += 1) {
      const from = now();
      const [at, boot] = await this.page.evaluate(() => [
        performance.now(),
        (window as any).__boot,
      ]);
      const to = now();
      if (to - from < best) {
        best = to - from;
        this.#offset = (from + to) / 2 - at!;
      }
      this.#boot = boot!;
    }
    return best / 2;
  }

  /**
   * Starts watching, runs `save`, and waits for the page to show what is expected. Resolves to
   * undefined after `timeout`.
   */
  async measure(expected: Expectation, save: () => void, timeout = 15_000) {
    const watch = () =>
      this.page.evaluate((e) => (window as any).__watch(e) as Promise<Seen>, expected);
    let pending = watch();
    pending.catch(() => {});
    // An exchange with the page after the watch was sent: it is in place once this returns.
    await this.page.evaluate(() => 0);
    this.events.length = 0;
    const savedAt = now();
    save();
    const deadline = savedAt + timeout;
    let reloaded = false;
    for (;;) {
      const left = deadline - now();
      if (left <= 0) return { savedAt, seen: undefined, reloaded };
      let timer: NodeJS.Timeout | undefined;
      try {
        const seen = await Promise.race([
          pending,
          new Promise<undefined>((r) => (timer = setTimeout(r, left, undefined))),
        ]);
        if (!seen) return { savedAt, seen: undefined, reloaded };
        const boot = await this.page.evaluate(() => (window as any).__boot);
        if (boot !== this.#boot) {
          reloaded = true;
          await this.calibrate();
        }
        return {
          savedAt,
          reloaded,
          seen: {
            domAt: seen.domAt + this.#offset,
            paintedAt: seen.paintedAt + this.#offset,
            others: seen.others,
          },
        };
      } catch {
        // The document was replaced under the watch: a full reload. Watch the new one.
        reloaded = true;
        await new Promise((r) => setTimeout(r, 5));
        pending = watch();
        pending.catch(() => {});
      } finally {
        clearTimeout(timer);
      }
    }
  }

  /** The largest difference seen between CDP's timestamps and this process's clock, as a check. */
  async clockCheck(): Promise<number> {
    this.events.length = 0;
    const from = now();
    await this.page.evaluate(() => fetch('/favicon.ico?check').catch(() => {}));
    const to = now();
    const sent = this.events.find(({ kind }) => kind === 'request');
    if (!sent) return NaN;
    return sent.at < from ? from - sent.at : sent.at > to ? sent.at - to : 0;
  }
}
