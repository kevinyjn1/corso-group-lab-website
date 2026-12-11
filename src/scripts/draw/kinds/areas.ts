/**
 * A research area, drawn as the Research page sets its words (src/pages/research.astro): its
 * name and its sentence, then its paragraphs, the threads of its work, and the releases it
 * names, each a link to the Code & Data page.
 *
 * Those are the parts the area's own entry holds. The rest of an area's section on the page
 * belongs to other things and is left out: its two pictures (src/lib/area-visuals.ts, cut from
 * papers), its selected papers (the publications), and the button that folds the section.
 *
 * The markup below repeats that of the page's component (src/components/AreaGrid.astro), and
 * tests/drawing-areas.spec.ts holds the two together. Which releases an area names is decided
 * by src/lib/areas.ts, as on the page, out of the list the build left in the pattern: a release
 * that a draft adds is not in that list yet, and is passed over.
 */
import { releasesOf, type Release } from '../../../lib/areas';
import { pattern, phrases, register, words } from '../registry';
import { marked } from '../scope';

/** A release as the build left it: its name, and its address on the Code & Data page. */
interface Built extends Release {
  name: string;
  href: string;
}

/** Every release of the site as it is built, newest first. */
function builtReleases(from: DocumentFragment): Built[] {
  try {
    const list: unknown = JSON.parse(
      from.querySelector<HTMLElement>('[data-releases]')?.dataset.releases ?? '[]',
    );
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

register('areas', (id, entry) => {
  // What the content rules require of the parts that are shown (src/content.config.ts).
  const title = words(entry.title);
  const summary = words(entry.summary);
  const body = phrases(entry.body);
  const threads = phrases(entry.threads);
  const from = pattern('areas');
  const el = marked(from?.querySelector('.area-grid'));
  if (!title || !summary || body.length === 0 || threads.length === 0 || !from || !el) return null;

  // An entry without a list of its own names its five newest releases, as on the page.
  const listed = phrases(entry.releases);
  const releases = releasesOf(
    { id, releases: listed.length > 0 ? listed : undefined },
    builtReleases(from),
  );

  return el(
    'div',
    { class: 'area-grid' },
    el(
      'header',
      { class: 'area-head' },
      el('h2', { class: 'h2' }, title),
      el('p', { class: 'lead' }, summary),
    ),
    el(
      'div',
      { class: 'area-body' },
      el('div', { class: 'prose' }, ...body.map((paragraph) => el('p', {}, paragraph))),
      el('ul', { class: 'threads' }, ...threads.map((thread) => el('li', {}, thread))),
      releases.length > 0 &&
        el(
          'p',
          { class: 'releases' },
          'Code and data: ',
          ...releases.flatMap((release, n) => [
            n > 0 && ', ',
            el('a', { href: release.href }, release.name),
          ]),
        ),
    ),
  );
});
