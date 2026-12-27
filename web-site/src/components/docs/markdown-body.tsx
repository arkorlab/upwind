import type { Root } from 'hast';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';

import type { Locale } from '@/i18n/locales.ts';
import type { DocsChrome } from '@/lib/docs/chrome.ts';
import { localizeDocsLink } from '@/lib/docs/paths.ts';

import { Actions, Badge, ButtonLink, Card, Cards, Details, Steps } from './blocks.tsx';
import { Callout } from './callout.tsx';
import { CodeBlock } from './code-block.tsx';
import { Diagram } from './diagram.tsx';
import { HeadingAnchor } from './heading-anchor.tsx';
import { PromptCard } from './prompt-card.tsx';
import { DocsTabPanel, DocsTabs } from './tabs.tsx';

/**
 * A compiled page, rendered: the tree `scripts/docs/compile.mjs` wrote, with every element mapped
 * onto a component. Plain Markdown gets the reading styles; each directive's custom element (`docs-callout`, `docs-prompt`, …)
 * gets the component that draws it.
 *
 * Nothing here parses or highlights: that happened when the page was built.
 */

type Props<T extends keyof React.JSX.IntrinsicElements> = ComponentProps<T>;

// `wrap-anywhere`: a heading can be one name with no place to break, `missingProductionSecret(options)`
// say, and set large on a phone it was wider than the screen and took the whole page with it.
const HEADING_CLASSES = {
  h2: 'mt-18 mb-5 scroll-mt-24 text-subheading font-semibold tracking-[-0.045em] wrap-anywhere first:mt-0',
  h3: 'mt-8 mb-3 scroll-mt-24 text-ui-section font-semibold tracking-[-0.02em] wrap-anywhere',
  h4: 'mt-6 mb-2 scroll-mt-24 text-ui-title font-semibold wrap-anywhere',
} as const;

function isExternal(href: string): boolean {
  return /^[a-z][a-z\d+.-]*:/iu.test(href);
}

/** Inline code longer than this, in characters, may wrap inside a table cell. */
const LONG_CODE = 32;

/**
 * Whether inline code is the address of a page: a scheme, a host and a path. One may wrap inside a
 * table cell at any length, because its length is its host's as much as its own: under a host as
 * short as `upwind.surf` the shortest addresses in a column fall within `LONG_CODE`, and kept on one
 * line they leave the column beside them a few characters wide on a narrow screen. A host on its
 * own, such as `http://localhost:3000`, is still a name.
 */
function isPageAddress(code: string): boolean {
  return /^https?:\/\/[^\s/]+\/\S/u.test(code);
}

