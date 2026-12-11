import { expect, test, type Page } from '@playwright/test';
import { at } from './base-path';
import { draw, entriesOf, openAdmin } from './drawing';
import { apart, describer } from './drawn-as-shown';
import { unfold } from './helpers';

/**
 * The drawing of a research area (src/scripts/draw/kinds/areas.ts), held to the Research page:
 * every area of the sample content has to be drawn as the page sets its words.
 *
 * An area's section on the page holds more than the area's entry does, and the drawing shows
 * what the entry holds. What it leaves out, and what the comparison therefore sets aside on the
 * page, is this and nothing else:
 *
 * 1. The area's two pictures (`.area-figures`). They are cut from papers and chosen in
 *    src/lib/area-visuals.ts; the area's entry does not name them.
 * 2. The button that folds the section (`.fold-row`, under the area's sentence), and the class
 *    `fold-part` on the text it folds. A drawing is not folded.
 * 3. The class `area-grid--pictures`, which makes room for the pictures beside the words.
 * 4. The selected papers under the area. They stand outside the area's own element
 *    (`.area-grid`), and are publications, drawn by their own drawer.
 *
 * The comparison is made twice, with every folded section of the page opened first.
 *
 * As the page is: the area's name and sentence, and every part of its text, have to stand in
 * the drawing where they stand on the page, in a drawing as wide as the page's column of words.
 *
 * Then with 1 to 3 taken out of the page's own element, which leaves the element the drawing
 * is: the two have to agree in markup, in text and in the place of every part, the height of
 * the whole included. (tests/drawn-as-shown.ts says how each is read.)
 */

type Area = { id: string; entry: Record<string, unknown> };

const areas: Area[] = entriesOf('areas');
const releases = entriesOf('resources');

/** What the Research page shows of each area, as it is and without what a drawing leaves out. */
async function shownOnPage(page: Page, ids: string[]) {
  await page.goto(at('/research/'));
  await page.evaluate(() => document.fonts.ready);
  await unfold(page);
  return page.evaluate(
    ([describe, ids]) =>
      ids.map((id) => {
        const grids = document.querySelectorAll<HTMLElement>(`#${CSS.escape(id)} .area-grid`);
        if (grids.length !== 1) return undefined;
        const grid = grids[0];
        const head = grid.querySelector('.area-head')!;
        const body = grid.querySelector('.area-body')!;
        const pictures = grid.querySelectorAll(':scope > .area-figures');
        const buttons = head.querySelectorAll(':scope > .fold-row');

        // As the page is.
        const width = head.getBoundingClientRect().width;
        const asIs = { head: describe(head), body: describe(body) };
        const setAside = {
          pictures: pictures.length,
          buttons: buttons.length,
          grid: grid.className,
          body: body.className,
        };

        // Without what the drawing leaves out, in a column as wide as the words had.
        for (const part of [...pictures, ...buttons]) part.remove();
        grid.classList.remove('area-grid--pictures');
        body.classList.remove('fold-part');
        const column = document.createElement('div');
        column.style.width = `${width}px`;
        grid.replaceWith(column);
        column.append(grid);
        return { width, asIs, setAside, whole: describe(grid) };
      }),
    [await describer(page), ids] as const,
  );
}

/**
 * Has the admin page draw each area, in a place as wide as `widths` says (by id, in pixels;
 * the full width of the page where it says nothing), and describes what was drawn.
 */
async function drawnOnAdmin(page: Page, entries: Area[], widths: Record<string, number> = {}) {
  await openAdmin(page);
  const drawings = await draw(page, 'areas', entries);
  const parts = await page.evaluate(
    ([describe, widths]) =>
      [...document.querySelectorAll<HTMLElement>('main > entry-drawing[data-id]')].map(
        (drawing) => {
          drawing.style.display = 'block';
          const width = widths[drawing.dataset.id!];
          if (width) drawing.style.width = `${width}px`;
          const grid = drawing.querySelector(':scope > .area-grid:only-child');
          if (!grid) return undefined;
          return {
            whole: describe(grid),
            head: describe(grid.querySelector('.area-head')!),
            body: describe(grid.querySelector('.area-body')!),
          };
        },
      ),
    [await describer(page), widths] as const,
  );
  return drawings.map((drawing, i) => ({ ...drawing, parts: parts[i] }));
}

