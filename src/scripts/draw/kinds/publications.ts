/**
 * The drawing of a paper: its row in the list of the Publications page, the markup of
 * src/components/PubItem.astro. What the row says is worked out where PubItem works it out
 * (src/lib/pub-row.ts). tests/drawing-publications.spec.ts holds the markup to the page's.
 *
 * Left out of the drawing: the row's id, which a page can hold only once while a preview shows
 * a paper twice (as it is and as the draft has it), and the marks that only the page's search
 * and filters read.
 */
import { LINK_LABELS, TYPE_LABELS } from '../../../lib/labels';
import { pubRow, type Paper } from '../../../lib/pub-row';
import { h, link, pattern, phrases, register, whole, words, type Entry } from '../registry';

/** The mark Astro puts on a component's elements so that the component's styles reach them. */
const markOf = (element: Element): Record<string, string> =>
  Object.fromEntries(
    element
      .getAttributeNames()
      .filter((name) => name.startsWith('data-astro-cid-'))
      .map((name) => [name, '']),
  );

const isType = (value: string | undefined): value is Paper['type'] =>
  value !== undefined && Object.hasOwn(TYPE_LABELS, value);

/** The links of a paper that a visitor can follow, by their kind. */
function linksOf(value: unknown): Paper['links'] {
  if (typeof value !== 'object' || value === null) return {};
  const given = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(LINK_LABELS).flatMap((kind) => {
      const href = Object.hasOwn(given, kind) ? link(given[kind]) : undefined;
      return href ? [[kind, href]] : [];
    }),
  );
}

/**
 * The fields the row shows, read as the content rules read them. Nothing comes back when one
 * the row cannot do without is missing or is not what the rules allow.
 */
function read(entry: Entry): Paper | undefined {
  const title = words(entry.title);
  const authors = phrases(entry.authors);
  const year = whole(entry.year);
  const type = words(entry.type);
  const venue = words(entry.venue);
  const topics = phrases(entry.topics);
  if (!title || !venue || !isType(type) || authors.length === 0 || topics.length === 0) return;
  if (year === undefined || year < 1990 || year > 2100) return;
  return {
    title,
    authors,
    year,
    type,
    venue,
    venueShort: words(entry.venueShort),
    note: words(entry.note),
    topics,
    links: linksOf(entry.links),
  };
}

register('publications', (_id, entry) => {
  // The page's own row, as the build drew it (src/components/drawings/Publications.astro).
  const built = pattern('publications')?.querySelector<HTMLElement>('.drawing');
  const sample = built?.querySelector('.pub');
  const paper = read(entry);
  if (!built || !sample || !paper) return null;

  const known = JSON.parse(built.dataset.known ?? '{}') as {
    areas?: Record<string, string>;
    pi?: string;
  };
  const areaNames = new Map(Object.entries(known.areas ?? {}));
  const piName = known.pi ?? '';
  const row = pubRow(paper, piName);
  const mark = markOf(sample);

  const author = (name: string) =>
    h('span', { class: name === piName ? 'author pi' : 'author', ...mark }, name);

  return h(
    'div',
    { class: 'drawing', ...markOf(built) },
    h(
      'ul',
      { class: 'rows' },
      h(
        'li',
        { class: 'pub', ...mark },
        h(
          'div',
          { class: 'meta', ...mark },
          h('span', { class: 'venue', ...mark }, row.badge),
          h('span', { class: 'year', ...mark }, String(paper.year)),
        ),
        h(
          'div',
          { class: 'body', ...mark },
          h('h3', { class: 'title', ...mark }, paper.title),
          h(
            'p',
            { class: 'authors', title: row.everyAuthor, ...mark },
            ...row.named.flatMap((name, i) => [i > 0 && ', ', author(name)]),
            row.others > 0 && `, and ${row.others} others`,
            row.piAmongOthers && ', including ',
            row.piAmongOthers && author(piName),
          ),
          row.showVenue &&
            h(
              'p',
              { class: 'where', ...mark },
              paper.venue,
              paper.note && ', ',
              paper.note && h('span', { class: 'note', ...mark }, paper.note),
            ),
        ),
        h(
          'div',
          { class: 'side', ...mark },
          h(
            'ul',
            { class: 'topics', 'aria-label': 'Research areas', ...mark },
            ...paper.topics.map((topic) =>
              h(
                'li',
                { 'data-topic': topic, ...mark },
                h('span', { class: 'dot', ...mark }),
                areaNames.get(topic) ?? topic,
              ),
            ),
          ),
          row.links.length > 0 &&
            h(
              'ul',
              { class: 'links', ...mark },
              ...row.links.map(({ label, href }) =>
                h('li', mark, h('a', { class: 'link', href, rel: 'noopener', ...mark }, label)),
              ),
            ),
        ),
      ),
    ),
  );
});