export function MarkdownBody({
  tree,
  locale,
  chrome,
}: {
  readonly tree: Root;
  readonly locale: Locale;
  readonly chrome: DocsChrome;
}): ReactNode {
  const copyLabels = { copy: chrome.copyCode, copied: chrome.copied, failed: chrome.copyFailed };

  function heading(tag: 'h2' | 'h3' | 'h4') {
    return function Heading({ id, children }: Props<'h2'>): ReactNode {
      const Tag = tag;
      if (id === undefined) {
        return <Tag className={HEADING_CLASSES[tag]}>{children}</Tag>;
      }
      // A colon keeps the label's id out of the slug namespace: a heading slug is letters, digits
      // and hyphens, so `x:label` can never be the id of another heading.
      const labelId = `${id}:label`;
      return (
        <Tag id={id} aria-labelledby={labelId} className={`group/heading ${HEADING_CLASSES[tag]}`}>
          <span id={labelId}>{children}</span>
          <HeadingAnchor id={id} label={`${chrome.copy}: #${id}`} copiedLabel={chrome.copied} />
        </Tag>
      );
    };
  }

  const components = {
    h2: heading('h2'),
    h3: heading('h3'),
    h4: heading('h4'),
    p: ({ children }: Props<'p'>) => <p className="my-4 text-reading">{children}</p>,
    ul: ({ children }: Props<'ul'>) => (
      <ul className="my-4 list-disc space-y-1.5 pl-6 text-reading marker:text-muted">{children}</ul>
    ),
    ol: ({ children, start }: Props<'ol'>) => (
      <ol
        start={start}
        className="my-4 list-decimal space-y-1.5 pl-6 text-reading marker:text-muted"
      >
        {children}
      </ol>
    ),
    li: ({ children, className }: Props<'li'>) => (
      <li
        className={
          className === 'task-list-item'
            ? 'list-none [&>input]:mr-2 [&>input]:-ml-6'
            : '[&>ol]:my-1.5 [&>p]:my-1 [&>ul]:my-1.5'
        }
      >
        {children}
      </li>
    ),
    blockquote: ({ children }: Props<'blockquote'>) => (
      <blockquote className="my-4 border-l-2 border-border pl-4 text-muted">{children}</blockquote>
    ),
    strong: ({ children }: Props<'strong'>) => (
      <strong className="font-semibold">{children}</strong>
    ),
    hr: () => <hr className="my-10 border-line" />,
    a: ({ href = '', children }: Props<'a'>) => {
      const classes =
        'font-medium wrap-anywhere underline decoration-border underline-offset-4 transition-colors hover:decoration-fg';
      if (href.startsWith('#')) {
        return (
          <a href={href} className={classes}>
            {children}
          </a>
        );
      }
      if (isExternal(href) || /\.(?:md|txt|json)(?:[?#]|$)/u.test(href)) {
        return (
          <a href={href} className={classes}>
            {children}
          </a>
        );
      }
      return (
        <Link href={localizeDocsLink(href, locale)} className={classes}>
          {children}
        </Link>
      );
    },
    code: ({ children }: Props<'code'>) => (
      <code
        // A table keeps a name — a flag, a header — on one line; a quoted message wraps like text,
        // and so does the address of a page.
        data-long={
          typeof children === 'string' && (children.length > LONG_CODE || isPageAddress(children))
            ? ''
            : undefined
        }
        className="bg-surface px-1 py-px font-mono text-code-inline tracking-normal [overflow-wrap:anywhere]"
      >
        {children}
      </code>
    ),
    table: ({ children }: Props<'table'>) => (
      <div
        tabIndex={0}
        role="region"
        aria-label={chrome.table}
        className="my-6 min-w-0 overflow-x-auto border-y-ui border-frame"
      >
        <table className="w-full border-collapse text-left text-ui-body">{children}</table>
      </div>
    ),
    thead: ({ children }: Props<'thead'>) => (
      <thead className="border-b-ui border-frame">{children}</thead>
    ),
    tbody: ({ children }: Props<'tbody'>) => (
      <tbody className="divide-y-ui divide-line">{children}</tbody>
    ),
    th: ({ children, style }: Props<'th'>) => (
      <th
        style={style}
        className="py-3 pr-6 align-bottom font-semibold whitespace-nowrap last:pr-0"
      >
        {children}
      </th>
    ),
    td: ({ children, style }: Props<'td'>) => (
      <td
        style={style}
        className="py-ui-related pr-6 align-top last:pr-0 [&_code:not([data-long])]:whitespace-nowrap"
      >
        {children}
      </td>
    ),
    img: ({ src, alt }: Props<'img'>) => (
      // eslint-disable-next-line @next/next/no-img-element -- a page's images are its own files
      <img
        src={typeof src === 'string' ? src : undefined}
        alt={alt ?? ''}
        className="my-6 rounded-ui border-ui border-line"
      />
    ),
    'docs-code': (props: Record<string, unknown>) => (
      <CodeBlock
        html={String(props['html'] ?? '')}
        code={String(props['code'] ?? '')}
        lang={String(props['lang'] ?? 'text')}
        title={String(props['title'] ?? '')}
        terminal={props['terminal'] === true || props['terminal'] === 'true'}
        nocopy={props['nocopy'] === true || props['nocopy'] === 'true'}
        labels={copyLabels}
      />
    ),
    'docs-callout': ({
      tone,
      title,
      children,
    }: Record<string, unknown> & { children?: ReactNode }) => (
      <Callout
        tone={String(tone ?? 'note')}
        labels={chrome.callout}
        title={
          title === undefined || title === '' ? undefined : <InlineText text={String(title)} />
        }
      >
        {children}
      </Callout>
    ),
    'docs-prompt': ({ title, description, prompt, markdown }: Record<string, unknown>) => (
      <PromptCard
        title={String(title ?? '')}
        description={
          description === undefined || description === '' ? undefined : (
            <InlineText text={String(description)} />
          )
        }
        prompt={String(prompt ?? '')}
        shortPrompt={chrome.promptByReference(String(markdown ?? ''), String(title ?? ''))}
        labels={{
          eyebrow: chrome.promptEyebrow,
          defaultDescription: chrome.promptDefaultDescription,
          copyPrompt: chrome.copyPrompt,
          copied: chrome.promptCopied,
          failed: chrome.promptCopyFailed,
          showPrompt: chrome.showPrompt,
          openIn: chrome.openInAgent,
          openInNote: chrome.openInAgentNote,
        }}
      />
    ),
    'docs-steps': ({ children }: { children?: ReactNode }) => <Steps>{children}</Steps>,
    'docs-tabs': ({
      labels,
      sync,
      children,
    }: Record<string, unknown> & { children?: ReactNode }) => (
      <DocsTabs labels={String(labels ?? '[]')} sync={String(sync ?? '')}>
        {children}
      </DocsTabs>
    ),
    'docs-tab': ({ label, children }: Record<string, unknown> & { children?: ReactNode }) => (
      <DocsTabPanel label={String(label ?? '')}>{children}</DocsTabPanel>
    ),
    'docs-details': ({ summary, children }: Record<string, unknown> & { children?: ReactNode }) => (
      <Details summary={<InlineText text={String(summary ?? chrome.details)} />}>
        {children}
      </Details>
    ),
    'docs-cards': ({ children }: { children?: ReactNode }) => <Cards>{children}</Cards>,
    'docs-card': ({
      title,
      href,
      badge,
      children,
    }: Record<string, unknown> & { children?: ReactNode }) => (
      <Card
        title={String(title ?? '')}
        href={localizeDocsLink(String(href ?? ''), locale)}
        badge={String(badge ?? '')}
      >
        {children}
      </Card>
    ),
    'docs-diagram': ({ name, alt }: Record<string, unknown>) => (
      <Diagram locale={locale} name={String(name ?? '')} alt={String(alt ?? '')} />
    ),
    'docs-actions': ({ children }: { children?: ReactNode }) => <Actions>{children}</Actions>,
    'docs-button': ({
      href,
      variant,
      children,
    }: Record<string, unknown> & { children?: ReactNode }) => (
      <ButtonLink
        href={localizeDocsLink(String(href ?? ''), locale)}
        variant={String(variant ?? '')}
      >
        {children}
      </ButtonLink>
    ),
    'docs-badge': ({ tone, children }: Record<string, unknown> & { children?: ReactNode }) => (
      <Badge tone={String(tone ?? 'neutral')}>{children}</Badge>
    ),
  };

  return toJsxRuntime(tree, {
    Fragment,
    jsx,
    jsxs,
    // The custom elements are ours, not the HTML spec's: their properties are passed as written.
    passKeys: true,
    passNode: false,
    components: components as never,
  });
}

/**
 * A line of plain text with `code` spans in it — a page's description, written in its frontmatter,
 * where Markdown is not parsed but a command name still reads better in the mono face.
 */
export function InlineText({ text }: { readonly text: string }): ReactNode {
  return text.split(/`([^`]+)`/u).map((part, index) =>
    index % 2 === 1 ? (
      // eslint-disable-next-line react/no-array-index-key -- the parts of one fixed string
      <code
        key={index}
        className="bg-surface px-1 py-px font-mono text-code-inline tracking-normal"
      >
        {part}
      </code>
    ) : (
      // eslint-disable-next-line react/no-array-index-key -- the parts of one fixed string
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}

/** The same line with its backticks dropped: for a `<meta>` description, which is not rendered. */
export function plainDescription(text: string): string {
  return text.replaceAll('`', '');
}
