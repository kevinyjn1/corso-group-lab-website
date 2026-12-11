import { expect, test, type Page } from '@playwright/test';
import { draw, entriesOf, openAdmin } from './drawing';
import {
  describeAll,
  expectSame,
  expectSameLayout,
  openPage,
  overflows,
  setWidths,
  withAttribute,
} from './drawing-as-page';

/**
 * The drawing of a paper (src/scripts/draw/kinds/publications.ts) against the Publications
 * page: every paper of the sample content has to be drawn as its row in the page's list
 * (src/components/PubItem.astro). When the row's design changes and these fail, the drawer is
 * what has to follow.
 *
 * How the two are compared, and what may differ, is said in tests/drawing-as-page.ts. On top of
 * that list a drawing leaves out six attributes of the row itself, and nothing else:
 *
 * - id: a page can hold an id once, and a preview shows a paper twice, as it is and as the
 *   draft has it.
 * - data-pub, data-year, data-type, data-topics and data-search: no style reads them. They are
 *   what the page's search box, its filters and its chart of years find rows by
 *   (src/scripts/publication-filter.ts), and a drawing stands in no such list.
 */
const PAGE_ONLY = ['id', 'data-pub', 'data-year', 'data-type', 'data-topics', 'data-search'];

const papers = entriesOf('publications');

const onPage = papers.map(({ id }) => ({ id, selector: `li${withAttribute('id', id)}` }));
const asDrawn = (entries: { id: string }[]) =>
  entries.map(({ id }) => ({
    id,
    selector: `entry-drawing${withAttribute('data-id', id)} li.pub`,
  }));

/** A paper the site does not have, with every field a row can show. */
const fresh = {
  id: 'doe2027drawing',
  entry: {
    title: 'A Paper That Is Only in a Draft',
    authors: ['J. Doe', 'J. J. Corso', 'R. Roe'],
    year: 2027,
    date: '2027-03',
    type: 'conference',
    venue: 'Conference on Things Not Yet Held',
    venueShort: 'CTNYH',
    note: 'Oral',
    topics: ['video', 'health'],
    // Written out of order: a row lists its links in the page's order, not the file's.
    links: {
      code: 'https://github.com/example/drawing',
      arxiv: 'https://arxiv.org/abs/2701.00001',
      pdf: 'https://example.org/drawing.pdf',
    },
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
  return { drawings: await draw(page, 'publications', entries), problems };
}

test('every paper of the sample content is drawn as the Publications page shows it', async ({
  page,
}) => {
  await openPage(page, '/publications/');
  const rows = await describeAll(page, onPage, PAGE_ONLY);
  expect(rows.length).toBeGreaterThan(200);

  await openAdmin(page);
  const drawings = await draw(page, 'publications', papers);
  expect(drawings.filter(({ drawn }) => !drawn).map(({ id }) => id)).toEqual([]);
  // A row is drawn in its list, as on the page, and the list in the box it is measured against.
  for (const { id, html } of drawings) {
    expect(html, id).toMatch(
      /^<div class="drawing" data-astro-cid-\w+=""><ul class="rows"><li class="pub" [^>]*>.*<\/li><\/ul><\/div>$/s,
    );
  }
  // Each drawing gets a column as wide as the page's list, and has to come out the same.
  await setWidths(
    page,
    rows.map(({ id, listWidth }) => ({ id, width: listWidth })),
  );
  expectSame(await describeAll(page, asDrawn(papers)), rows);
});

test('in a narrow column on a wide screen, a paper is drawn as the page shows it on a narrow screen', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  test.slow();
  // The page chooses a row's form by the width of the screen, a drawing by the width of its
  // column. The two have to agree: on a phone, on the widest screen where the page sets a row
  // in one column (52rem), and one pixel past it, where the row is in three columns again.
  for (const screen of [390, 832, 833]) {
    await page.setViewportSize({ width: screen, height: 900 });
    await openPage(page, '/publications/');
    const rows = await describeAll(page, onPage, PAGE_ONLY);
    const columns = await page
      .locator('[data-pub]')
      .first()
      .evaluate((row) => getComputedStyle(row).gridTemplateColumns.split(' ').length);
    expect(columns, `columns of a row on a screen ${screen}px wide`).toBe(screen > 832 ? 3 : 1);

    await page.setViewportSize({ width: 1280, height: 900 });
    await openAdmin(page);
    await draw(page, 'publications', papers);
    await setWidths(
      page,
      rows.map(({ id, listWidth }) => ({ id, width: listWidth })),
    );
    const drawings = await describeAll(page, asDrawn(papers));
    for (const [n, row] of rows.entries()) {
      expect(drawings[n].text, `${row.id} in a column ${row.listWidth}px wide`).toBe(row.text);
      expectSameLayout(drawings[n], row);
    }
  }
});

