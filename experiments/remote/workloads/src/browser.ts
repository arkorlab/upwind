/**
 * An agent's page, and the clock an edit is measured by.
 *
 * A script in every document waits, frame by frame, for what an edit is expected to show, and says
 * when the frame after it was drawn. Its clock and this process's are one: both are the machine's
 * monotonic clock, offset by a time origin each reads from the wall clock (`clockOffsetMs` is what is
 * left between them). When this process heard of it is kept too, which no clock of a page's is in.
 */
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core';

import { type Expectation, foreignAgents } from './workload.ts';

export type PageExpectation = Exclude<Expectation, { type: 'fetch' }>;

export interface Sighting {
  readonly sequence: number;
  /** The first frame whose document had it, and the first moment after that frame was drawn. */
  readonly foundAt: number;
  readonly drawnAt: number;
  /** What was shown on the way, each value once for as long as it stayed, up to 20 of them. */
  readonly shown: readonly string[];
  readonly state: string | null;
}

interface Armed {
  readonly sequence: number;
  readonly expect: PageExpectation;
}

/** Runs in the page, before anything of the application's. It is sent as text: it closes over nothing. */
function probe(stateSelector: string | null): void {
  const scope = globalThis as unknown as {
    probeArm: (armed: Armed) => void;
    probeRead: (expect: PageExpectation) => string;
    probeDocument: () => Promise<Armed | null>;
    probeSeen: (sighting: Sighting) => Promise<void>;
  };
  const now = (): number => performance.timeOrigin + performance.now();
  let armed: Armed | null = null;
  let shown: string[] = [];
  let clickedAt = 0;

  const read = (expect: PageExpectation): string => {
    if (expect.type === 'overlay') {
      const portal = document.querySelector('nextjs-portal')?.shadowRoot;
      return portal?.querySelector('[data-nextjs-dialog]') ? 'open' : 'closed';
    }
    const element = document.querySelector(expect.selector);
    if (element === null) return '(nothing)';
    return expect.type === 'text'
      ? (element.textContent ?? '')
      : getComputedStyle(element).getPropertyValue(expect.property);
  };
  const wanted = (expect: PageExpectation): string => {
    if (expect.type === 'overlay') return 'open';
    return expect.type === 'text' ? expect.text : expect.value;
  };

  const frame = (): void => {
    const waiting = armed;
    if (waiting === null) return;
    const { expect, sequence } = waiting;
    const value = read(expect);
    if (shown.at(-1) !== value && shown.length < 20) shown.push(value);
    if (value !== wanted(expect)) {
      if (expect.type === 'text' && expect.click !== undefined && now() - clickedAt > 100) {
        clickedAt = now();
        document.querySelector<HTMLElement>(expect.click)?.click();
      }
      requestAnimationFrame(frame);
      return;
    }
    armed = null;
    const foundAt = now();
    // The next frame's callbacks run before it is drawn, and a message posted there after.
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const state = stateSelector === null ? null : document.querySelector(stateSelector);
        void scope.probeSeen({
          sequence,
          foundAt,
          drawnAt: now(),
          shown,
          state: state?.textContent ?? null,
        });
      };
      channel.port2.postMessage(null);
    });
  };

  scope.probeRead = read;
  scope.probeArm = (next) => {
    const idle = armed === null;
    armed = next;
    shown = [];
    if (idle) requestAnimationFrame(frame);
  };
  // A document that replaced another goes on waiting for what the other was.
  void scope.probeDocument().then((pending) => {
    if (pending !== null) scope.probeArm(pending);
  });
}

export function now(): number {
  return performance.timeOrigin + performance.now();
}

export interface RunningBrowser {
  readonly browser: Browser;
  readonly pid: number | undefined;
  close(): Promise<void>;
}

