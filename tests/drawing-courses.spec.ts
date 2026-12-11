import { expect, test, type Page } from '@playwright/test';
import { at } from './base-path';
import { draw, entriesOf, openAdmin } from './drawing';
import { apart, describer } from './drawn-as-shown';
import { settled } from './helpers';

/**
 * The drawing of a course (src/scripts/draw/kinds/courses.ts), held to the Teaching page: every
 * course of the sample content has to be drawn as the page shows it.
 *
 * What is compared is the course's own row in its school's list, and for the course being
 * taught now also the block that opens the page. For each, the markup, the text and the place
 * of every part have to be the same in the drawing as on the page (tests/drawn-as-shown.ts says
 * how each is read). Nothing inside them is allowed to differ.
 *
 * The one difference is around them. On the page a row stands in the list of its school, and
 * the block of the course being taught now stands far above it. In the drawing the row stands
 * alone in a list of its own, ruled as the page's lists are (the class `rows`), and for the
 * course being taught now the block and the row stand one under the other in one wrapper.
 */

type Course = { id: string; entry: Record<string, unknown> };

const courses: Course[] = entriesOf('courses');
const taughtNow = ({ entry }: Course) => entry.current === true;

/** What the Teaching page shows of each course: its row, and its block if it has one. */
async function shownOnPage(page: Page, wanted: Course[]) {
  await page.goto(at('/teaching/'));
  await settled(page);
  return page.evaluate(
    ([describe, wanted]) => {
      const said = (within: Element, selector: string) =>
        within.querySelector(selector)?.textContent?.trim();
      return wanted.map(({ code, title }) => {
        const rows = [...document.querySelectorAll('main li.course')].filter(
          (row) => said(row, '.code') === code && said(row, '.course-title') === title,
        );
        const blocks = [...document.querySelectorAll('main .now-card')].filter(
          (block) => said(block, 'h2') === title,
        );
        return {
          rows: rows.length,
          blocks: blocks.length,
          ruled: rows[0]?.parentElement?.className === 'rows',
          row: rows.length === 1 ? describe(rows[0]) : undefined,
          block: blocks.length === 1 ? describe(blocks[0]) : undefined,
        };
      });
    },
    [
      await describer(page),
      wanted.map(({ entry }) => ({ code: String(entry.code), title: String(entry.title) })),
    ] as const,
  );
}

/**
 * Has the admin page draw each course, in a place as wide as `widths` says (by id, in pixels;
 * the full width of the page where it says nothing), and describes what was drawn.
 */
async function drawnOnAdmin(page: Page, entries: Course[], widths: Record<string, number> = {}) {
  await openAdmin(page);
  const drawings = await draw(page, 'courses', entries);
  const parts = await page.evaluate(
    ([describe, widths]) =>
      [...document.querySelectorAll<HTMLElement>('main > entry-drawing[data-id]')].map(
        (drawing) => {
          drawing.style.display = 'block';
          const width = widths[drawing.dataset.id!];
          if (width) drawing.style.width = `${width}px`;
          const row = drawing.querySelector('li.course');
          const block = drawing.querySelector('.now-card');
          /** What an element is and holds, down to the row and the block. */
          const outline = (element: Element): unknown => {
            if (element === row) return 'row';
            if (element === block) return 'block';
            return [
              `${element.tagName} ${element.className}`.trim(),
              ...[...element.children].map(outline),
            ];
          };
          return {
            /** What stands around the row and the block. */
            around: drawing.firstElementChild ? outline(drawing.firstElementChild) : undefined,
            row: row ? describe(row) : undefined,
            block: block ? describe(block) : undefined,
          };
        },
      ),
    [await describer(page), widths] as const,
  );
  return drawings.map((drawing, i) => ({ ...drawing, ...parts[i] }));
}

