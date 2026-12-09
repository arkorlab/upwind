import type { ReactNode } from 'react';

import { cx } from './cx.ts';
import { Icon } from './icon.tsx';

/**
 * `::diagram{name="…" alt="…"}` — the few pictures the documentation needs, drawn in the page's own
 * type and surfaces rather than as images: they follow the scheme, scale with the text, and wrap on
 * a phone. Each is a figure whose `alt` is said once, as its accessible name; the boxes inside are
 * hidden from assistive technology, which would otherwise read them as a jumble of labels.
 *
 * The lines between boxes are connectors — what the diagram says — not the decorative borders
 * Arkor keeps to 1px and to the edges of surfaces.
 */

function Node({
  children,
  note,
  strong = false,
}: {
  readonly children: ReactNode;
  readonly note?: string;
  readonly strong?: boolean;
}): ReactNode {
  return (
    <span
      className={cx(
        'inline-flex min-w-0 flex-col rounded-ui border-ui px-ui-related py-2 text-center',
        strong ? 'border-fg bg-inverse-bg text-inverse-fg' : 'border-border bg-bg',
      )}
    >
      <span className="font-mono text-ui-caption font-medium">{children}</span>
      {note === undefined ? null : (
        <span className={cx('text-[0.6875rem]/4', strong ? 'opacity-80' : 'text-muted')}>
          {note}
        </span>
      )}
    </span>
  );
}

function Panel({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="rounded-ui border-ui border-line bg-surface p-ui-stack">
      <p className="mb-ui-related text-ui-caption font-medium text-muted">{title}</p>
      <div className="flex flex-wrap items-center gap-ui-inline">{children}</div>
    </div>
  );
}

function Right(): ReactNode {
  return <Icon name="arrow-right" className="size-4 text-muted" />;
}

function Down({ label }: { readonly label?: string }): ReactNode {
  return (
    <div className="flex items-center justify-center gap-ui-inline py-ui-inline text-ui-caption text-muted">
      <Icon name="arrow-right" className="size-4 rotate-90" />
      {label === undefined ? null : <span>{label}</span>}
    </div>
  );
}

function Branch({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-ui-inline">
      <span className="inline-flex items-center gap-1 text-ui-caption text-muted">
        <Icon name="arrow-right" className="size-3.5" />
        {label}
      </span>
      <Right />
      {children}
    </div>
  );
}

function Architecture(): ReactNode {
  return (
    <>
      <Panel title="upwind build · on your machine or in CI">
        <Node>Your Next.js app</Node>
        <Right />
        <Node>next build</Node>
        <Right />
        <Node note="Adapter API" strong>
          @stayingupwind/adapter
        </Node>
      </Panel>
      <Down />
      <Panel title=".arkor/ · one directory, the deployment bundle">
        <Node>bundle.json</Node>
        <Node note="named by content hash">blobs</Node>
        <Node note="your code">app Function</Node>
        <Node note="when there is a proxy.ts">middleware Function</Node>
      </Panel>
      <Down label="uploaded by upwind deploy, or taken by a host" />
      <div className="rounded-ui border-ui border-line bg-surface p-ui-stack">
        <p className="mb-ui-related text-ui-caption font-medium text-muted">
          A host, at request time
        </p>
        <div className="flex flex-wrap items-start gap-ui-stack">
          <Node strong>edge</Node>
          <div className="flex min-w-0 flex-col gap-ui-inline">
            <Branch label="static files · prerendered shells">
              <Node>storage</Node>
            </Branch>
            <Branch label="proxy.ts">
              <Node>middleware Function</Node>
            </Branch>
            <Branch label="rendering · PPR resume">
              <Node>app Function</Node>
            </Branch>
          </div>
        </div>
      </div>
    </>
  );
}

function Request(): ReactNode {
  return (
    <>
      <Panel title="A request arrives">
        <Node>Browser</Node>
        <Right />
        <Node strong note="reads bundle.json's routes">
          edge
        </Node>
      </Panel>
      <Down />
      <div className="grid gap-ui-stack sm:grid-cols-3">
        <Panel title="1 · Middleware, if any">
          <Node note="redirect · rewrite · answer">middleware Function</Node>
        </Panel>
        <Panel title="2 · A file or a prerender">
          <Node note="static file, shell, ISR entry">storage</Node>
        </Panel>
        <Panel title="3 · Anything dynamic">
          <Node note="x-arkor-* headers">app Function</Node>
        </Panel>
      </div>
      <Down label="the app Function reads and writes" />
      <Panel title="Bindings, through @stayingupwind/sdk">
        <Node note="D1">db</Node>
        <Node note="Workers KV">kv</Node>
        <Node note="R2">blob</Node>
        <Node note="Workers AI">ai</Node>
        <Node>Durable Objects</Node>
      </Panel>
    </>
  );
}

function Development(): ReactNode {
  return (
    <>
      <Panel title="upwind dev · one port">
        <Node>Browser</Node>
        <Right />
        <Node strong note="localhost:3000">
          front door
        </Node>
      </Panel>
      <Down />
      <div className="grid gap-ui-stack sm:grid-cols-2">
        <Panel title="/__upwind/*">
          <Node note="status and health">answered by the front door</Node>
        </Panel>
        <Panel title="everything else">
          <Node note="Turbopack, HMR, error overlay">your Next.js dev server</Node>
        </Panel>
      </div>
      <Down label="your code reads storage through @stayingupwind/sdk" />
      <Panel title=".upwind/ · local state, kept between runs">
        <Node note="D1">db</Node>
        <Node note="KV">kv</Node>
        <Node note="R2">blob</Node>
        <Node>Durable Objects</Node>
      </Panel>
    </>
  );
}

const DIAGRAMS: Record<string, () => ReactNode> = {
  architecture: Architecture,
  request: Request,
  development: Development,
};

export const DIAGRAM_NAMES: readonly string[] = Object.keys(DIAGRAMS);

export function Diagram({ name, alt }: { readonly name: string; readonly alt: string }): ReactNode {
  const Drawing = DIAGRAMS[name];
  if (Drawing === undefined) {
    return null;
  }
  return (
    <figure role="img" aria-label={alt} className="my-8 min-w-0">
      <div aria-hidden="true">
        <Drawing />
      </div>
      <figcaption className="mt-ui-related text-reading-caption text-muted">{alt}</figcaption>
    </figure>
  );
}
