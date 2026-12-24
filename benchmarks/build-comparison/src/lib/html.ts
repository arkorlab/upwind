/**
 * Reads the elements a fixture marks with `data-bench`.
 *
 * Every fact a probe checks is written by the fixture as `<tag data-bench="name" …>text</tag>`.
 * The marker is matched in the HTML as sent, never in a script: an RSC payload carries the same
 * props as JSON, where the attribute is spelled `"data-bench":"name"` and does not match.
 */

export interface MarkedElement {
  readonly name: string;
  readonly text: string;
  readonly id: string | undefined;
}

/** Whether a browser would take a response of this type for a page. */
export function isHtml(contentType: string | undefined): boolean {
  return contentType?.toLowerCase().startsWith('text/html') === true;
}

/**
 * Whether a document arrived to its end. HTTP says that a response ended, not that what made it was
 * done: a renderer that stops half way and closes the response as usual has sent half a page.
 */
export function isWholeDocument(html: string): boolean {
  return html.includes('</html>');
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
};

function decodeEntities(value: string): string {
  return value.replaceAll(
    /&(?:amp|lt|gt|quot|#x27|#39);/gu,
    (entity) => ENTITIES[entity] ?? entity,
  );
}

/** The opening-tag text that carries a `data-bench` of this name. */
export function markerOf(name: string): string {
  return `data-bench="${name}"`;
}

/** Every element marked with this name, in document order. */
export function findAll(html: string, name: string): MarkedElement[] {
  const pattern = new RegExp(
    `<[a-zA-Z][a-zA-Z0-9]*(?=[^<>]*\\sdata-bench="${name}")([^<>]*)>([^<]*)`,
    'gu',
  );
  return [...html.matchAll(pattern)].map((match) => {
    const attributes = match[1] ?? '';
    const id = /\sdata-id="([^"]*)"/u.exec(attributes)?.[1];
    return {
      name,
      text: decodeEntities(match[2] ?? '').trim(),
      id: id === undefined ? undefined : decodeEntities(id),
    };
  });
}

export function findFirst(html: string, name: string): MarkedElement | undefined {
  return findAll(html, name)[0];
}

/** Same-origin scripts and stylesheets a document asks the browser to load. */
export function assetPaths(html: string): string[] {
  const paths = new Set<string>();
  for (const match of html.matchAll(/<(?:script|link)\b[^<>]*\s(?:src|href)="([^"]+)"/gu)) {
    const reference = decodeEntities(match[1] ?? '');
    if (!reference.startsWith('/') || reference.startsWith('//')) {
      continue;
    }
    const pathname = reference.split(/[?#]/u)[0] ?? '';
    if (pathname.endsWith('.js') || pathname.endsWith('.mjs') || pathname.endsWith('.css')) {
      paths.add(reference);
    }
  }
  return [...paths];
}