test('every course of the sample content is drawn as the Teaching page shows it', async ({
  page,
  isMobile,
}) => {
  expect(courses.length).toBeGreaterThanOrEqual(10);
  expect(courses.filter(taughtNow).length).toBeGreaterThan(0);
  // A screen of each kind a row is set for: wide, middling, and (on the phone) narrow.
  for (const width of isMobile ? [0] : [1280, 800]) {
    if (width) await page.setViewportSize({ width, height: 900 });
    const shown = await shownOnPage(page, courses);
    // A row and a block are both as wide as the page's column.
    const widths = Object.fromEntries(
      courses.flatMap(({ id }, i) => (shown[i].row ? [[id, shown[i].row!.boxes[0][2]]] : [])),
    );
    const drawn = await drawnOnAdmin(page, courses, widths);

    for (const [i, course] of courses.entries()) {
      const where = `${course.id} at ${width || 'phone'}`;
      const onPage = shown[i];
      const drawing = drawn[i];
      expect(drawing.drawn, where).toBe(true);

      // Every course has a row in a ruled list.
      expect([onPage.rows, onPage.ruled], where).toEqual([1, true]);
      expect(drawing.row!.markup, where).toBe(onPage.row!.markup);
      expect(drawing.row!.text, where).toBe(onPage.row!.text);
      const rowOff = apart(onPage.row!.boxes, drawing.row!.boxes);
      expect(rowOff.by, `${where}, row, box ${rowOff.box}`).toBeLessThanOrEqual(1);

      // Only the course being taught now has the block as well, above its row.
      if (!taughtNow(course)) {
        expect(onPage.blocks, where).toBe(0);
        expect(drawing.block, where).toBeUndefined();
        expect(drawing.around, where).toEqual(['UL rows', 'row']);
        continue;
      }
      expect(onPage.blocks, where).toBe(1);
      expect(drawing.around, where).toEqual(['DIV course-now', 'block', ['UL rows', 'row']]);
      expect(drawing.block!.markup, where).toBe(onPage.block!.markup);
      expect(drawing.block!.text, where).toBe(onPage.block!.text);
      const blockOff = apart(onPage.block!.boxes, drawing.block!.boxes);
      expect(blockOff.by, `${where}, block, box ${blockOff.box}`).toBeLessThanOrEqual(1);
    }
  }
});

test('in a narrow column of a wide page, a course is set as on a narrow screen', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  // The Teaching page on a phone, and the admin page on a laptop with each drawing in a column
  // as wide as the phone's: a course sets itself by the room it has, not by the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  const shown = await shownOnPage(page, courses);
  await page.setViewportSize({ width: 1280, height: 900 });
  const widths = Object.fromEntries(courses.map(({ id }, i) => [id, shown[i].row!.boxes[0][2]]));
  const drawn = await drawnOnAdmin(page, courses, widths);
  for (const [i, course] of courses.entries()) {
    expect(drawn[i].row!.text, course.id).toBe(shown[i].row!.text);
    const off = apart(shown[i].row!.boxes, drawn[i].row!.boxes);
    expect(off.by, `${course.id}, box ${off.box}`).toBeLessThanOrEqual(1);
  }
  // The block of the course being taught now is in one column there too: its links are under
  // its text, not beside it. (Its padding follows the screen, so its boxes are not compared.)
  const block = page.locator('main > entry-drawing[data-id] .now-card').first();
  const text = (await block.locator('.now-text').boundingBox())!;
  const links = (await block.locator('.now-links').boundingBox())!;
  expect(links.y).toBeGreaterThanOrEqual(text.y + text.height);
  expect(Math.abs(links.x - text.x)).toBeLessThanOrEqual(1);
});

