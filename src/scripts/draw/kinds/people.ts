/**
 * A person, drawn as the People page shows them (src/pages/people.astro): a Ph.D. student as a
 * card with a portrait, a Ph.D. graduate as a row with the dissertation and the positions since,
 * and everyone else as a line of their list, the name and a short note.
 *
 * Which of these a person gets, and every word of it, comes from src/lib/people.ts, which the
 * page uses too. The markup below repeats that of the page's components (PersonCard, PersonRow,
 * PersonThesis and Portrait in src/components/), and tests/drawing-people.spec.ts holds the two
 * together.
 *
 * Not drawn, because the page does not show them: the principal investigator, whose block at
 * the top of the page is written in src/lib/site.ts and reads nothing from the entry, and
 * anyone whose role and status have no list on the page (a current master's student, a former
 * collaborator).
 */
import {
  INSTITUTIONS,
  ROLES,
  STATUSES,
  cardOf,
  initials,
  listOf,
  portraitAlt,
  rowOf,
  thesisOf,
  type PersonData,
} from '../../../lib/people';
import { given, h, pattern, register, whole, words, type Entry } from '../registry';
import { marked } from '../scope';

/** The value, if it is one of the words a field may hold. */
const oneOf = <T extends string>(set: readonly T[], value: unknown): T | undefined =>
  set.find((word) => word === value);

/**
 * Reads an entry as the content rules do (src/content.config.ts). Undefined when the name is
 * missing, or when the role, the status or the school is not one the rules know: the page could
 * not say which list the person is on, or what to call them.
 */
function read(entry: Entry): PersonData | undefined {
  const name = words(entry.name);
  const role = oneOf(ROLES, entry.role);
  const status = oneOf(STATUSES, entry.status);
  const institution = oneOf(INSTITUTIONS, given(entry.institution) ?? 'michigan');
  if (!name || !role || !status || !institution) return undefined;
  return {
    name,
    role,
    status,
    institution,
    program: words(entry.program),
    year: whole(entry.year),
    focus: words(entry.focus),
    affiliation: words(entry.affiliation),
    thesis: words(entry.thesis),
    firstPosition: words(entry.firstPosition),
    currentPosition: words(entry.currentPosition),
    note: words(entry.note),
  };
}

/**
 * The portrait of a card. A person the site has a picture of gets that picture, as the build
 * made it for the page (the pattern holds one for each). Anyone else, which is everyone new in
 * a draft, gets their initials, as on the page.
 */
function portrait(from: DocumentFragment, id: string, name: string): HTMLElement | undefined {
  const built = [...from.querySelectorAll<HTMLElement>('[data-portrait]')]
    .find((place) => place.dataset.portrait === id)
    ?.querySelector<HTMLElement>('.portrait');
  if (built) {
    const copy = built.cloneNode(true) as HTMLElement;
    copy.querySelector('img')?.setAttribute('alt', portraitAlt(name));
    return copy;
  }
  const el = marked(from.querySelector('.portrait'));
  return el?.(
    'div',
    { class: 'portrait portrait--small' },
    el('div', { class: 'initials', 'aria-hidden': 'true' }, el('span', {}, initials(name))),
  );
}

/** A Ph.D. student: PersonCard. */
function card(from: DocumentFragment, id: string, person: PersonData): HTMLElement | null {
  const el = marked(from.querySelector('.member'));
  const picture = portrait(from, id, person.name);
  if (!el || !picture) return null;
  const { name, role, focus } = cardOf(person);
  return h(
    'ul',
    {},
    el(
      'li',
      { class: 'member' },
      picture,
      el(
        'div',
        {},
        el('h4', { class: 'name' }, name),
        el('p', { class: 'role' }, role),
        focus && el('p', { class: 'focus' }, focus),
      ),
    ),
  );
}

/** A line of a list of names: PersonRow, in a list ruled as the page's lists are. */
function row(from: DocumentFragment, person: PersonData): HTMLElement | null {
  const el = marked(from.querySelector('.person'));
  if (!el) return null;
  const { name, note } = rowOf(person);
  return h(
    'ul',
    { class: 'rows' },
    el(
      'li',
      { class: 'person' },
      el('span', {}, name),
      note && el('span', { class: 'note' }, note),
    ),
  );
}

/** A Ph.D. graduate: PersonThesis, in a list ruled as the page's list is. */
function thesis(from: DocumentFragment, person: PersonData): HTMLElement | null {
  const el = marked(from.querySelector('.thesis'));
  if (!el) return null;
  const words = thesisOf(person);
  return h(
    'ul',
    { class: 'rows' },
    el(
      'li',
      { class: 'thesis' },
      el(
        'div',
        { class: 'thesis-grid' },
        el(
          'p',
          { class: 'thesis-when' },
          words.year && el('span', { class: 'thesis-year' }, words.year),
          el('span', {}, words.from),
        ),
        el(
          'div',
          {},
          el('h4', { class: 'name' }, words.name),
          words.thesis && el('p', { class: 'thesis-title' }, words.thesis),
          words.note && el('p', { class: 'thesis-note' }, words.note),
        ),
        words.positions.length > 0 &&
          el(
            'dl',
            { class: 'thesis-where' },
            ...words.positions.map((position) =>
              el('div', {}, el('dt', {}, position.label), el('dd', {}, position.place)),
            ),
          ),
      ),
    ),
  );
}

register('people', (id, entry) => {
  const person = read(entry);
  const from = pattern('people');
  if (!person || !from) return null;
  const list = listOf(person);
  if (!list) return null;
  if (list === 'students') return card(from, id, person);
  if (list === 'graduates') return thesis(from, person);
  return row(from, person);
});
