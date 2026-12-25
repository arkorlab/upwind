/**
 * One documentation page, from Markdown to what the site renders it from.
 *
 * The page is written in Markdown with a few directives (`:::note`, `:::prompt`, `::pm`, …) and
 * compiled here, at build time, into four things a server component and a route handler can use
 * without parsing anything at request time:
 *
 * - `tree`: the page as a HAST tree. Directives become custom elements (`docs-callout`,
 *   `docs-prompt`, …) that `components/docs/markdown-body.tsx` maps onto React components.
 *   Code is highlighted here, by Shiki, so no highlighter ships in a Function.
 * - `toc`: the page's `##` and `###` headings, with the ids the tree gives them.
 * - `sections`: the text under each heading, for the search index.
 * - `markdown`: the page as plain Markdown, with every directive written out in a form any reader
 *   understands, for `/docs/<page>.md`, `llms-full.txt` and the "Copy page" button.
 *
 * Nothing here knows about Next.js: `loader.cjs` hands it the source and the options.
 */

import GithubSlugger from 'github-slugger';
import { toString } from 'mdast-util-to-string';
import remarkDirective from 'remark-directive';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { createHighlighter } from 'shiki';
import { unified } from 'unified';
import { visit, SKIP } from 'unist-util-visit';
import YAML from 'yaml';

const THEMES = { light: 'github-light', dark: 'github-dark' };

/** Fence languages, by the name a page writes, to the grammar Shiki has. */
const LANGUAGE_ALIASES = {
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'shellsession',
  terminal: 'shellsession',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  yml: 'yaml',
  rs: 'rust',
  golang: 'go',
  dockerfile: 'docker',
  txt: 'text',
  plaintext: 'text',
  gitignore: 'text',
  env: 'dotenv',
};

const LANGUAGES = [
  'bash',
  'shellsession',
  'javascript',
  'typescript',
  'tsx',
  'jsx',
  'json',
  'jsonc',
  'yaml',
  'toml',
  'rust',
  'go',
  'diff',
  'docker',
  'http',
  'ini',
  'dotenv',
  'html',
  'css',
  'sql',
];

/** Languages whose block is shown as a terminal: the copy button takes the commands alone. */
const TERMINAL_LANGUAGES = new Set(['bash', 'shellsession']);

let highlighterPromise;

function highlighter() {
  highlighterPromise ??= createHighlighter({
    themes: [THEMES.light, THEMES.dark],
    langs: LANGUAGES,
  });
  return highlighterPromise;
}

const CALLOUT_TONES = {
  note: 'note',
  tip: 'tip',
  caution: 'caution',
  warning: 'caution',
  danger: 'danger',
};

const PACKAGE_MANAGERS = ['pnpm', 'npm', 'yarn', 'bun'];

class DocsSyntaxError extends Error {}

/** `file.md:12:3`, for a message that names the place to fix. */
function where(file, node) {
  const start = node?.position?.start;
  return start === undefined ? file : `${file}:${start.line}:${start.column}`;
}

function fail(file, node, message) {
  throw new DocsSyntaxError(`${where(file, node)}: ${message}`);
}

/**
 * The fence's meta, `title="next.config.ts" {2,4-6} nocopy`, as the code block reads it.
 */
function parseMeta(meta) {
  const result = { title: undefined, highlight: new Set(), nocopy: false };
  if (meta === null || meta === undefined || meta.trim() === '') {
    return result;
  }
  const titleMatch = /title=(?:"([^"]*)"|'([^']*)')/u.exec(meta);
  if (titleMatch !== null) {
    result.title = titleMatch[1] ?? titleMatch[2];
  }
  const rangeMatch = /\{([\d,\s-]+)\}/u.exec(meta);
  if (rangeMatch !== null) {
    for (const part of rangeMatch[1].split(',')) {
      const [from, to] = part.trim().split('-').map(Number);
      if (Number.isInteger(from)) {
        for (let line = from; line <= (Number.isInteger(to) ? to : from); line += 1) {
          result.highlight.add(line);
        }
      }
    }
  }
  result.nocopy = /(?:^|\s)nocopy(?:\s|$)/u.test(meta);
  return result;
}

/**
 * What the copy button of a block puts on the clipboard: a session's commands, without `$ `. A
 * command continued with a trailing `\` keeps its continuation lines; the output is left out.
 */
