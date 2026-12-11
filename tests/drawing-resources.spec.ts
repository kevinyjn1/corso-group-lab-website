import { expect, test, type Page } from '@playwright/test';
import { draw, entriesOf, openAdmin } from './drawing';
import {
  describeAll,
  expectSame,
  openPage,
  overflows,
  setWidths,
  withAttribute,
} from './drawing-as-page';

/**
 * The drawing of a dataset or a software release (src/scripts/draw/kinds/resources.ts) against
 * the Code & Data page: every release of the sample content has to be drawn as its card on the
 * page (src/components/ResourceGrid.astro). When the card's design changes and these fail, the
 * drawer is what has to follow.
 *
 * How the two are compared, and what may differ, is said in tests/drawing-as-page.ts. On top of
 * that list a drawing leaves out one attribute of the card itself, and nothing else:
 *
 * - id: a page can hold an id once, and a preview shows a release twice, as it is and as the
 *   draft has it. On the page the id is what a link from the Research page lands on.
 */
const PAGE_ONLY = ['id'];

const releases = entriesOf('resources');

const onPage = releases.map(({ id }) => ({ id, selector: `li.card${withAttribute('id', id)}` }));
const asDrawn = (entries: { id: string }[]) =>
  entries.map(({ id }) => ({
    id,
    selector: `entry-drawing${withAttribute('data-id', id)} li.card`,
  }));

/** A release the site does not have, with every field a card can show. */
const fresh = {
  id: 'a-dataset-only-in-a-draft',
  entry: {
    name: 'A Dataset That Is Only in a Draft',
    kind: 'dataset',
    year: 2027,
    summary: 'What the dataset holds and what it is for, in a sentence.',
    topics: ['video', 'health'],
    awards: ['Best Dataset Award, CTNYH 2027'],
    links: [
      { label: 'Project page', href: 'https://example.org/dataset' },
      { label: 'Code', href: 'https://github.com/example/dataset' },
    ],
  },
};

/** Draws entries on the admin page and returns the page's errors with what was drawn. */
async function drawn(page: Page, entries: { id: string; entry: unknown }[]) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('dialog', (dialog) => {
    problems.push(`a dialog opened: ${dialog.message()}`);
    void dialog.dismiss();
  });
  await openAdmin(page);
  return { drawings: await draw(page, 'resources', entries), problems };
}

test('every release of the sample content is drawn as the Code & Data page shows it', async ({
  page,
}) => {
  await openPage(page, '/resources/');
  const listed = await describeAll(page, onPage, PAGE_ONLY);
  expect(listed.length).toBeGreaterThan(20);
  // On the page the cards of a row are stretched to the height of the tallest. A card drawn
  // alone has no row, so it is measured against the page's card let go of its row: the test
  // sets a style on the card for that, after its markup was read, and leaves it aside here.
  await page.evaluate(() => {
    for (const card of document.querySelectorAll<HTMLElement>('li.card')) {
      card.style.alignSelf = 'start';
    }
  });
  const released = await describeAll(page, onPage, [...PAGE_ONLY, 'style']);
  const cards = listed.map((card, n) => ({ ...released[n], markup: card.markup }));

  await openAdmin(page);
  const drawings = await draw(page, 'resources', releases);
  expect(drawings.filter(({ drawn }) => !drawn).map(({ id }) => id)).toEqual([]);
  // A card is drawn in its grid, which gives it its lines above and on the left, but not in
  // the grid's rows of three (.fill-rows): alone, it has no row to fill.
  for (const { id, html } of drawings) {
    expect(html, id).toMatch(
      /^<div class="drawing" data-astro-cid-\w+=""><ul class="grid" data-astro-cid-\w+=""><li class="card" [^>]*>.*<\/li><\/ul><\/div>$/s,
    );
  }
  // Each drawing gets a column in which its card is as wide as on the page: the card's width
  // and the grid's line on its left. Then it has to come out the same.
  await setWidths(
    page,
    cards.map(({ id, width }) => ({ id, width: width + 1 })),
  );
  expectSame(await describeAll(page, asDrawn(releases)), cards);
});

