/**
 * The drawing of a dataset or a software release: its card on the Code & Data page, the markup
 * of src/components/ResourceGrid.astro. tests/drawing-resources.spec.ts holds it to the page's.
 *
 * The card is drawn in its grid, which gives it its lines above and on the left, but alone: the
 * grid's rule that fills every row with cards (.fill-rows) has nothing to fill here. Left out
 * of the drawing is the card's id, which a page can hold only once while a preview shows a
 * release twice, as it is and as the draft has it.
 */
import { RESOURCE_KINDS } from '../../../lib/labels';
import { h, link, pattern, phrases, register, whole, words, type Entry } from '../registry';

/** The mark Astro puts on a component's elements so that the component's styles reach them. */
const markOf = (element: Element): Record<string, string> =>
  Object.fromEntries(
    element
      .getAttributeNames()
      .filter((name) => name.startsWith('data-astro-cid-'))
      .map((name) => [name, '']),
  );

/** The links of a release that a visitor can follow, each with the words it is shown as. */
function linksOf(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { label, href } = item as Record<string, unknown>;
    const [text, address] = [words(label), link(href)];
    return text && address ? [{ label: text, href: address }] : [];
  });
}

/**
 * The fields the card shows, read as the content rules read them. Nothing comes back when one
 * the card cannot do without is missing or is not what the rules allow. A release the page
 * lists under no heading, or one with no link a visitor can follow, is not drawn.
 */
function read(entry: Entry) {
  const name = words(entry.name);
  const kind = words(entry.kind);
  const year = whole(entry.year);
  const summary = words(entry.summary);
  const topics = phrases(entry.topics);
  const links = linksOf(entry.links);
  if (!name || !summary || !kind || !Object.hasOwn(RESOURCE_KINDS, kind)) return;
  if (year === undefined || year < 1990 || year > 2100) return;
  if (topics.length === 0 || links.length === 0) return;
  return { name, year, summary, topics, awards: phrases(entry.awards), links };
}

register('resources', (_id, entry) => {
  // The page's own card, as the build drew it (src/components/drawings/Resources.astro).
  const built = pattern('resources')?.querySelector<HTMLElement>('.drawing');
  const sample = built?.querySelector('.card');
  const release = read(entry);
  if (!built || !sample || !release) return null;

  const known = JSON.parse(built.dataset.known ?? '{}') as { areas?: Record<string, string> };
  const areaNames = new Map(Object.entries(known.areas ?? {}));
  const mark = markOf(sample);

  return h(
    'div',
    { class: 'drawing', ...markOf(built) },
    h(
      'ul',
      { class: 'grid', ...mark },
      h(
        'li',
        { class: 'card', ...mark },
        h('h3', { class: 'h3', ...mark }, release.name),
        h(
          'ul',
          { class: 'facts', ...mark },
          h('li', mark, String(release.year)),
          ...release.topics.map((topic) =>
            h(
              'li',
              { 'data-topic': topic, ...mark },
              h('span', { class: 'dot', ...mark }),
              areaNames.get(topic) ?? topic,
            ),
          ),
        ),
        h('p', { class: 'summary', ...mark }, release.summary),
        release.awards.length > 0 &&
          h(
            'ul',
            { class: 'awards', ...mark },
            ...release.awards.map((award) => h('li', mark, award)),
          ),
        h(
          'ul',
          { class: 'card-links', ...mark },
          ...release.links.map(({ label, href }) =>
            h(
              'li',
              mark,
              h(
                'a',
                {
                  class: 'link',
                  href,
                  rel: 'noopener',
                  'aria-label': `${label}: ${release.name}`,
                  ...mark,
                },
                label,
              ),
            ),
          ),
        ),
      ),
    ),
  );
});
