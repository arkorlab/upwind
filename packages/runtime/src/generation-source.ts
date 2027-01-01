import type { Want } from './answers.ts';

export interface GenerationSource extends Want {
  readonly route: string;
  /** The entry's pathname: as the seed keyed it, or the member asked for when the build made none. */
  readonly pathname: string;
  /** A page's data route, which the build's generation of the data is read under. */
  readonly dataPathname?: string | undefined;
  /** A version3 Pages loading shell answers a cold HTML visit before its member is generated. */
  readonly pagesFallback?: boolean | undefined;
  /**
   * Without a record: the build's own output answers (`build`), or the entry is rendered now and
   * kept (`render`) — a member of a route the build left to the first request for it — or the
   * build's output answers and the entry is rendered behind it, for the requests after (`behind`):
   * a prefetch of such a member, which a deployment of Next.js answers from the class's own output
   * while it renders the member's, and which is not kept waiting on a render it may never use.
   */
  readonly onMiss: 'build' | 'render' | 'behind';
  /**
   * Told when the entry's record did not come in time and the entry would have been rendered at a
   * miss (`onMiss: 'render'`): the answer is left to the caller, whose render for the request it
   * then is, and a render at a miss says so (`answeredAtMiss`).
   */
  readonly onRenderLeft?: (() => void) | undefined;
  /**
   * Told where the entry's generation, kept past its expiry as its regeneration failed
   * (`keptAnswer`), leads to no output of its own — a build's, whose payload and data the bundle
   * holds — and the caller answers from the build instead: that answer is the kept
   * generation's, and goes out marked so (`keptFromBuild`).
   */
  readonly onKeptFromBuild?: (() => void) | undefined;
}

/** What a request wants of the entry `source` names. */
export function wantOf(source: GenerationSource): Want {
  return {
    representation: source.representation,
    url: source.url,
    prefetch: source.prefetch,
    withheld: source.withheld,
  };
}