test('a paper that is not on the site yet is drawn from its fields', async ({ page }) => {
  const { drawings, problems } = await drawn(page, [
    fresh,
    // The least a paper can have: no abbreviation, no note, no links.
    {
      id: 'roe2027least',
      entry: {
        title: 'The Least a Paper Can Have',
        authors: ['R. Roe'],
        year: 2027,
        type: 'preprint',
        venue: 'arXiv preprint',
        topics: ['learning'],
        // What an editing form leaves in boxes that were not filled in.
        venueShort: '',
        note: null,
        links: null,
      },
    },
  ]);
  expect(drawings.map(({ id, drawn }) => [id, drawn])).toEqual([
    [fresh.id, true],
    ['roe2027least', true],
  ]);
  expect(problems).toEqual([]);

  const row = page.locator(`entry-drawing[data-id="${fresh.id}"] li.pub`);
  await expect(row.locator('h3.title')).toHaveText(fresh.entry.title);
  await expect(row.locator('.venue')).toHaveText('CTNYH');
  await expect(row.locator('.year')).toHaveText('2027');
  await expect(row.locator('.authors')).toHaveText('J. Doe, J. J. Corso, R. Roe');
  await expect(row.locator('.author.pi')).toHaveText('J. J. Corso');
  await expect(row.locator('.where')).toHaveText('Conference on Things Not Yet Held, Oral');
  await expect(row.locator('.topics li')).toHaveText(['Video & Scenes', 'Health']);
  // The links stand in the page's order, each under the page's name for it.
  await expect(row.locator('.links a')).toHaveText(['PDF', 'arXiv', 'Code']);
  expect(
    await row.locator('.links a').evaluateAll((links) => links.map((a) => a.getAttribute('href'))),
  ).toEqual([fresh.entry.links.pdf, fresh.entry.links.arxiv, fresh.entry.links.code]);
  // It carries no id, so the same paper can be drawn twice on one page.
  await expect(row).not.toHaveAttribute('id');
  // The page's styles reach it: the title is set as on the Publications page.
  await expect(row.locator('.title')).toHaveCSS('font-size', '18px');
  await expect(row.locator('.title')).toHaveCSS('font-weight', '600');
  await expect(row).toHaveCSS('display', 'grid');

  // A preprint with no note says where it is by its badge alone, and a paper with no links has
  // no list of links.
  const least = page.locator('entry-drawing[data-id="roe2027least"] li.pub');
  await expect(least.locator('.venue')).toHaveText('Preprint');
  await expect(least.locator('.where')).toHaveCount(0);
  await expect(least.locator('.links')).toHaveCount(0);
});

test('a paper with many authors names three and counts the rest, as its row on the page does', async ({
  page,
}) => {
  const many = Array.from({ length: 14 }, (_, n) => `A. Author${n + 1}`);
  many[9] = 'J. J. Corso';
  const { drawings } = await drawn(page, [
    { id: 'many2027', entry: { ...fresh.entry, authors: many } },
  ]);
  expect(drawings[0].drawn).toBe(true);
  const authors = page.locator('entry-drawing .authors');
  await expect(authors).toHaveText(
    'A. Author1, A. Author2, A. Author3, and 11 others, including J. J. Corso',
  );
  await expect(authors).toHaveAttribute('title', many.join(', '));
});