/** Headless Chromium, by itself so that what it holds can be told from what the servers do. */
export async function openBrowser(): Promise<RunningBrowser> {
  const executablePath = process.env['CHROMIUM_PATH'];
  const server = await chromium.launchServer({
    ...(executablePath !== undefined && { executablePath }),
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  const browser = await chromium.connect(server.wsEndpoint());
  return {
    browser,
    pid: server.process().pid,
    close: async () => {
      await browser.close();
      await server.close();
    },
  };
}

export interface Traffic {
  /** Of HTTP responses as they came over the wire, and of WebSocket messages as they were sent. */
  httpBytes: number;
  requests: number;
  socketBytes: number;
  socketMessages: number;
}

export class AgentPage {
  readonly page: Page;
  readonly traffic: Traffic = { httpBytes: 0, requests: 0, socketBytes: 0, socketMessages: 0 };
  /** Documents loaded: more of them after an edit than before is a full reload. */
  documents = 0;
  /** Of another agent's revisions, where they were seen: there must never be one. */
  readonly leaks: string[] = [];

  readonly #context: BrowserContext;
  readonly #agent: number;
  #sequence = 0;
  #armed: Armed | null = null;
  #settle: ((sighting: Sighting) => void) | null = null;

  private constructor(context: BrowserContext, page: Page, agent: number) {
    this.#context = context;
    this.page = page;
    this.#agent = agent;
  }

  static async open(
    browser: Browser,
    agent: number,
    stateSelector: string | null,
    inspectBodies: boolean,
  ): Promise<AgentPage> {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const self = new AgentPage(context, page, agent);
    await page.exposeFunction('probeDocument', () => {
      self.documents += 1;
      return self.#armed;
    });
    await page.exposeFunction('probeSeen', (sighting: Sighting) => {
      if (sighting.sequence !== self.#sequence) return;
      self.#armed = null;
      self.#settle?.(sighting);
    });
    await page.addInitScript(`(${probe.toString()})(${JSON.stringify(stateSelector)})`);
    await self.#watchTraffic(inspectBodies);
    return self;
  }

  async #watchTraffic(inspectBodies: boolean): Promise<void> {
    const { traffic } = this;
    const session = await this.#context.newCDPSession(this.page);
    session.on('Network.requestWillBeSent', () => (traffic.requests += 1));
    session.on('Network.loadingFinished', ({ encodedDataLength }) => {
      traffic.httpBytes += encodedDataLength;
    });
    session.on('Network.webSocketFrameReceived', ({ response }) => {
      const text =
        response.opcode === 2
          ? Buffer.from(response.payloadData, 'base64').toString('latin1')
          : response.payloadData;
      traffic.socketBytes += text.length;
      traffic.socketMessages += 1;
      this.#lookForLeaks(text, 'a WebSocket message');
    });
    await session.send('Network.enable');
    if (!inspectBodies) return;
    this.page.on('response', (response) => {
      response.text().then(
        (text) => {
          this.#lookForLeaks(text, response.url());
        },
        () => undefined, // A redirect, or a document that was replaced: it has no body to read.
      );
    });
  }

  #lookForLeaks(text: string, where: string): void {
    for (const agent of foreignAgents(text, this.#agent)) this.leaks.push(`agent ${agent} in ${where}`);
  }

  async goto(url: string, timeoutMs: number): Promise<void> {
    await this.page.goto(url, { timeout: timeoutMs, waitUntil: 'load' });
  }

  /** Waits for React to have the page: a click before then changes nothing. */
  async click(selector: string, showsIn: string, timeoutMs: number): Promise<void> {
    const deadline = now() + timeoutMs;
    const value = this.page.locator(showsIn);
    const before = await value.textContent({ timeout: timeoutMs });
    while ((await value.textContent({ timeout: timeoutMs })) === before) {
      if (now() > deadline) throw new Error(`${selector} did not respond to a click`);
      await this.page.locator(selector).click({ timeout: timeoutMs });
      await sleep(50);
    }
  }

  /** A page that is reloading has nothing to be read: it is asked again once there is another. */
  async read(expect: PageExpectation, timeoutMs = 10_000): Promise<string> {
    const deadline = now() + timeoutMs;
    for (;;) {
      try {
        return await this.page.evaluate(
          (asked) =>
            (globalThis as unknown as { probeRead: (e: unknown) => string }).probeRead(asked),
          expect,
        );
      } catch (error) {
        if (now() > deadline) throw error;
        await sleep(50);
      }
    }
  }

  /** Has the page look for something from its next frame on. What is returned ends when it is seen. */
  async expect(expect: PageExpectation): Promise<(timeoutMs: number) => Promise<Sighting | null>> {
    this.#sequence += 1;
    const armed: Armed = { sequence: this.#sequence, expect };
    const seen = new Promise<Sighting>((resolve) => (this.#settle = resolve));
    this.#armed = armed;
    await this.page
      .evaluate((next) => {
        (globalThis as unknown as { probeArm: (a: unknown) => void }).probeArm(next);
      }, armed)
      .catch(() => undefined); // Reloading: the next document asks what it is to look for.
    return async (timeoutMs) => {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(resolve, timeoutMs, null);
      });
      const sighting = await Promise.race([seen, late]);
      clearTimeout(timer);
      this.#armed = null;
      return sighting;
    };
  }

  /** Between the page's clock and this process's, by the quickest of several questions. */
  async clockOffsetMs(): Promise<number> {
    let best = { trip: Infinity, offset: 0 };
    for (let at = 0; at < 20; at += 1) {
      const asked = now();
      const there = await this.page.evaluate(() => performance.timeOrigin + performance.now());
      const trip = now() - asked;
      if (trip < best.trip) best = { trip, offset: there - (asked + trip / 2) };
    }
    return +best.offset.toFixed(2);
  }

  /** What the page holds of other agents, once: its text and the source it was sent as. */
  async inspect(): Promise<void> {
    this.#lookForLeaks(await this.page.content(), 'the document');
  }

  async close(): Promise<void> {
    await this.#context.close();
  }
}
