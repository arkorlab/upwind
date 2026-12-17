/**
 * The search index's shape, and the search itself: both the route that writes the index
 * (`app/docs/search-index.json/route.ts`) and the dialog that reads it import this.
 *
 * The documentation is small enough — tens of pages — for the whole index to be one file fetched
 * the first time the dialog opens, and for the search to be a scan rather than a library: every
 * word of the query has to appear in a section (its page title, heading or text), and a section
 * ranks by where the words were found.
 */

export interface SearchIndexSection {
  readonly id: string;
  readonly heading: string;
  readonly text: string;
}

export interface SearchIndexPage {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly group: string;
  readonly sections: readonly SearchIndexSection[];
}

export interface SearchIndex {
  readonly pages: readonly SearchIndexPage[];
}

export interface SearchResult {
  readonly slug: string;
  readonly id: string;
  readonly title: string;
  readonly heading: string;
  readonly group: string;
  readonly snippet: string;
  readonly score: number;
}

const SNIPPET_RADIUS = 70;
const LIMIT = 30;

export function searchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/u)
    .filter((term) => term !== '');
}

function snippet(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase();
  const at = terms.reduce((found, term) => {
    const index = lower.indexOf(term);
    return index !== -1 && (found === -1 || index < found) ? index : found;
  }, -1);
  if (at === -1) {
    return text.slice(0, SNIPPET_RADIUS * 2);
  }
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(text.length, at + SNIPPET_RADIUS);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

export function search(index: SearchIndex, query: string): SearchResult[] {
  const terms = searchTerms(query);
  if (terms.length === 0) {
    return [];
  }
  const phrase = terms.join(' ');
  const results: SearchResult[] = [];
  for (const page of index.pages) {
    const title = page.title.toLowerCase();
    for (const section of page.sections) {
      const heading = section.heading.toLowerCase();
      const text = section.id === '' ? `${page.description} ${section.text}` : section.text;
      const body = text.toLowerCase();
      if (
        !terms.every(
          (term) => title.includes(term) || heading.includes(term) || body.includes(term),
        )
      ) {
        continue;
      }
      let score = 0;
      for (const term of terms) {
        score +=
          (title.includes(term) ? 10 : 0) +
          (heading.includes(term) ? 6 : 0) +
          (body.includes(term) ? 1 : 0);
      }
      if (title.includes(phrase)) {
        score += 8;
      }
      if (heading.includes(phrase)) {
        score += 5;
      }
      if (section.id === '') {
        score += 2;
      }
      results.push({
        slug: page.slug,
        id: section.id,
        title: page.title,
        heading: section.heading,
        group: page.group,
        snippet: snippet(text, terms),
        score,
      });
    }
  }
  return results.toSorted((a, b) => b.score - a.score).slice(0, LIMIT);
}