test('what a draft says is shown as the letters it is, and never read as markup', async ({
  page,
}) => {
  const markup = '<img src=x onerror="window.hit = true"><script>window.hit = true</script>';
  const { drawings, problems } = await drawn(page, [
    {
      id: 'markup2027',
      entry: {
        ...fresh.entry,
        title: markup,
        authors: [markup, 'R. Roe'],
        venue: markup,
        venueShort: markup,
        note: markup,
        topics: [markup, 'video'],
      },
    },
  ]);
  expect(drawings[0].drawn).toBe(true);
  const row = page.locator('entry-drawing li.pub');
  for (const part of ['.title', '.venue', '.author >> nth=0', '.note', '.topics li >> nth=0']) {
    await expect(row.locator(part)).toHaveText(markup);
  }
  // No element came of it: no picture, no script, and nothing ran.
  await expect(page.locator('entry-drawing :is(img, script)')).toHaveCount(0);
  expect(await page.evaluate(() => (window as { hit?: boolean }).hit)).toBeUndefined();
  expect(problems).toEqual([]);
});

test('a link that is not a web address is not drawn, so it cannot be followed', async ({
  page,
}) => {
  const { drawings, problems } = await drawn(page, [
    {
      id: 'links2027',
      entry: {
        ...fresh.entry,
        links: {
          pdf: 'javascript:window.hit = true',
          arxiv: ' JavaScript:window.hit = true',
          doi: 'data:text/html,<script>window.hit = true</script>',
          code: 'https://github.com/example/drawing',
          project: 'not a link',
          video: 42,
        },
      },
    },
    // A list where the links should be: none of it is taken for a link.
    { id: 'links2027list', entry: { ...fresh.entry, links: ['javascript:window.hit = true'] } },
  ]);
  expect(drawings.map(({ drawn }) => drawn)).toEqual([true, true]);
  const links = page.locator('entry-drawing[data-id="links2027"] a');
  await expect(links).toHaveText(['Code']);
  await expect(links).toHaveAttribute('href', 'https://github.com/example/drawing');
  await expect(page.locator('entry-drawing[data-id="links2027list"] a')).toHaveCount(0);
  expect(
    await page
      .locator('entry-drawing a')
      .evaluateAll((all) => all.map((a) => new URL((a as HTMLAnchorElement).href).protocol)),
  ).toEqual(['https:']);
  expect(problems).toEqual([]);
});

test('a paper whose row cannot be drawn is left out, and nothing is thrown', async ({ page }) => {
  const { title: _title, ...untitled } = fresh.entry;
  const broken: [string, unknown][] = [
    ['no title', untitled],
    ['an empty title', { ...fresh.entry, title: '   ' }],
    ['a title that is not text', { ...fresh.entry, title: ['A', 'B'] }],
    ['no authors', { ...fresh.entry, authors: [] }],
    ['authors that are not a list', { ...fresh.entry, authors: 'J. Doe' }],
    ['no year', { ...fresh.entry, year: undefined }],
    ['a year in words', { ...fresh.entry, year: 'next year' }],
    ['a year out of range', { ...fresh.entry, year: 1066 }],
    ['an unknown kind of paper', { ...fresh.entry, type: 'toString' }],
    ['no venue', { ...fresh.entry, venue: null }],
    ['no research area', { ...fresh.entry, topics: [] }],
    ['nothing at all', {}],
  ];
  const { drawings, problems } = await drawn(
    page,
    broken.map(([id, entry]) => ({ id, entry })),
  );
  expect(drawings).toEqual(broken.map(([id]) => ({ id, drawn: false, html: '' })));
  expect(problems).toEqual([]);
});

test('no drawing of a paper runs off the side of a phone, or of a column 320 pixels wide', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  await page.setViewportSize({ width: 390, height: 844 });
  await openAdmin(page);
  const all = [...papers, fresh];
  const drawings = await draw(page, 'publications', all);
  expect(drawings.every(({ drawn }) => drawn)).toBe(true);
  expect(await overflows(page)).toEqual([]);

  // The narrowest column a preview may have, on a phone and on a laptop.
  for (const screen of [390, 1280]) {
    await page.setViewportSize({ width: screen, height: 844 });
    await setWidths(
      page,
      all.map(({ id }) => ({ id, width: 320 })),
    );
    expect(await overflows(page), `in a column 320px wide on a screen ${screen}px wide`).toEqual(
      [],
    );
  }
});