test('a course that is not on the site yet is drawn in the form the page would give it', async ({
  page,
}) => {
  const drawn = await drawnOnAdmin(page, [
    {
      id: 'rob-700',
      entry: {
        order: 20,
        code: 'ROB 700',
        title: 'Agents in the Physical World',
        institution: 'michigan',
        terms: ['Winter 2027', '', 'Fall 2026'],
        summary: 'A course that is not on the site.',
        url: 'https://example.edu/rob700/',
      },
    },
    {
      id: 'rob-701',
      entry: {
        order: 21,
        code: 'ROB 701',
        title: 'Teaching Now',
        institution: 'michigan',
        terms: ['Winter 2027', 'Winter 2026'],
        current: true,
        with: 'Ada Newcomer',
        summary: 'What the course covers.',
        url: 'https://example.edu/rob701/w26/',
        urlTerm: 'Winter 2026',
        links: [{ label: 'Readings', href: 'https://example.edu/rob701/readings/' }],
      },
    },
  ]);
  expect(drawn.map((drawing) => drawing.drawn)).toEqual([true, true]);

  // A course of past terms: a row. Its one page is behind the title, and what it covers is said.
  const past = page.locator('entry-drawing[data-id="rob-700"]');
  await expect(past.locator('.now-card')).toHaveCount(0);
  await expect(past.locator('.code')).toHaveText('ROB 700');
  await expect(past.locator('.course-title a')).toHaveText('Agents in the Physical World');
  await expect(past.locator('.course-title a')).toHaveAttribute(
    'href',
    'https://example.edu/rob700/',
  );
  await expect(past.locator('.course-summary')).toHaveText('A course that is not on the site.');
  await expect(past.locator('.terms li')).toHaveText(['Winter 2027,', 'Fall 2026']);
  await expect(past.locator('.course-title')).toHaveCSS('color', 'rgb(0, 39, 76)');

  // The course being taught now: the block, then its row. The block says the term, the number
  // and who it is taught with; the row leaves the summary to the block, and the page of one
  // term is behind that term, not behind the title.
  const now = page.locator('entry-drawing[data-id="rob-701"]');
  await expect(now.locator('.now-card h2')).toHaveText('Teaching Now');
  await expect(now.locator('.now-facts')).toHaveText(
    'Latest course, Winter 2027. ROB 701, taught with Ada Newcomer.',
  );
  await expect(now.locator('.now-text p').nth(1)).toHaveText('What the course covers.');
  await expect(now.locator('.now-links a')).toHaveText(['Course materials', 'Readings']);
  await expect(now.locator('.now-links a').first()).toHaveAttribute(
    'href',
    'https://example.edu/rob701/w26/',
  );
  await expect(now.locator('.now-card')).toHaveCSS('background-color', 'rgb(243, 245, 247)');
  await expect(now.locator('li.course .course-summary')).toHaveCount(0);
  await expect(now.locator('li.course .course-title a')).toHaveCount(0);
  await expect(now.locator('li.course .terms a')).toHaveText(['Winter 2026']);
  // The block stands over the row, with air between the two.
  const block = (await now.locator('.now-card').boundingBox())!;
  const row = (await now.locator('ul.rows').boundingBox())!;
  expect(row.y - (block.y + block.height)).toBeGreaterThanOrEqual(16);
});

test('what a draft says about a course is only ever shown as text, and only a web address is a link', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const markup = '<img src=x onerror="window.reached = true"><b>Ada</b>';
  const run = 'javascript:window.reached = true';
  const hostile = {
    code: markup,
    title: markup,
    institution: 'michigan',
    terms: [markup, 'Fall 2026'],
    summary: markup,
    with: markup,
  };
  const drawn = await drawnOnAdmin(page, [
    // An address that would run code is no address: the title is plain text.
    { id: 'title', entry: { ...hostile, url: run } },
    // Nor is the term it is said to belong to a link.
    { id: 'term', entry: { ...hostile, url: run, urlTerm: 'Fall 2026' } },
    {
      id: 'now',
      entry: {
        ...hostile,
        current: true,
        url: run,
        links: [
          { label: markup, href: run },
          { label: 'Data', href: 'data:text/html,<script>window.reached = true</script>' },
          { label: markup, href: 'https://example.edu/readings/' },
          'not a link',
          null,
        ],
      },
    },
  ]);
  expect(drawn.map((drawing) => drawing.drawn)).toEqual([true, true, true]);

  // The letters are shown as the letters they are, and make no element.
  await expect(page.locator('entry-drawing :is(img, b, script)')).toHaveCount(0);
  for (const id of ['title', 'term', 'now']) {
    const drawing = page.locator(`entry-drawing[data-id="${id}"]`);
    await expect(drawing.locator('.code')).toHaveText(markup);
    await expect(drawing.locator('.course-title')).toHaveText(markup);
    await expect(drawing.locator('.terms li').first()).toHaveText(`${markup},`);
  }
  await expect(page.locator('entry-drawing[data-id="title"] .course-summary')).toHaveText(markup);
  await expect(page.locator('entry-drawing[data-id="now"] .now-card h2')).toHaveText(markup);
  await expect(page.locator('entry-drawing[data-id="now"] .now-facts')).toContainText(markup);

  // The one link of the three drawings is the one whose address is a web address.
  const links = page.locator('entry-drawing a');
  await expect(links).toHaveCount(1);
  await expect(links).toHaveText(markup);
  await expect(links).toHaveAttribute('href', 'https://example.edu/readings/');
  expect(await page.evaluate(() => 'reached' in window)).toBe(false);
  expect(problems).toEqual([]);
});