test('every area of the sample content is drawn as the Research page sets its words', async ({
  page,
  isMobile,
}) => {
  expect(areas.length).toBe(6);
  // An area with a list of releases of its own, and one that names its newest.
  expect(areas.some(({ entry }) => entry.releases)).toBe(true);
  expect(areas.some(({ entry }) => !entry.releases)).toBe(true);
  // A screen where the pictures stand beside the words, one where they stand between the name
  // and the text, and (on the phone) a narrow one.
  for (const width of isMobile ? [0] : [1280, 800]) {
    if (width) await page.setViewportSize({ width, height: 900 });
    const shown = await shownOnPage(
      page,
      areas.map(({ id }) => id),
    );
    const widths = Object.fromEntries(areas.map(({ id }, i) => [id, shown[i]?.width ?? 0]));
    const drawn = await drawnOnAdmin(page, areas, widths);

    for (const [i, area] of areas.entries()) {
      const where = `${area.id} at ${width || 'phone'}`;
      const onPage = shown[i]!;
      const drawing = drawn[i];
      expect(onPage, where).toBeDefined();
      expect(drawing.drawn, where).toBe(true);
      expect(drawing.parts, where).toBeDefined();

      // What was set aside is what the comment at the top lists, no more and no less.
      expect(onPage.setAside, where).toEqual({
        pictures: 1,
        buttons: 1,
        grid: 'area-grid area-grid--pictures',
        body: 'area-body fold-part',
      });

      // As the page is. The name and the sentence stand first in the head, before the button
      // (so the head's own height is not compared), and the text keeps every measure but its
      // own height, which the pictures beside it can stretch.
      const headOff = apart(onPage.asIs.head.boxes.slice(0, 3), drawing.parts!.head.boxes, ['0:3']);
      expect(headOff.by, `${where}, head as it is, box ${headOff.box}`).toBeLessThanOrEqual(1);
      const bodyOff = apart(onPage.asIs.body.boxes, drawing.parts!.body.boxes, ['0:3']);
      expect(bodyOff.by, `${where}, text as it is, box ${bodyOff.box}`).toBeLessThanOrEqual(1);
      expect(drawing.parts!.body.text, where).toBe(onPage.asIs.body.text);

      // Without what the drawing leaves out.
      expect(drawing.parts!.whole.markup, where).toBe(onPage.whole.markup);
      expect(drawing.parts!.whole.text, where).toBe(onPage.whole.text);
      const off = apart(onPage.whole.boxes, drawing.parts!.whole.boxes);
      expect(off.by, `${where}, box ${off.box}`).toBeLessThanOrEqual(1);
    }
  }
});

const area = {
  order: 7,
  title: 'Embodied Agents',
  short: 'Agents',
  summary: 'One sentence that says what the area is about.',
  body: ['The first paragraph.', '', 'The second paragraph.'],
  threads: ['A first thread', '  ', 'A second thread'],
};

test('an area that is not on the site yet is drawn in the form the page would give it', async ({
  page,
}) => {
  const drawn = await drawnOnAdmin(page, [
    // Releases it names itself: in its own order, and an id that names no release is passed over.
    { id: 'agents', entry: { ...area, releases: ['youcook2', 'not-a-release', '', 'a2d'] } },
    // No list, and no release tagged with an area by this name yet: no line of releases.
    { id: 'agents-without', entry: area },
    // No list, under the name of an area the site has: that area's five newest releases.
    { id: 'video', entry: area },
  ]);
  expect(drawn.map((drawing) => drawing.drawn)).toEqual([true, true, true]);

  const named = page.locator('entry-drawing[data-id="agents"]');
  await expect(named.locator('h2')).toHaveText('Embodied Agents');
  await expect(named.locator('h2')).toHaveCSS('color', 'rgb(0, 39, 76)');
  await expect(named.locator('.lead')).toHaveText('One sentence that says what the area is about.');
  await expect(named.locator('.prose p')).toHaveText([
    'The first paragraph.',
    'The second paragraph.',
  ]);
  await expect(named.locator('.threads li')).toHaveText(['A first thread', 'A second thread']);
  await expect(named.locator('.threads')).toHaveCSS('list-style-type', 'disc');
  await expect(named.locator('.releases')).toHaveText(
    'Code and data: YouCook2, A2D: Actor-Action Dataset',
  );
  await expect(named.locator('.releases a')).toHaveText(['YouCook2', 'A2D: Actor-Action Dataset']);
  expect(
    await named
      .locator('.releases a')
      .evaluateAll((links) => links.map((a) => a.getAttribute('href'))),
  ).toEqual([at('/resources/#youcook2'), at('/resources/#a2d')]);
  // Neither the pictures nor the button of the page's section: they are not the entry's.
  await expect(named.locator('.area-figures, .fold-row, button, img, video')).toHaveCount(0);

  await expect(page.locator('entry-drawing[data-id="agents-without"] .threads li')).toHaveCount(2);
  await expect(page.locator('entry-drawing[data-id="agents-without"] .releases')).toHaveCount(0);

  // The newest five of the releases whose first area is this one.
  const ofVideo = releases
    .filter(({ entry }) => (entry.topics as string[])[0] === 'video')
    .map(({ id }) => at(`/resources/#${id}`));
  expect(ofVideo.length).toBeGreaterThan(5);
  const linked = await page
    .locator('entry-drawing[data-id="video"] .releases a')
    .evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  expect(linked).toHaveLength(5);
  expect(new Set(linked).size).toBe(5);
  for (const address of linked) expect(ofVideo).toContain(address);
});

