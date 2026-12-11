import { expect, test, type Page } from '@playwright/test';
import { at } from './base-path';
import { draw, entriesOf, openAdmin } from './drawing';
import { apart, describer } from './drawn-as-shown';
import { settled } from './helpers';

/**
 * The drawing of a person (src/scripts/draw/kinds/people.ts), held to the People page: every
 * person of the sample content has to be drawn as the page shows them.
 *
 * What is compared is the person's own item: the card of a Ph.D. student, the row of a Ph.D.
 * graduate, the line of anyone else. Its markup, its text and the place of every part have to
 * be the same in the drawing as on the page (tests/drawn-as-shown.ts says how each is read).
 * Nothing inside the item is allowed to differ.
 *
 * The one difference is around the item. On the page it stands in a list with the others of its
 * group. In the drawing it stands alone, in a list of its own that keeps the lines over and
 * under a row (the class `rows`) and leaves out what places many items side by side or under a
 * heading (`members fill-rows`, `names`, `theses`), along with the page's own mark on the list.
 */

type Person = { id: string; entry: Record<string, unknown> };

const people: Person[] = entriesOf('people');

/**
 * The lists of the People page, by their headings, and who is on each. Said here a second time,
 * apart from src/lib/people.ts, so that a change to either one shows.
 */
const postdocs = people.some(({ entry }) => entry.status === 'current' && entry.role === 'postdoc');
const HEADINGS: Record<string, string> = {
  'current phd': 'Ph.D. students',
  'current undergrad': 'Undergraduate researchers',
  'current postdoc': 'Researchers and staff',
  'current staff': postdocs ? 'Researchers and staff' : 'Staff',
  'current collaborator': 'Collaborators',
  'alumni phd': 'Ph.D. graduates',
  'alumni ms': "Master's graduates",
  'alumni undergrad': 'Former undergraduate researchers',
};
const headingOf = ({ entry }: Person): string | undefined =>
  HEADINGS[`${entry.status} ${entry.role}`];

/** What the People page shows of each person: their item in the list under their heading. */
async function shownOnPage(page: Page, wanted: Person[]) {
  await page.goto(at('/people/'));
  await settled(page);
  return page.evaluate(
    ([describe, wanted]) => {
      const nameOf = (item: Element) =>
        (item.querySelector('h4') ?? item.querySelector('span'))?.textContent?.trim();
      // Each list is the first one after its heading.
      const lists = new Map<string, Element>();
      for (const heading of document.querySelectorAll('main h3')) {
        let next = heading.nextElementSibling;
        while (next && next.tagName !== 'UL') next = next.nextElementSibling;
        if (next) lists.set(heading.textContent!.trim(), next);
      }
      const everyItem = [...lists.values()].flatMap((list) => [...list.children]);
      return wanted.map(({ name, heading }) => {
        const list = heading ? lists.get(heading) : undefined;
        const items = list ? [...list.children].filter((item) => nameOf(item) === name) : [];
        return {
          /** How many items of all the lists carry the name. */
          listed: everyItem.filter((item) => nameOf(item) === name).length,
          found: items.length,
          ruled: list?.classList.contains('rows') ?? false,
          // The items of a grid are all as tall as the tallest of their row.
          stretched: list ? getComputedStyle(list).display === 'grid' : false,
          item: items.length === 1 ? describe(items[0]) : undefined,
        };
      });
    },
    [
      await describer(page),
      wanted.map((person) => ({ name: String(person.entry.name), heading: headingOf(person) })),
    ] as const,
  );
}

/**
 * Has the admin page draw each person, in a place as wide as `widths` says (by id, in pixels;
 * the full width of the page where it says nothing), and describes what was drawn.
 */
async function drawnOnAdmin(page: Page, entries: Person[], widths: Record<string, number> = {}) {
  await openAdmin(page);
  const drawings = await draw(page, 'people', entries);
  const items = await page.evaluate(
    ([describe, widths]) =>
      [...document.querySelectorAll<HTMLElement>('main > entry-drawing[data-id]')].map(
        (drawing) => {
          drawing.style.display = 'block';
          const width = widths[drawing.dataset.id!];
          if (width) drawing.style.width = `${width}px`;
          const list = drawing.firstElementChild;
          const item = list?.firstElementChild;
          return {
            /** The list the item stands in, and what else the drawing holds: nothing. */
            around: list
              ? [
                  list.tagName,
                  [...list.attributes].map((attribute) => `${attribute.name}=${attribute.value}`),
                  drawing.children.length,
                  list.children.length,
                ]
              : undefined,
            item: item ? describe(item) : undefined,
          };
        },
      ),
    [await describer(page), widths] as const,
  );
  return drawings.map((drawing, i) => ({ ...drawing, ...items[i] }));
}