test('a course the page could not show is not drawn, and nothing is thrown', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const course = {
    code: 'ROB 700',
    title: 'Agents in the Physical World',
    institution: 'michigan',
    terms: ['Fall 2026'],
  };
  const cannot = [
    // No title or no code, or none to speak of.
    { ...course, title: undefined },
    { ...course, title: '  ' },
    { ...course, title: { text: 'Agents' } },
    { ...course, code: null },
    { ...course, code: 700 },
    // No term it was taught in.
    { ...course, terms: undefined },
    { ...course, terms: [] },
    { ...course, terms: ['', '  '] },
    { ...course, terms: 'Fall 2026' },
    // No school, or one the content rules do not know: the course would be in no list.
    { ...course, institution: undefined },
    { ...course, institution: 'elsewhere' },
  ].map((entry, i) => ({ id: `cannot-${i}`, entry }));
  const drawn = await drawnOnAdmin(page, cannot);
  expect(drawn.map(({ id, drawn, html }) => ({ id, drawn, html }))).toEqual(
    cannot.map(({ id }) => ({ id, drawn: false, html: '' })),
  );
  expect(problems).toEqual([]);
});

test('no drawing of a course is wider than its place, on a phone or in a narrow column', async ({
  page,
}) => {
  const long = {
    code: 'EECS 498/598/ROB 599',
    title: 'Physically-Grounded Agents, Vision-Language-Action Models, and World Models',
    institution: 'michigan',
    terms: ['Fall 2026', 'Winter 2026 (as EECS 598)', 'Fall 2025', 'Fall 2024', 'Winter 2024'],
    summary:
      'An advanced topics course built around debate, from vision-language-action models and world models to agent memory and multi-agent systems.',
    with: 'A Colleague with a Considerably Long Name',
    url: 'https://example.edu/a/long/address/that/is/never/shown/',
    links: [
      {
        label: 'The paper hub behind the course, with every reading',
        href: 'https://example.edu/',
      },
    ],
  };
  const entries = [
    ...courses,
    { id: 'long-row', entry: long },
    { id: 'long-now', entry: { ...long, current: true } },
  ];
  /** How far anything in a drawing reaches past the right edge of its place, at most. */
  const overhang = () =>
    page.evaluate(() =>
      Math.max(
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ...[...document.querySelectorAll('main > entry-drawing[data-id]')].flatMap((drawing) => {
          const edge = drawing.getBoundingClientRect().right;
          return [...drawing.querySelectorAll('*')].map(
            (part) => part.getBoundingClientRect().right - edge,
          );
        }),
      ),
    );

  // A phone 390 px wide.
  await page.setViewportSize({ width: 390, height: 844 });
  const drawn = await drawnOnAdmin(page, entries);
  expect(drawn.every((drawing) => drawing.drawn)).toBe(true);
  expect(await overhang()).toBeLessThanOrEqual(0.5);

  // A column 320 px wide on a laptop: the narrowest place a drawing is put in.
  await page.setViewportSize({ width: 1280, height: 900 });
  await drawnOnAdmin(page, entries, Object.fromEntries(entries.map(({ id }) => [id, 320])));
  expect(await overhang()).toBeLessThanOrEqual(0.5);
});
