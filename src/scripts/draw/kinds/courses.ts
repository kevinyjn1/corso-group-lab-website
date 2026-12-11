/**
 * A course, drawn as the Teaching page shows it (src/pages/teaching.astro): a row of its
 * school's list, with its code, its title and the terms it was taught. The course being taught
 * now is on the page twice, as the block that opens the page and as its row, and the drawing
 * shows the two, one under the other.
 *
 * Every word of it comes from src/lib/courses.ts, which the page uses too. The markup below
 * repeats that of the page's components (CourseLatest and CourseRow in src/components/), and
 * tests/drawing-courses.spec.ts holds the two together.
 */
import {
  INSTITUTIONS,
  latestOf,
  rowOf,
  type CourseData,
  type CourseLatestWords,
  type CourseRowWords,
} from '../../../lib/courses';
import { h, link, pattern, phrases, register, words, type Entry } from '../registry';
import { marked } from '../scope';

/** The links of a course, each with the words it is shown as. One without both is left out. */
function links(value: unknown): CourseData['links'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const { label, href } = item as Entry;
    const text = words(label);
    const address = link(href);
    return text && address ? [{ label: text, href: address }] : [];
  });
}

/**
 * Reads an entry as the content rules do (src/content.config.ts). Undefined when the code, the
 * title or the terms are missing, or the school is not one the rules know: the page could not
 * say which list the course is in, or what to put in its row.
 */
function read(entry: Entry): CourseData | undefined {
  const code = words(entry.code);
  const title = words(entry.title);
  const institution = INSTITUTIONS.find((school) => school === entry.institution);
  const terms = phrases(entry.terms);
  if (!code || !title || !institution || terms.length === 0) return undefined;
  return {
    code,
    title,
    institution,
    terms,
    summary: words(entry.summary),
    url: link(entry.url),
    urlTerm: words(entry.urlTerm),
    current: entry.current === true,
    with: words(entry.with),
    links: links(entry.links),
  };
}

type Build = typeof h;

/** A course's row: CourseRow, in a list ruled as the page's lists are. */
function row(el: Build, { code, title, href, summary, terms }: CourseRowWords): HTMLElement {
  const anchor = (to: string, text: string) =>
    el('a', { class: 'link', href: to, rel: 'noopener' }, text);
  return h(
    'ul',
    { class: 'rows' },
    el(
      'li',
      { class: 'course' },
      el(
        'div',
        { class: 'course-grid' },
        el('p', { class: 'code' }, code),
        el(
          'div',
          {},
          el('h3', { class: 'course-title' }, href ? anchor(href, title) : title),
          summary && el('p', { class: 'course-summary' }, summary),
        ),
        el(
          'ul',
          { class: 'terms', 'aria-label': 'Terms taught' },
          ...terms.map(({ term, href }, i) =>
            el('li', {}, href ? anchor(href, term) : term, i < terms.length - 1 && ','),
          ),
        ),
      ),
    ),
  );
}

/** The course being taught now, as the block that opens the page: CourseLatest. */
function latest(el: Build, { title, facts, summary, href, links }: CourseLatestWords): HTMLElement {
  return el(
    'article',
    { class: 'now-card' },
    el(
      'div',
      { class: 'now-grid' },
      el(
        'div',
        { class: 'now-text' },
        el('h2', { class: 'h2' }, title),
        el('p', { class: 'now-facts' }, facts),
        summary && el('p', {}, summary),
      ),
      el(
        'ul',
        { class: 'now-links' },
        href &&
          el(
            'li',
            {},
            el('a', { class: 'btn btn--primary', href, rel: 'noopener' }, 'Course materials'),
          ),
        ...links.map((item) =>
          el('li', {}, el('a', { class: 'link', href: item.href, rel: 'noopener' }, item.label)),
        ),
      ),
    ),
  );
}

register('courses', (_id, entry) => {
  const course = read(entry);
  const from = pattern('courses');
  const inRow = marked(from?.querySelector('.course'));
  const inLatest = marked(from?.querySelector('.now-card'));
  const both = marked(from?.querySelector('.course-now'));
  if (!course || !inRow || !inLatest || !both) return null;
  const itsRow = row(inRow, rowOf(course));
  if (!course.current) return itsRow;
  return both('div', { class: 'course-now' }, latest(inLatest, latestOf(course)), itsRow);
});
