import { getCollection, render } from 'astro:content';
import { localePath, type Locale } from '../i18n';
import { flatDocs } from './docsNav';

/**
 * One docs page as the search dialog and the docs map see it. Short keys: the index travels
 * inside every docs page (a data attribute on the dialog), so it is kept small — titles,
 * descriptions and h2/h3 headings, not the full text.
 */
export interface DocsIndexEntry {
  /** Section id (DocsNavSection.id). */
  sec: string;
  /** Section label, shown beside each result. */
  s: string;
  /** Group label inside the section, if any. */
  g?: string;
  /** URL of the page, with its locale prefix. */
  u: string;
  t: string;
  d: string;
  /** [heading text, anchor id] for every h2 and h3. */
  h: [string, string][];
}

// Built once per locale and build: every docs page embeds the same index, and rendering 15
// MDX files for each of 30 pages would be wasted work.
const cache = new Map<Locale, Promise<DocsIndexEntry[]>>();

export function docsIndex(locale: Locale): Promise<DocsIndexEntry[]> {
  let entries = cache.get(locale);
  if (!entries) {
    entries = build(locale);
    cache.set(locale, entries);
  }
  return entries;
}

async function build(locale: Locale): Promise<DocsIndexEntry[]> {
  const entries = await getCollection('docs', (e) => e.id.startsWith(`${locale}/`));
  const bySlug = new Map(entries.map((e) => [e.id.slice(locale.length + 1), e]));
  // Sidebar order, so the map and an empty search list the pages as the sidebar does.
  return Promise.all(
    flatDocs.map(async (doc) => {
      const entry = bySlug.get(doc.slug);
      if (!entry) throw new Error(`docsNavSections lists "${doc.slug}" but there is no ${locale}/${doc.slug}.mdx`);
      const { headings } = await render(entry);
      return {
        sec: doc.section.id,
        s: doc.section.label[locale],
        g: doc.group.label?.[locale],
        u: localePath(locale, `/docs/${doc.slug}/`),
        t: entry.data.title,
        d: entry.data.description,
        h: headings
          .filter((h) => h.depth === 2 || h.depth === 3)
          .map((h): [string, string] => [h.text, h.slug]),
      };
    }),
  );
}
