/**
 * The drawing of a talk, an interview, an article or an essay: the form the Media page gives it
 * in the list of its kind. tests/drawing-media.spec.ts holds the markup to the page's.
 *
 * The page has two forms, and the drawing chooses as the page does. A video the site has a
 * thumbnail for is a card with that picture, which plays in place
 * (src/components/VideoCard.astro in MediaCards.astro). Everything else is a row
 * (src/components/MediaRow.astro), and so is a video whose thumbnail has not been added to the
 * site yet: a draft cannot bring a picture. The Featured block at the top of the page repeats a
 * few items in a third form; that is a place on the page, not the item's own entry in it.
 */
import { MEDIA_KINDS, formatDate } from '../../../lib/labels';
import { dateText, h, link, pattern, register, words, type Entry } from '../registry';

/** The mark Astro puts on a component's elements so that the component's styles reach them. */
const markOf = (element: Element): Record<string, string> =>
  Object.fromEntries(
    element
      .getAttributeNames()
      .filter((name) => name.startsWith('data-astro-cid-'))
      .map((name) => [name, '']),
  );

/** A value of the set form, or nothing: one that is not of the form counts as not given. */
const ofForm = (value: string | undefined, form: RegExp) =>
  value !== undefined && form.test(value) ? value : undefined;

let playerStarted = false;

/**
 * Makes the play buttons of drawn cards work as on the page. The script that does it on the
 * page (in src/components/VideoCard.astro) came with the build's own card, inside the pattern,
 * where nothing runs. A copy of it put into the page runs, once, and from then on it plays any
 * card on the page.
 */
function startPlayer(builtCard: Element) {
  const script = builtCard.parentElement?.querySelector('script');
  if (playerStarted || !script) return;
  playerStarted = true;
  document.head.append(script.cloneNode(true));
}

/**
 * The fields the page shows, read as the content rules read them. Nothing comes back when one
 * the page cannot do without is missing or is not what the rules allow. The title is the link,
 * so an item without an address a visitor can follow is not drawn at all.
 */
function read(entry: Entry) {
  const title = words(entry.title);
  const kind = words(entry.kind);
  const outlet = words(entry.outlet);
  const url = link(entry.url);
  if (!title || !outlet || !url || !kind || !Object.hasOwn(MEDIA_KINDS, kind)) return;
  return {
    title,
    kind,
    outlet,
    url,
    date: ofForm(dateText(entry.date), /^\d{4}(-\d{2}){0,2}$/),
    youtubeId: ofForm(words(entry.youtubeId), /^[\w-]{11}$/),
    summary: words(entry.summary),
  };
}

register('media', (_id, entry) => {
  // The page's own row and cards, as the build drew them (src/components/drawings/Media.astro).
  const built = pattern('media');
  const box = built?.querySelector('.drawing');
  const item = read(entry);
  if (!built || !box || !item) return null;
  const { title, kind, outlet, url, date, youtubeId, summary } = item;
  const drawing = (list: HTMLElement) => h('div', { class: 'drawing', ...markOf(box) }, list);

  // A card, when the item is a video and the site has its picture.
  const cards = built.querySelector('ul.cards');
  const picture =
    kind === 'video' && youtubeId
      ? [...built.querySelectorAll<HTMLElement>('[data-video]')].find(
          (frame) => frame.dataset.video === youtubeId,
        )
      : undefined;
  const card = picture?.closest('article');
  if (cards && picture && card) {
    const mark = markOf(card);
    // The picture and its play button are the build's. Only the button's name is the item's.
    const frame = picture.cloneNode(true) as HTMLElement;
    frame.querySelector('button')?.setAttribute('aria-label', `Play video: ${title}`);
    startPlayer(card);
    return drawing(
      h(
        'ul',
        { class: 'cards', ...markOf(cards) },
        h(
          'li',
          markOf(cards),
          h(
            'article',
            { class: 'video', ...mark },
            frame,
            h(
              'div',
              { class: 'meta', ...mark },
              h(
                'h3',
                { class: 'h3', ...mark },
                h('a', { class: 'link', href: url, rel: 'noopener', ...mark }, title),
              ),
              h(
                'p',
                { class: 'where', ...mark },
                h('span', mark, outlet),
                date && ', ',
                date && h('span', { class: 'when', ...mark }, formatDate(date)),
              ),
              summary && h('p', { class: 'summary', ...mark }, summary),
            ),
          ),
        ),
      ),
    );
  }

  // Otherwise a row, as in the list of its kind: the kind is not named, since the list is.
  const sample = built.querySelector('ul.rows > li');
  if (!sample) return null;
  const mark = markOf(sample);
  return drawing(
    h(
      'ul',
      { class: 'rows' },
      h(
        'li',
        { class: 'row', ...mark },
        h('h3', mark, h('a', { class: 'link', href: url, rel: 'noopener', ...mark }, title)),
        h(
          'p',
          { class: 'where', ...mark },
          h('span', { class: 'outlet', ...mark }, outlet),
          date && h('span', { class: 'sep', ...mark }, ', '),
          date && h('span', { class: 'when', ...mark }, formatDate(date)),
        ),
        summary && h('p', { class: 'summary', ...mark }, summary),
      ),
    ),
  );
});