test('every person of the sample content is drawn as the People page shows them', async ({
  page,
  isMobile,
}) => {
  expect(people.length).toBeGreaterThan(60);
  // A screen of each kind the rows are set for: wide, middling, and (on the phone) narrow.
  for (const width of isMobile ? [0] : [1280, 800]) {
    if (width) await page.setViewportSize({ width, height: 900 });
    const shown = await shownOnPage(page, people);
    const widths = Object.fromEntries(
      people.flatMap(({ id }, i) => (shown[i].item ? [[id, shown[i].item!.boxes[0][2]]] : [])),
    );
    const drawn = await drawnOnAdmin(page, people, widths);

    let compared = 0;
    for (const [i, person] of people.entries()) {
      const where = `${person.id} at ${width || 'phone'}`;
      const onPage = shown[i];
      const drawing = drawn[i];
      if (!headingOf(person)) {
        // The page has no list for this person, so it shows no item, and none is drawn.
        expect(onPage.listed, where).toBe(0);
        expect({ drawn: drawing.drawn, html: drawing.html }, where).toEqual({
          drawn: false,
          html: '',
        });
        continue;
      }
      expect(onPage.found, where).toBe(1);
      expect(drawing.drawn, where).toBe(true);
      expect(drawing.around, where).toEqual(['UL', onPage.ruled ? ['class=rows'] : [], 1, 1]);
      expect(drawing.item!.markup, where).toBe(onPage.item!.markup);
      expect(drawing.item!.text, where).toBe(onPage.item!.text);
      // In a place of the same width, every part of the item is where the page has it. On the
      // page a card is as tall as the tallest card of its row, so the height of the item itself
      // is compared only where the page's list is not a grid.
      const off = apart(onPage.item!.boxes, drawing.item!.boxes, onPage.stretched ? ['0:3'] : []);
      expect(off.by, `${where}, box ${off.box}`).toBeLessThanOrEqual(1);
      expect(drawing.item!.boxes[0][3], where).toBeLessThanOrEqual(onPage.item!.boxes[0][3] + 1);
      compared += 1;
    }
    // The principal investigator is the one person of the sample content on no list.
    expect(compared).toBe(people.length - 1);
  }
});

test('in a narrow column of a wide page, a person is set as on a narrow screen', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  // The People page on a phone, and the admin page on a laptop with each drawing in a column as
  // wide as the phone's: an item sets itself by the room it has, not by the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  const shown = await shownOnPage(page, people);
  await page.setViewportSize({ width: 1280, height: 900 });
  const widths = Object.fromEntries(
    people.flatMap(({ id }, i) => (shown[i].item ? [[id, shown[i].item!.boxes[0][2]]] : [])),
  );
  const drawn = await drawnOnAdmin(page, people, widths);
  for (const [i, person] of people.entries()) {
    if (!headingOf(person)) continue;
    expect(drawn[i].item!.text, person.id).toBe(shown[i].item!.text);
    const off = apart(shown[i].item!.boxes, drawn[i].item!.boxes);
    expect(off.by, `${person.id}, box ${off.box}`).toBeLessThanOrEqual(1);
  }
});