test('a card drawn alone is as wide as its column, up to the widest card of the page', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  await page.setViewportSize({ width: 1280, height: 900 });
  // The widest card on a laptop: one of two that share a row.
  await openPage(page, '/resources/');
  const widest = await page
    .locator('li.card')
    .evaluateAll((cards) => Math.max(...cards.map((card) => card.getBoundingClientRect().width)));
  await openAdmin(page);
  await draw(page, 'resources', [fresh]);
  const width = () =>
    page.locator('entry-drawing li.card').evaluate((card) => card.getBoundingClientRect().width);

  for (const column of [300, 420, 560]) {
    await setWidths(page, [{ id: fresh.id, width: column }]);
    expect(await width(), `in a column ${column}px wide`).toBe(column - 1);
  }
  for (const column of [870, 1140]) {
    await setWidths(page, [{ id: fresh.id, width: column }]);
    expect(await width(), `in a column ${column}px wide`).toBeCloseTo(widest, 1);
  }
});

test('a release that is not on the site yet is drawn from its fields', async ({ page }) => {
  const { drawings, problems } = await drawn(page, [
    fresh,
    // The least a release can have, with what an editing form leaves in boxes not filled in.
    {
      id: 'the-least',
      entry: {
        name: 'The Least a Release Can Have',
        kind: 'software',
        year: 2027,
        summary: 'A sentence.',
        topics: ['learning'],
        awards: ['', '  '],
        links: [{ label: 'Code', href: 'https://github.com/example/least' }],
      },
    },
  ]);
  expect(drawings.map(({ drawn }) => drawn)).toEqual([true, true]);
  expect(problems).toEqual([]);

  const card = page.locator(`entry-drawing[data-id="${fresh.id}"] li.card`);
  await expect(card.locator('h3')).toHaveText(fresh.entry.name);
  await expect(card.locator('.facts li')).toHaveText(['2027', 'Video & Scenes', 'Health']);
  await expect(card.locator('.summary')).toHaveText(fresh.entry.summary);
  await expect(card.locator('.awards li')).toHaveText(fresh.entry.awards);
  await expect(card.locator('.card-links a')).toHaveText(['Project page', 'Code']);
  expect(
    await card
      .locator('.card-links a')
      .evaluateAll((links) =>
        links.map((a) => [a.getAttribute('href'), a.getAttribute('aria-label')]),
      ),
  ).toEqual([
    ['https://example.org/dataset', `Project page: ${fresh.entry.name}`],
    ['https://github.com/example/dataset', `Code: ${fresh.entry.name}`],
  ]);
  // It carries no id, so the same release can be drawn twice on one page.
  await expect(card).not.toHaveAttribute('id');
  // The page's styles reach it: a card with its lines, the links at its foot.
  await expect(card).toHaveCSS('display', 'flex');
  await expect(card).toHaveCSS('border-bottom-width', '1px');
  await expect(card.locator('xpath=..')).toHaveCSS('border-top-width', '1px');
  await expect(card.locator('.summary')).toHaveCSS('font-size', '15.2px');

  // Rows of awards left empty are dropped, and with no award there is no list of awards.
  const least = page.locator('entry-drawing[data-id="the-least"] li.card');
  await expect(least.locator('.awards')).toHaveCount(0);
  await expect(least.locator('.card-links a')).toHaveText(['Code']);
});