function copyableCode(code, lang) {
  if (lang !== 'shellsession') {
    return code;
  }
  const commands = [];
  let continued = false;
  for (const line of code.split('\n')) {
    if (line.startsWith('$ ')) {
      commands.push(line.slice(2));
    } else if (continued) {
      commands.push(line);
    } else {
      continue;
    }
    continued = line.endsWith('\\');
  }
  return commands.length === 0 ? code : commands.join('\n');
}

/**
 * Shiki's HTML for a block, reduced to the lines inside `<code>`: the block's own frame is the
 * component's, and each token keeps one `color: light-dark(…)` rather than three declarations.
 */
async function highlight(code, requested, highlightLines) {
  const shiki = await highlighter();
  const alias = LANGUAGE_ALIASES[requested] ?? requested;
  const lang = alias !== undefined && shiki.getLoadedLanguages().includes(alias) ? alias : 'text';
  const html = shiki.codeToHtml(code, {
    lang,
    themes: THEMES,
    defaultColor: 'light-dark()',
    transformers: [
      {
        line(node, line) {
          if (highlightLines.has(line)) {
            this.addClassToHast(node, 'highlighted');
          }
        },
      },
    ],
  });
  const inner = /<code>([\s\S]*)<\/code>/u.exec(html)?.[1] ?? '';
  return {
    lang,
    html: inner.replaceAll(/;--shiki-light:#[\da-f]+;--shiki-dark:#[\da-f]+/giu, ''),
  };
}

function codeElement(properties) {
  return { type: 'element', tagName: 'docs-code', properties, children: [] };
}

async function codeProperties({
  code,
  lang,
  title,
  labels,
  highlightLines = new Set(),
  nocopy = false,
}) {
  const highlighted = await highlight(code, lang ?? 'text', highlightLines);
  const terminal = TERMINAL_LANGUAGES.has(highlighted.lang);
  return {
    html: highlighted.html,
    code: copyableCode(code, highlighted.lang),
    lang: highlighted.lang,
    title: title ?? (terminal ? labels.terminal : ''),
    terminal,
    nocopy,
  };
}

/** The commands a `::pm` directive stands for, one per package manager. */
function packageManagerCommands(file, node) {
  const { attributes = {} } = node;
  const type = attributes.type ?? 'install';
  const dev = 'dev' in attributes;
  // `exact` writes the version as given, with no range: `npm` and `bun` would otherwise add a `^`.
  const exact = 'exact' in attributes;
  const pkg = attributes.pkg ?? '';
  const args = attributes.args === undefined ? '' : ` ${attributes.args}`;
  switch (type) {
    case 'install': {
      if (pkg === '') {
        fail(file, node, '::pm{type="install"} needs pkg="…"');
      }
      return {
        pnpm: `pnpm add${dev ? ' -D' : ''}${exact ? ' --save-exact' : ''} ${pkg}`,
        npm: `npm install${dev ? ' --save-dev' : ''}${exact ? ' --save-exact' : ''} ${pkg}`,
        yarn: `yarn add${dev ? ' --dev' : ''}${exact ? ' --exact' : ''} ${pkg}`,
        bun: `bun add${dev ? ' --dev' : ''}${exact ? ' --exact' : ''} ${pkg}`,
      };
    }
    case 'create': {
      if (pkg === '') {
        fail(file, node, '::pm{type="create"} needs pkg="…"');
      }
      // npm keeps the options it is given for itself: the initializer's go after `--`, as `npm init` documents.
      const flag = args.search(/ -/u);
      const npmArgs = flag === -1 ? args : `${args.slice(0, flag)} --${args.slice(flag)}`;
      return {
        pnpm: `pnpm create ${pkg}${args}`,
        npm: `npm create ${pkg}@latest${npmArgs}`,
        yarn: `yarn create ${pkg}${args}`,
        bun: `bun create ${pkg}${args}`,
      };
    }
    case 'run': {
      const script = attributes.script ?? fail(file, node, '::pm{type="run"} needs script="…"');
      return {
        pnpm: `pnpm ${script}${args}`,
        npm: `npm run ${script}${args === '' ? '' : ` --${args}`}`,
        yarn: `yarn ${script}${args}`,
        bun: `bun run ${script}${args}`,
      };
    }
    case 'exec': {
      const command = attributes.cmd ?? fail(file, node, '::pm{type="exec"} needs cmd="…"');
      return {
        pnpm: `pnpm ${command}`,
        npm: `npx ${command}`,
        yarn: `yarn ${command}`,
        bun: `bunx ${command}`,
      };
    }
    default: {
      return fail(file, node, `::pm type "${type}" is not one of install, create, run, exec`);
    }
  }
}

/** The `[label]` of a container directive, taken out of its children. */
function takeLabel(node) {
  const first = node.children?.[0];
  if (first?.data?.directiveLabel === true) {
    node.children.shift();
    return toString(first);
  }
  return undefined;
}

/** A label's source without the brackets around it, which its position takes in. */
function labelText(written) {
  return written.startsWith('[') && written.endsWith(']') ? written.slice(1, -1) : written;
}

/**
 * The same label as its author wrote it, backticks kept, for a component that sets `code` in it
 * (`InlineText`). Any other markup in a label is written as plain text.
 */
function takeLabelSource(source, node) {
  const first = node.children?.[0];
  const start = first?.position?.start?.offset;
  const end = first?.position?.end?.offset;
  if (first?.data?.directiveLabel !== true || start === undefined || end === undefined) {
    return takeLabel(node);
  }
  node.children.shift();
  const written = labelText(source.slice(start, end));
  // Only code survives as markup; anything else is read as its text.
  return /^[^*_[\]<>]*$/u.test(written) ? written : toString(first);
}

/** The source of a node's children, exactly as the author wrote it, dedented to its own column. */
function sourceOfChildren(source, node) {
  const children = node.children ?? [];
  if (children.length === 0) {
    return '';
  }
  const start = children[0].position.start.offset;
  const end = children.at(-1).position.end.offset;
  return dedent(source.slice(start, end));
}

function dedent(text) {
  const lines = text.split('\n');
  const indents = lines
    .slice(1)
    .filter((line) => line.trim() !== '')
    .map((line) => /^ */u.exec(line)[0].length);
  const indent = indents.length === 0 ? 0 : Math.min(...indents);
  return [lines[0], ...lines.slice(1).map((line) => line.slice(indent))].join('\n');
}

function quoteLines(text) {
  return text
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

const LABELS = {
  en: {
    note: 'Note',
    tip: 'Tip',
    caution: 'Caution',
    warning: 'Warning',
    danger: 'Danger',
    prompt: 'Prompt',
    forAgent: 'Prompt for your coding agent',
    tab: 'Tab',
    details: 'Details',
    diagram: 'Diagram',
    terminal: 'Terminal',
    read: (url) => `If you do not already have the full guide, read ${url} before you start.`,
  },
  ja: {
    note: '注記',
    tip: 'ヒント',
    caution: '注意',
    warning: '警告',
    danger: '危険',
    prompt: 'プロンプト',
    forAgent: 'コーディングエージェント向けプロンプト',
    tab: 'タブ',
    details: '詳細',
    diagram: '図',
    terminal: 'ターミナル',
    read: (url) => `ガイドの全文が手元にない場合は、作業を始める前に ${url} を読んでください。`,
  },
};

/**
 * A directive, written out as plain Markdown for a reader that has never heard of directives: the
 * `.md` copy of a page, `llms-full.txt`, an agent.
 */
function exportDirective(source, node, labels) {
  const first = node.children?.[0];
  const label =
    first?.data?.directiveLabel === true
      ? first.position === undefined
        ? toString(first)
        : labelText(source.slice(first.position.start.offset, first.position.end.offset))
      : undefined;
  const body = () => {
    const children = (node.children ?? []).filter((child) => child.data?.directiveLabel !== true);
    return children.length === 0
      ? ''
      : exportRange(
          source,
          children[0].position.start.offset,
          children.at(-1).position.end.offset,
          children,
          labels,
        );
  };
  switch (node.name) {
    case 'note':
    case 'tip':
    case 'caution':
    case 'warning':
    case 'danger': {
      const word = labels[node.name];
      const heading = label === undefined ? `**${word}:**` : `**${word}: ${label}**`;
      return quoteLines(`${heading}\n\n${dedent(body())}`);
    }
    case 'prompt': {
      const title = node.attributes?.title ?? labels.prompt;
      return `**${labels.forAgent} — ${title}**\n\n\`\`\`\`text\n${labels.promptText(node)}\n\`\`\`\``;
    }
    case 'steps':
    case 'cards': {
      return dedent(body());
    }
    case 'card': {
      const { title = '', href = '' } = node.attributes ?? {};
      const description = dedent(body()).replaceAll('\n', ' ').trim();
      return `- [${title}](${href})${description === '' ? '' : ` — ${description}`}`;
    }
    case 'tabs': {
      return (node.children ?? [])
        .filter((child) => child.type === 'containerDirective' && child.name === 'tab')
        .map((tab) => exportDirective(source, tab, labels))
        .join('\n\n');
    }
    case 'tab': {
      return `**${label ?? labels.tab}**\n\n${dedent(body())}`;
    }
    case 'details': {
      return `**${label ?? labels.details}**\n\n${dedent(body())}`;
    }
    case 'pm': {
      const commands = packageManagerCommands('', node);
      const [first, ...rest] = PACKAGE_MANAGERS;
      return [
        '```sh',
        commands[first],
        ...rest.map((manager) => `# ${manager}: ${commands[manager]}`),
        '```',
      ].join('\n');
    }
    case 'diagram': {
      const alt = node.attributes?.alt;
      return alt === undefined ? '' : `*${labels.diagram}: ${alt}*`;
    }
    case 'badge': {
      return `(${label ?? toString(node)})`;
    }
    case 'actions': {
      return (node.children ?? [])
        .filter((child) => child.type === 'leafDirective' && child.name === 'button')
        .map((button) => exportDirective(source, button, labels))
        .join(' · ');
    }
    case 'button': {
      return `[${toString(node)}](${node.attributes?.href ?? ''})`;
    }
    default: {
      return source.slice(node.position.start.offset, node.position.end.offset);
    }
  }
}

/** A stretch of the source with every directive in it written out (`exportDirective`). */
function exportRange(source, start, end, nodes, labels) {
  const directives = [];
  const collect = (node) => {
    if (DIRECTIVES.has(node.type) && KNOWN_DIRECTIVES.has(node.name)) {
      directives.push(node);
      return;
    }
    for (const child of node.children ?? []) {
      collect(child);
    }
  };
  for (const node of nodes) {
    collect(node);
  }
  let out = '';
  let cursor = start;
  for (const directive of directives) {
    out += source.slice(cursor, directive.position.start.offset);
    // A directive inside a list item starts at the item's column, and what replaces it has to stay
    // there: every line after the first is indented to the column the directive started at.
    const indent = ' '.repeat(directive.position.start.column - 1);
    out += exportDirective(source, directive, labels)
      .split('\n')
      .map((line, index) => (index === 0 || line === '' ? line : `${indent}${line}`))
      .join('\n');
    cursor = directive.position.end.offset;
  }
  out += source.slice(cursor, end);
  return out;
}

const DIRECTIVES = new Set(['containerDirective', 'leafDirective', 'textDirective']);
const KNOWN_DIRECTIVES = new Set([
  'note',
  'tip',
  'caution',
  'warning',
  'danger',
  'prompt',
  'steps',
  'tabs',
  'tab',
  'pm',
  'details',
  'cards',
  'card',
  'diagram',
  'badge',
  'actions',
  'button',
]);

/** Root-relative links to the docs, made absolute for a reader that is not on this site. */
function absolutizeLinks(markdown, siteUrl, locale, pageUrl) {
  // A stand-alone Markdown renderer derives IDs from the translated headings. Only the site
  // assigns the original English IDs, so point Japanese fragment links at that page.
  if (locale === 'ja') {
    markdown = markdown.replaceAll(/\]\((#[^)\s]+)\)/gu, (_, id) => `](${pageUrl}${id})`);
  }
  return markdown.replaceAll(/\]\((\/(?:docs|llms)[^)\s]*)\)/gu, (_, path) => {
    const prefix =
      locale === 'ja' && /^\/docs(?:[/?#]|$)/u.test(path) && !/\.md(?:[?#]|$)/u.test(path)
        ? '/ja'
        : '';
    return `](${siteUrl}${prefix}${path})`;
  });
}

/** Block containers, whose children read as separate words rather than one run of text. */
const BLOCK_CONTAINERS = new Set([
  'root',
  'blockquote',
  'list',
  'listItem',
  'table',
  'tableRow',
  'tableCell',
  'containerDirective',
  'leafDirective',
]);

function plainText(node) {
  if (node.type === 'code') {
    return node.value;
  }
  if (node.type === 'leafDirective' && node.name === 'pm') {
    return '';
  }
  if (BLOCK_CONTAINERS.has(node.type)) {
    return (node.children ?? []).map((child) => plainText(child)).join(' ');
  }
  return toString(node, { includeImageAlt: false });
}

// Translations share the English heading IDs. A link stays valid across a language switch
// and editing Japanese wording never changes an incoming URL.
function headingText(node) {
  return toString({
    ...node,
    children: node.children.filter(
      (child) => child.type !== 'textDirective' || child.name !== 'badge',
    ),
  }).trim();
}

/** Resolve the two source trees the same way in the bundler and the documentation check. */
export function docsFile(relative, siteUrl) {
  const locale = relative.startsWith('ja/') ? 'ja' : 'en';
  const original = relative.replace(/^ja\//u, '');
  const slug = original.replace(/\.md$/u, '').replace(/(?:^|\/)index$/u, '');
  const filename = locale === 'ja' ? original.replace(/\.md$/u, '.ja.md') : original;
  const pageUrl = `${siteUrl}${locale === 'ja' ? '/ja' : ''}/docs${slug === '' ? '' : `/${slug}`}`;
  return { locale, original, slug, pageUrl, markdownUrl: `${siteUrl}/docs/${filename}` };
}

/**
 * Compile one page.
 *
 * @param {string} source The Markdown, frontmatter included.
 * @param {{ file: string, siteUrl: string, pageUrl: string, markdownUrl: string, locale?: 'en' | 'ja', englishSource?: string }} options
 */
export async function compileDocsPage(
  source,
  { file, siteUrl, pageUrl, markdownUrl, locale = 'en', englishSource },
) {
  // Long agent links point to the Markdown prompt by title. It needs the same guide and
  // instructions as the copy button, even when the prompt is lifted out of the page.
  const labels = {
    ...LABELS[locale],
    promptText(node) {
      const text = sourceOfChildren(source, node).trim();
      return text.includes(markdownUrl) ? text : `${text}\n\n${LABELS[locale].read(markdownUrl)}`;
    },
  };
  const processor = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkGfm)
    .use(remarkDirective);
  const mdast = processor.parse(source);

  // Frontmatter.
  const yamlNode = mdast.children.find((node) => node.type === 'yaml');
  if (yamlNode === undefined) {
    fail(file, mdast, 'a page starts with frontmatter (--- title: … ---)');
  }
  const frontmatter = YAML.parse(yamlNode.value) ?? {};
  if (typeof frontmatter.title !== 'string' || frontmatter.title.trim() === '') {
    fail(file, yamlNode, 'frontmatter needs a title');
  }
  if (typeof frontmatter.description !== 'string' || frontmatter.description.trim() === '') {
    fail(file, yamlNode, 'frontmatter needs a description');
  }
  const bodyStart = yamlNode.position.end.offset;

  // The Markdown export, taken before the tree is changed below.
  const bodyNodes = mdast.children.filter((node) => node.type !== 'yaml');
  const exportedBody =
    bodyNodes.length === 0
      ? ''
      : exportRange(
          source,
          bodyNodes[0].position.start.offset,
          source.length,
          bodyNodes,
          labels,
        ).trim();
  const markdown = absolutizeLinks(
    [`# ${frontmatter.title}`, '', `> ${frontmatter.description}`, '', exportedBody, ''].join('\n'),
    siteUrl,
    locale,
    pageUrl,
  );

  // Headings: ids, the table of contents, and the search sections.
  const headings = (tree) =>
    tree.children.filter((node) => node.type === 'heading' && node.depth >= 2 && node.depth <= 4);
  const original = headings(locale === 'ja' ? processor.parse(englishSource) : mdast);
  const translated = headings(mdast);
  if (
    original.length !== translated.length ||
    translated.some((node, i) => node.depth !== original[i].depth)
  ) {
    fail(file, mdast, 'match the number, order and depth of the English headings');
  }
  let headingIndex = 0;
  const slugger = new GithubSlugger();
  const toc = [];
  // `code` is the section's code blocks, kept apart so that they come after its sentences: a search
  // result then quotes the explanation, and not a sample log or a long id, wherever both match.
  const sections = [{ id: '', heading: '', text: [], code: [] }];
  for (const node of bodyNodes) {
    if (node.type === 'heading' && node.depth >= 2 && node.depth <= 4) {
      // A `:badge[…]` on a heading is a label beside it, not part of its name: it stays out of the
      // id, the table of contents and the search index.
      const text = headingText(node);
      const id = slugger.slug(headingText(original[headingIndex++]));
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, id } };
      if (node.depth <= 3) {
        toc.push({ depth: node.depth, id, text });
      }
      sections.push({ id, heading: text, text: [], code: [] });
      continue;
    }
    if (node.type === 'heading' && node.depth === 1) {
      fail(file, node, "the title is the frontmatter's; start the body at ##");
    }
    sections.at(-1)[node.type === 'code' ? 'code' : 'text'].push(plainText(node));
  }

  // Code blocks and directives, which need async work (highlighting), are collected first.
  const pending = [];

  visit(mdast, (node, index, parent) => {
    if (node.type === 'code') {
      const meta = parseMeta(node.meta);
      pending.push(async () => {
        const properties = await codeProperties({
          code: node.value,
          labels,
          lang: node.lang ?? 'text',
          title: meta.title,
          highlightLines: meta.highlight,
          nocopy: meta.nocopy,
        });
        node.data = { hName: 'docs-code', hProperties: properties, hChildren: [] };
      });
      return SKIP;
    }

    if (!DIRECTIVES.has(node.type)) {
      return undefined;
    }

    if (!KNOWN_DIRECTIVES.has(node.name)) {
      if (node.type === 'textDirective') {
        // `Note:this` in running text is not a directive anybody meant: put it back as written.
        parent.children[index] = {
          type: 'text',
          value: source.slice(node.position.start.offset, node.position.end.offset),
        };
        return SKIP;
      }
      fail(file, node, `unknown directive "${node.name}"`);
    }

    const attributes = node.attributes ?? {};
    switch (node.name) {
      case 'note':
      case 'tip':
      case 'caution':
      case 'warning':
      case 'danger': {
        const title = takeLabelSource(source, node);
        node.data = {
          hName: 'docs-callout',
          hProperties: {
            tone: CALLOUT_TONES[node.name],
            title: title ?? (node.name === 'warning' ? labels.warning : ''),
          },
        };
        return undefined;
      }
      case 'prompt': {
        if (attributes.title === undefined) {
          fail(file, node, ':::prompt needs title="…"');
        }
        node.data = {
          hName: 'docs-prompt',
          hProperties: {
            title: attributes.title,
            prompt: labels.promptText(node),
            markdown: markdownUrl,
            description: attributes.description ?? '',
          },
          hChildren: [],
        };
        return SKIP;
      }
      case 'steps': {
        node.data = { hName: 'docs-steps' };
        return undefined;
      }
      case 'tabs': {
        const tabs = (node.children ?? []).filter(
          (child) => child.type === 'containerDirective' && child.name === 'tab',
        );
        if (tabs.length === 0 || tabs.length !== node.children.length) {
          fail(file, node, ':::tabs holds :::tab blocks and nothing else');
        }
        const labels = tabs.map((tab) => {
          const label = takeLabel(tab);
          if (label === undefined) {
            fail(file, tab, ':::tab needs a [label]');
          }
          tab.data = { hName: 'docs-tab', hProperties: { label } };
          return label;
        });
        node.data = {
          hName: 'docs-tabs',
          hProperties: { labels: JSON.stringify(labels), sync: attributes.sync ?? '' },
        };
        return undefined;
      }
      case 'tab': {
        if (parent?.type !== 'containerDirective' || parent.name !== 'tabs') {
          fail(file, node, ':::tab belongs inside ::::tabs');
        }
        return undefined;
      }
      case 'pm': {
        const commands = packageManagerCommands(file, node);
        const panels = PACKAGE_MANAGERS.map((manager) => ({ manager, command: commands[manager] }));
        node.data = {
          hName: 'docs-tabs',
          hProperties: { labels: JSON.stringify(PACKAGE_MANAGERS), sync: 'package-manager' },
          hChildren: [],
        };
        pending.push(async () => {
          const children = [];
          for (const { manager, command } of panels) {
            const properties = await codeProperties({ code: command, lang: 'bash', labels });
            children.push({
              type: 'element',
              tagName: 'docs-tab',
              properties: { label: manager },
              children: [codeElement(properties)],
            });
          }
          node.data.hChildren = children;
        });
        return SKIP;
      }
      case 'details': {
        const summary = takeLabelSource(source, node);
        node.data = { hName: 'docs-details', hProperties: { summary: summary ?? labels.details } };
        return undefined;
      }
      case 'cards': {
        node.data = { hName: 'docs-cards' };
        return undefined;
      }
      case 'card': {
        if (attributes.title === undefined || attributes.href === undefined) {
          fail(file, node, ':::card needs title="…" and href="…"');
        }
        node.data = {
          hName: 'docs-card',
          hProperties: {
            title: attributes.title,
            href: attributes.href,
            badge: attributes.badge ?? '',
          },
        };
        return undefined;
      }
      case 'diagram': {
        node.data = {
          hName: 'docs-diagram',
          hProperties: { name: attributes.name ?? '', alt: attributes.alt ?? '' },
          hChildren: [],
        };
        return SKIP;
      }
      case 'badge': {
        node.data = { hName: 'docs-badge', hProperties: { tone: attributes.tone ?? 'neutral' } };
        return undefined;
      }
      case 'actions': {
        if (
          (node.children ?? []).some(
            (child) => child.type !== 'leafDirective' || child.name !== 'button',
          )
        ) {
          fail(file, node, ':::actions holds ::button lines and nothing else');
        }
        node.data = { hName: 'docs-actions' };
        return undefined;
      }
      case 'button': {
        if (
          node.type !== 'leafDirective' ||
          attributes.href === undefined ||
          toString(node).trim() === ''
        ) {
          fail(file, node, '::button[label]{href="…"} needs a label and an href');
        }
        node.data = {
          hName: 'docs-button',
          hProperties: { href: attributes.href, variant: attributes.variant ?? 'secondary' },
        };
        return undefined;
      }
      default: {
        return undefined;
      }
    }
  });

  for (const job of pending) {
    // In order: a `::pm` and a fence highlight with one highlighter, and order keeps output stable.
    // eslint-disable-next-line no-await-in-loop -- see above
    await job();
  }

  // Frontmatter is not part of the page's body.
  mdast.children = bodyNodes;
  const hast = await unified().use(remarkRehype).run(mdast);
  stripPositions(hast);
  unwrapCode(hast);

  return {
    slugSource: file,
    frontmatter: {
      title: frontmatter.title,
      description: frontmatter.description,
      ...(frontmatter.sidebar === undefined ? {} : { sidebar: String(frontmatter.sidebar) }),
      ...(frontmatter.status === undefined ? {} : { status: String(frontmatter.status) }),
    },
    toc,
    sections: sections
      .map((section) => ({
        id: section.id,
        heading: section.heading,
        text: [...section.text, ...section.code].join(' ').replaceAll(/\s+/gu, ' ').trim(),
      }))
      .filter((section) => section.heading !== '' || section.text !== ''),
    markdown,
    tree: hast,
    bodyStart,
  };
}

function stripPositions(node) {
  delete node.position;
  if (node.data !== undefined && Object.keys(node.data).length === 0) {
    delete node.data;
  }
  for (const child of node.children ?? []) {
    stripPositions(child);
  }
}

/**
 * A fenced block is `docs-code` alone, not `docs-code` inside the `<pre>` remark-rehype wraps a fence
 * in: the component draws its own `<pre>`, and a `<figure>` inside a `<pre>` is not HTML.
 */
function unwrapCode(node) {
  if (node.children === undefined) {
    return;
  }
  node.children = node.children.map((child) =>
    child.type === 'element' &&
    child.tagName === 'pre' &&
    child.children.length === 1 &&
    child.children[0].tagName === 'docs-code'
      ? child.children[0]
      : child,
  );
  for (const child of node.children) {
    unwrapCode(child);
  }
}

export { DocsSyntaxError };