test('a person who is not on the site yet is drawn with their name and no picture', async ({
  page,
}) => {
  const drawn = await drawnOnAdmin(page, [
    {
      id: 'ada-newcomer',
      entry: {
        name: 'Ada Newcomer',
        role: 'phd',
        status: 'current',
        year: 2031,
        focus: 'Guidance for physical tasks.',
      },
    },
    {
      id: 'ada-newcomer-phd',
      entry: {
        name: 'Ada Newcomer',
        role: 'phd',
        status: 'alumni',
        institution: 'buffalo',
        program: 'CSE',
        year: 2030,
        thesis: 'Seeing What a Person Is Doing',
        firstPosition: 'Research Scientist, A Laboratory',
      },
    },
    // What a form leaves empty arrives as "" or as nothing, and both mean "not given".
    {
      id: 'ada-newcomer-ms',
      entry: { name: ' Ada Newcomer ', role: 'ms', status: 'alumni', institution: '', year: 2029 },
    },
  ]);
  expect(drawn.map((drawing) => drawing.drawn)).toEqual([true, true, true]);
  await expect(page.locator('entry-drawing img')).toHaveCount(0);

  // A current Ph.D. student: a card, with initials where a portrait would be.
  const card = page.locator('entry-drawing[data-id="ada-newcomer"] li.member');
  await expect(card.locator('h4')).toHaveText('Ada Newcomer');
  await expect(card.locator('.portrait .initials')).toHaveText('AN');
  await expect(card.locator('.role')).toHaveText('Ph.D. student, degree expected 2031');
  await expect(card.locator('.focus')).toHaveText('Guidance for physical tasks.');
  // Set as on the People page: the square for the portrait, and the name beside it in blue.
  const square = (await card.locator('.portrait').boundingBox())!;
  expect([square.width, square.height]).toEqual([72, 72]);
  await expect(card.locator('h4')).toHaveCSS('color', 'rgb(0, 39, 76)');
  expect((await card.locator('h4').boundingBox())!.x).toBeGreaterThan(square.x + square.width);

  // An alumna with a Ph.D.: a row with the year and the school, the dissertation, the position.
  const row = page.locator('entry-drawing[data-id="ada-newcomer-phd"] li.thesis');
  await expect(row.locator('h4')).toHaveText('Ada Newcomer');
  await expect(row.locator('.thesis-when span')).toHaveText(['2030', 'Buffalo CSE']);
  await expect(row.locator('.thesis-title')).toHaveText('Seeing What a Person Is Doing');
  await expect(row.locator('.thesis-title')).toHaveCSS('font-style', 'italic');
  await expect(row.locator('dt')).toHaveText(['After the Ph.D.']);
  await expect(row.locator('dd')).toHaveText(['Research Scientist, A Laboratory']);

  // An alumna with a master's degree: a line, with the school the rules assume and the year.
  const line = page.locator('entry-drawing[data-id="ada-newcomer-ms"] li.person');
  await expect(line.locator('span')).toHaveText(['Ada Newcomer', 'Michigan, 2029']);
});

test('a person the site has a portrait of is drawn with it', async ({ page }) => {
  // The one portrait of the sample site, as the People page shows it.
  await page.goto(at('/people/'));
  const onPage = await page
    .getByRole('img', { name: 'Portrait of Jason J. Corso' })
    .getAttribute('src');
  // The build names every size of a picture after the file it was made from.
  const file = onPage!.match(/^(.*\/jason-corso\.[^_]+)_/)![1];

  await drawnOnAdmin(page, [
    { id: 'jason-corso', entry: { name: 'J. J. Corso', role: 'phd', status: 'current' } },
  ]);
  const portrait = page.locator('entry-drawing li.member .portrait img');
  await expect(portrait).toHaveCount(1);
  // The same picture, at the size of a card, described with the name the draft gives.
  await expect(portrait).toHaveAttribute('alt', 'Portrait of J. J. Corso');
  expect(await portrait.getAttribute('src')).toContain(`${file}_`);
  await expect(portrait).toHaveAttribute('sizes', '4.5rem');
  await portrait.scrollIntoViewIfNeeded();
  await expect
    .poll(() => portrait.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBeGreaterThan(0);
  const box = (await portrait.boundingBox())!;
  expect([box.width, box.height]).toEqual([72, 72]);
  await expect(page.locator('entry-drawing .initials')).toHaveCount(0);
});

test('what a draft says about a person is only ever shown as text', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const markup = '<img src=x onerror="window.reached = true"><b>Ada</b>';
  const hostile = {
    name: markup,
    focus: markup,
    affiliation: markup,
    thesis: markup,
    note: markup,
    firstPosition: markup,
    currentPosition: markup,
    program: markup,
    // The page shows no link for a person, whatever the address.
    url: 'javascript:window.reached = true',
  };
  const drawn = await drawnOnAdmin(page, [
    { id: 'card', entry: { ...hostile, role: 'phd', status: 'current' } },
    { id: 'row', entry: { ...hostile, role: 'phd', status: 'alumni' } },
    { id: 'line', entry: { ...hostile, role: 'collaborator', status: 'current' } },
    { id: 'degree', entry: { ...hostile, role: 'ms', status: 'alumni', year: 2030 } },
    // An id is the name of a file. It is looked up among the portraits, never written out.
    { id: '"] img, [x="', entry: { name: 'Ada Newcomer', role: 'phd', status: 'current' } },
  ]);
  expect(drawn.map((drawing) => drawing.drawn)).toEqual([true, true, true, true, true]);

  // The letters are shown as the letters they are, and make no element and no link.
  await expect(page.locator('entry-drawing :is(img, b, a, script)')).toHaveCount(0);
  await expect(page.locator('entry-drawing[data-id="card"] h4')).toHaveText(markup);
  await expect(page.locator('entry-drawing[data-id="card"] .focus')).toHaveText(markup);
  await expect(page.locator('entry-drawing[data-id="row"] h4')).toHaveText(markup);
  await expect(page.locator('entry-drawing[data-id="row"] .thesis-title')).toHaveText(markup);
  await expect(page.locator('entry-drawing[data-id="row"] dd')).toHaveText([markup, markup]);
  await expect(page.locator('entry-drawing[data-id="line"] span')).toHaveText([markup, markup]);
  await expect(page.locator('entry-drawing[data-id="degree"] span').first()).toHaveText(markup);
  expect(await page.evaluate(() => 'reached' in window)).toBe(false);
  expect(problems).toEqual([]);
});