test('what a draft says is shown as the letters it is, and never read as markup', async ({
  page,
}) => {
  const markup = '<img src=x onerror="window.hit = true"><script>window.hit = true</script>';
  const { drawings, problems } = await drawn(page, [
    {
      id: 'markup',
      entry: {
        ...fresh.entry,
        name: markup,
        summary: markup,
        topics: [markup],
        awards: [markup],
        links: [{ label: markup, href: 'https://example.org/dataset' }],
      },
    },
  ]);
  expect(drawings[0].drawn).toBe(true);
  const card = page.locator('entry-drawing li.card');
  for (const part of ['h3', '.summary', '.facts li >> nth=1', '.awards li', '.card-links a']) {
    await expect(card.locator(part)).toHaveText(markup);
  }
  await expect(card.locator('.card-links a')).toHaveAttribute('aria-label', `${markup}: ${markup}`);
  // No element came of it: no picture, no script, and nothing ran.
  await expect(page.locator('entry-drawing :is(img, script)')).toHaveCount(0);
  expect(await page.evaluate(() => (window as { hit?: boolean }).hit)).toBeUndefined();
  expect(problems).toEqual([]);
});

test('a link that is not a web address is not drawn, so it cannot be followed', async ({
  page,
}) => {
  const bad = [
    { label: 'Run', href: 'javascript:window.hit = true' },
    { label: 'Run', href: ' JavaScript:window.hit = true' },
    { label: 'Data', href: 'data:text/html,<script>window.hit = true</script>' },
    { label: 'Words', href: 'not a link' },
    { label: '', href: 'https://example.org/no-label' },
    'javascript:window.hit = true',
    null,
  ];
  const { drawings, problems } = await drawn(page, [
    // Among links that can be followed, the others are left out.
    {
      id: 'some',
      entry: { ...fresh.entry, links: [bad[0], fresh.entry.links[0], ...bad.slice(1)] },
    },
    // With no link that can be followed there is no card: the page has none without a link.
    { id: 'none', entry: { ...fresh.entry, links: bad } },
    { id: 'not-a-list', entry: { ...fresh.entry, links: 'javascript:window.hit = true' } },
  ]);
  expect(drawings.map(({ id, drawn }) => [id, drawn])).toEqual([
    ['some', true],
    ['none', false],
    ['not-a-list', false],
  ]);
  const links = page.locator('entry-drawing a');
  await expect(links).toHaveText(['Project page']);
  await expect(links).toHaveAttribute('href', 'https://example.org/dataset');
  expect(problems).toEqual([]);
});

test('a release whose card cannot be drawn is left out, and nothing is thrown', async ({
  page,
}) => {
  const { name: _name, ...unnamed } = fresh.entry;
  const broken: [string, unknown][] = [
    ['no name', unnamed],
    ['an empty name', { ...fresh.entry, name: '   ' }],
    ['a name that is not text', { ...fresh.entry, name: 51 }],
    ['no kind', { ...fresh.entry, kind: null }],
    ['an unknown kind', { ...fresh.entry, kind: 'toString' }],
    ['no year', { ...fresh.entry, year: '' }],
    ['a year in words', { ...fresh.entry, year: 'next year' }],
    ['no summary', { ...fresh.entry, summary: undefined }],
    ['no research area', { ...fresh.entry, topics: [] }],
    ['no links', { ...fresh.entry, links: [] }],
    ['nothing at all', {}],
  ];
  const { drawings, problems } = await drawn(
    page,
    broken.map(([id, entry]) => ({ id, entry })),
  );
  expect(drawings).toEqual(broken.map(([id]) => ({ id, drawn: false, html: '' })));
  expect(problems).toEqual([]);
});

test('no drawing of a release runs off the side of a phone, or of a column 300 pixels wide', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  await page.setViewportSize({ width: 390, height: 844 });
  await openAdmin(page);
  const all = [...releases, fresh];
  const drawings = await draw(page, 'resources', all);
  expect(drawings.every(({ drawn }) => drawn)).toBe(true);
  expect(await overflows(page)).toEqual([]);

  // The narrowest column the preview has, on a phone and on a laptop.
  for (const screen of [390, 1280]) {
    await page.setViewportSize({ width: screen, height: 844 });
    await setWidths(
      page,
      all.map(({ id }) => ({ id, width: 300 })),
    );
    expect(await overflows(page), `in a column 300px wide on a screen ${screen}px wide`).toEqual(
      [],
    );
  }
});