test('what a draft says about an area is only ever shown as text, and its only links are to releases of the site', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const markup = '<img src=x onerror="window.reached = true"><b>Ada</b>';
  const run = 'javascript:window.reached = true';
  const hostile = {
    order: 7,
    title: markup,
    short: markup,
    summary: markup,
    body: [markup, markup],
    threads: [markup],
  };
  const drawn = await drawnOnAdmin(page, [
    // Nothing a draft can write under `releases` becomes a link of its own making: a row there
    // is the id of a release, and one that names none is passed over.
    {
      id: markup,
      entry: { ...hostile, releases: [markup, run, 'https://example.com/', '#a2d', 'a2d"><b>'] },
    },
    // A release it does name is linked by the address the build gave it.
    { id: 'named', entry: { ...hostile, releases: [run, 'a2d'] } },
  ]);
  expect(drawn.map((drawing) => drawing.drawn)).toEqual([true, true]);

  // The letters are shown as the letters they are, and make no element.
  await expect(page.locator('entry-drawing :is(img, b, script)')).toHaveCount(0);
  for (const drawing of await page.locator('main > entry-drawing[data-id]').all()) {
    await expect(drawing.locator('h2')).toHaveText(markup);
    await expect(drawing.locator('.lead')).toHaveText(markup);
    await expect(drawing.locator('.prose p')).toHaveText([markup, markup]);
    await expect(drawing.locator('.threads li')).toHaveText([markup]);
  }
  const links = page.locator('entry-drawing a');
  await expect(links).toHaveCount(1);
  await expect(links).toHaveText('A2D: Actor-Action Dataset');
  await expect(links).toHaveAttribute('href', at('/resources/#a2d'));
  await expect(page.locator('entry-drawing[data-id="named"] .releases')).toHaveCount(1);
  await expect(page.locator('entry-drawing .releases')).toHaveCount(1);
  expect(await page.evaluate(() => 'reached' in window)).toBe(false);
  expect(problems).toEqual([]);
});

test('an area the page could not show is not drawn, and nothing is thrown', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const cannot = [
    // No name, or none to speak of.
    { ...area, title: undefined },
    { ...area, title: '  ' },
    { ...area, title: ['Embodied Agents'] },
    // No sentence.
    { ...area, summary: null },
    { ...area, summary: 7 },
    // No paragraph of text, or text that is not a list of paragraphs.
    { ...area, body: undefined },
    { ...area, body: [] },
    { ...area, body: ['', '  '] },
    { ...area, body: 'One paragraph, not in a list.' },
    // No thread.
    { ...area, threads: undefined },
    { ...area, threads: [null, ''] },
    { ...area, threads: { first: 'A thread' } },
  ].map((entry, i) => ({ id: `cannot-${i}`, entry }));
  const drawn = await drawnOnAdmin(page, cannot);
  expect(drawn.map(({ id, drawn, html }) => ({ id, drawn, html }))).toEqual(
    cannot.map(({ id }) => ({ id, drawn: false, html: '' })),
  );

  // Releases are not something an area has to have: a list of the wrong kind is no list.
  const still = await drawnOnAdmin(page, [
    { id: 'no-list', entry: { ...area, releases: 'a2d' } },
    { id: 'empty-list', entry: { ...area, releases: [] } },
  ]);
  expect(still.map((drawing) => drawing.drawn)).toEqual([true, true]);
  await expect(page.locator('entry-drawing .releases')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('no drawing of an area is wider than its place, on a phone or in a narrow column', async ({
  page,
}) => {
  const long = {
    ...area,
    title: 'Physically-Grounded Vision-Language-Action Models and Long-Horizon World Models',
    summary:
      'Perception, language and action for agents that work beside people on long, procedural, physically demanding tasks.',
    threads: ['Weakly supervised spatiotemporal localization of actors and actions in video'],
    releases: releases.map(({ id }) => id),
  };
  const entries = [...areas, { id: 'long', entry: long }];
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
  await expect(page.locator('entry-drawing[data-id="long"] .releases a')).toHaveCount(
    releases.length,
  );
  expect(await overhang()).toBeLessThanOrEqual(0.5);

  // A column 320 px wide on a laptop: the narrowest place a drawing is put in.
  await page.setViewportSize({ width: 1280, height: 900 });
  await drawnOnAdmin(page, entries, Object.fromEntries(entries.map(({ id }) => [id, 320])));
  expect(await overhang()).toBeLessThanOrEqual(0.5);
});