test('a person the page could not show is not drawn, and nothing is thrown', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const cannot = [
    // No name, or none to speak of.
    { role: 'phd', status: 'current' },
    { name: '   ', role: 'phd', status: 'current' },
    { name: 42, role: 'phd', status: 'current' },
    { name: ['Ada', 'Newcomer'], role: 'phd', status: 'current' },
    // A role, a status or a school the content rules do not know.
    { name: 'Ada Newcomer', role: 'wizard', status: 'current' },
    { name: 'Ada Newcomer', status: 'current' },
    { name: 'Ada Newcomer', role: 'phd', status: 'retired' },
    { name: 'Ada Newcomer', role: 'phd' },
    { name: 'Ada Newcomer', role: 'phd', status: 'alumni', institution: 'elsewhere' },
    // Known to the rules, but on no list of the People page.
    { name: 'Ada Newcomer', role: 'pi', status: 'current' },
    { name: 'Ada Newcomer', role: 'ms', status: 'current' },
    { name: 'Ada Newcomer', role: 'collaborator', status: 'alumni' },
    { name: 'Ada Newcomer', role: 'postdoc', status: 'alumni' },
  ].map((entry, i) => ({ id: `cannot-${i}`, entry }));
  const drawn = await drawnOnAdmin(page, cannot);
  expect(drawn.map(({ id, drawn, html }) => ({ id, drawn, html }))).toEqual(
    cannot.map(({ id }) => ({ id, drawn: false, html: '' })),
  );
  expect(problems).toEqual([]);
});

test('no drawing of a person is wider than its place, on a phone or in a narrow column', async ({
  page,
}) => {
  const long = {
    id: 'long',
    entry: {
      name: 'Maximiliana Alexandrovna Featherstonehaugh-Cholmondeley',
      role: 'phd',
      institution: 'buffalo',
      program: 'Robotics',
      year: 2030,
      focus:
        'Assistive agents for physical tasks, and what they should say when a step goes wrong.',
      thesis:
        'Physically Grounded Guidance for Procedural Tasks from Egocentric Video and Language',
      note: 'Co-advised with a colleague in another department.',
      firstPosition: 'Postdoctoral Research Fellow, An Institute of Technology',
      currentPosition: 'Assistant Professor, A University of Considerable Length',
    },
  };
  const entries = [
    ...people,
    { id: 'long-card', entry: { ...long.entry, status: 'current' } },
    { id: 'long-row', entry: { ...long.entry, status: 'alumni' } },
    { id: 'long-line', entry: { ...long.entry, status: 'alumni', role: 'ms' } },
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
  expect(drawn.filter((drawing) => drawing.drawn).length).toBe(entries.length - 1);
  expect(await overhang()).toBeLessThanOrEqual(0.5);

  // A column 320 px wide on a laptop: the narrowest place a drawing is put in.
  await page.setViewportSize({ width: 1280, height: 900 });
  await drawnOnAdmin(page, entries, Object.fromEntries(entries.map(({ id }) => [id, 320])));
  expect(await overhang()).toBeLessThanOrEqual(0.5);
});
