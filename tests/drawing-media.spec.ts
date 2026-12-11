import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
 * The drawing of a talk, an interview, an article or an essay
 * (src/scripts/draw/kinds/media.ts) against the Media page: every item of the sample content
 * has to be drawn as the page lists it under its kind. When the page's design changes and these
 * fail, the drawer is what has to follow.
 *
 * The page lists an item in one of two forms, and the drawing has to choose the same one: a
 * card with its picture for a video the site has a thumbnail for
 * (src/components/VideoCard.astro), a row for everything else (src/components/MediaRow.astro).
 *
 * How the two are compared, and what may differ, is said in tests/drawing-as-page.ts. A drawing
 * of this kind differs in nothing beyond that list: no attribute is left aside, and a card's
 * picture has to be the page's own, with the same addresses.
 */

const items = entriesOf('media');

/** The thumbnails the site has, each named after its video (src/lib/thumbnails.ts). */
const hasThumbnail = (youtubeId: unknown) =>
  typeof youtubeId === 'string' &&
  existsSync(fileURLToPath(new URL(`../src/assets/media/${youtubeId}.jpg`, import.meta.url)));

const isCard = ({ entry }: { entry: Record<string, unknown> }) =>
  entry.kind === 'video' && hasThumbnail(entry.youtubeId);
const cards = items.filter(isCard);
const rows = items.filter((item) => !isCard(item));

/**
 * An item on the Media page, found by where its title leads, in the list of its kind. The
 * Featured block above the lists shows a few items a second time and is passed over.
 */
const onPage = (list: typeof items) =>
  list.map((item) => {
    const link = `a${withAttribute('href', String(item.entry.url))}`;
    return {
      id: item.id,
      selector: isCard(item)
        ? `main section[id] ul.cards > li > article.video:has(h3 > ${link})`
        : `main section[id] ul.rows > li.row:has(> h3 > ${link})`,
    };
  });
const asDrawn = (list: typeof items) =>
  list.map((item) => ({
    id: item.id,
    selector: `entry-drawing${withAttribute('data-id', item.id)} ${isCard(item) ? 'article.video' : 'li.row'}`,
  }));

/** An item the site does not have, with every field a row can show. */
const fresh = {
  id: 'a-talk-only-in-a-draft',
  entry: {
    title: 'A Talk That Is Only in a Draft',
    kind: 'video',
    outlet: 'A Channel Not Yet Watched',
    date: '2027-03-09',
    url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
    // No thumbnail of this video is on the site.
    youtubeId: 'aaaaaaaaaaa',
    summary: 'What the talk is about, in a sentence.',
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
  return { drawings: await draw(page, 'media', entries), problems };
}

test('every item of the sample content is drawn as the Media page lists it: a card for a video with a thumbnail, a row for the rest', async ({
  page,
}) => {
  expect(cards.length).toBeGreaterThan(5);
  expect(rows.length).toBeGreaterThan(30);

  await openPage(page, '/media/');
  const listed = await describeAll(page, onPage(items));
  // The page shows every item once under its kind, in the form expected of it.
  expect(
    listed.filter(({ problem }) => problem).map(({ id, problem }) => `${id}: ${problem}`),
  ).toEqual([]);

  await openAdmin(page);
  const drawings = await draw(page, 'media', items);
  expect(drawings.filter(({ drawn }) => !drawn).map(({ id }) => id)).toEqual([]);
  // A row or a card is drawn in its list, as on the page, and the list in the box it is
  // measured against.
  for (const item of items) {
    const { html } = drawings.find(({ id }) => id === item.id)!;
    expect(html, item.id).toMatch(
      isCard(item)
        ? /^<div class="drawing" data-astro-cid-\w+=""><ul class="cards" data-astro-cid-\w+=""><li data-astro-cid-\w+=""><article class="video" [^>]*>.*<\/article><\/li><\/ul><\/div>$/s
        : /^<div class="drawing" data-astro-cid-\w+=""><ul class="rows"><li class="row" [^>]*>.*<\/li><\/ul><\/div>$/s,
    );
  }
  // Each drawing gets a column as wide as the page's list, and has to come out the same.
  await setWidths(
    page,
    listed.map(({ id, listWidth }) => ({ id, width: listWidth })),
  );
  expectSame(await describeAll(page, asDrawn(items)), listed);

  // A card shows the picture the page shows, and the picture loads.
  const pictures = page.locator('entry-drawing article.video img');
  await expect(pictures).toHaveCount(cards.length);
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
      .toBeGreaterThan(0);
  }
});

test('in a narrow column on a wide screen, a row is drawn as the page shows it on a narrow screen', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  // The page chooses a row's form by the width of the screen, a drawing by the width of its
  // column. The two have to agree: on a phone, on the widest screen where the page sets a row
  // in one column (48rem), and one pixel past it, where the place and the date stand beside
  // the title again.
  for (const screen of [390, 768, 769]) {
    await page.setViewportSize({ width: screen, height: 900 });
    await openPage(page, '/media/');
    const listed = await describeAll(page, onPage(rows));
    const columns = await page
      .locator('main section[id] ul.rows > li.row')
      .first()
      .evaluate((row) => getComputedStyle(row).gridTemplateColumns.split(' ').length);
    expect(columns, `columns of a row on a screen ${screen}px wide`).toBe(screen > 768 ? 2 : 1);

    await page.setViewportSize({ width: 1280, height: 900 });
    await openAdmin(page);
    await draw(page, 'media', rows);
    await setWidths(
      page,
      listed.map(({ id, listWidth }) => ({ id, width: listWidth })),
    );
    const drawings = await describeAll(page, asDrawn(rows));
    for (const [n, row] of listed.entries()) {
      expect(drawings[n].text, `${row.id} in a column ${row.listWidth}px wide`).toBe(row.text);
      expectSameLayout(drawings[n], row);
    }
  }
});

test('in a narrow column on a wide screen, a card is as wide as the page makes it on a narrow screen', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  const [card] = cards;
  // The page sets its cards three, two or one to a row by the width of the screen: two from
  // 62rem down, one from 40rem down. A drawing takes the same steps by the width of its column.
  for (const [screen, perRow] of [
    [1280, 3],
    [993, 3],
    [992, 2],
    [641, 2],
    [640, 1],
    [390, 1],
  ]) {
    await page.setViewportSize({ width: screen, height: 900 });
    await openPage(page, '/media/');
    const list = page.locator('main section[id] ul.cards');
    const width = await list.evaluate((ul) => ul.getBoundingClientRect().width);
    const count = (ul: Element) => getComputedStyle(ul).gridTemplateColumns.split(' ').length;
    expect(await list.evaluate(count), `cards to a row on a screen ${screen}px wide`).toBe(perRow);

    await page.setViewportSize({ width: 1280, height: 900 });
    await openAdmin(page);
    await draw(page, 'media', [card]);
    await setWidths(page, [{ id: card.id, width }]);
    expect(
      await page.locator('entry-drawing ul.cards').evaluate(count),
      `cards to a row in a column ${width}px wide`,
    ).toBe(perRow);
  }
});

test('an item that is not on the site yet is drawn from its fields, and a video without a thumbnail is a row', async ({
  page,
}) => {
  const { drawings, problems } = await drawn(page, [
    fresh,
    // The least an item can have, with what an editing form leaves in boxes not filled in.
    {
      id: 'the-least',
      entry: {
        title: 'The Least an Item Can Have',
        kind: 'press',
        outlet: 'A Paper',
        url: 'https://example.org/the-least',
        date: '',
        youtubeId: null,
        summary: '',
      },
    },
    // A date of each form the rules allow, however the file's reader took it.
    { id: 'a-year', entry: { ...fresh.entry, date: 2027 } },
    { id: 'a-month', entry: { ...fresh.entry, date: '2027-11' } },
    { id: 'no-such-month', entry: { ...fresh.entry, date: '2027-13' } },
    { id: 'not-a-date', entry: { ...fresh.entry, date: 'last spring' } },
  ]);
  expect(drawings.every(({ drawn }) => drawn)).toBe(true);
  expect(problems).toEqual([]);

  const row = page.locator(`entry-drawing[data-id="${fresh.id}"] li.row`);
  await expect(row.locator('h3 a')).toHaveText(fresh.entry.title);
  await expect(row.locator('h3 a')).toHaveAttribute('href', fresh.entry.url);
  await expect(row.locator('.outlet')).toHaveText(fresh.entry.outlet);
  await expect(row.locator('.when')).toHaveText('Mar 2027');
  await expect(row.locator('.summary')).toHaveText(fresh.entry.summary);
  // No card, no picture and no player: the site has no thumbnail of this video.
  await expect(page.locator('entry-drawing :is(article, img, button, iframe)')).toHaveCount(0);
  // The page's styles reach it: the title is set as on the Media page.
  await expect(row.locator('h3')).toHaveCSS('font-size', '18px');
  await expect(row.locator('h3')).toHaveCSS('font-weight', '700');
  await expect(row).toHaveCSS('display', 'grid');

  const least = page.locator('entry-drawing[data-id="the-least"] li.row');
  await expect(least.locator('.where')).toHaveText('A Paper');
  await expect(least.locator('.when, .sep, .summary')).toHaveCount(0);

  const when = (id: string) => page.locator(`entry-drawing[data-id="${id}"] .when`);
  await expect(when('a-year')).toHaveText('2027');
  await expect(when('a-month')).toHaveText('Nov 2027');
  await expect(when('no-such-month')).toHaveText('2027');
  await expect(when('not-a-date')).toHaveCount(0);
});

test('a video the site has a thumbnail for is drawn as a card, whatever the draft says about it, and plays in place', async ({
  page,
}) => {
  const requested: string[] = [];
  await page.route(/youtube/, (route) => {
    requested.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>player</title>' });
  });
  const [{ entry }] = cards;
  const { drawings, problems } = await drawn(page, [
    // A draft that rewrites a video the site has: the card says the new words.
    { id: 'rewritten', entry: { ...entry, title: 'A New Title', summary: 'A new sentence.' } },
    // The same video as a podcast: the page lists only videos as cards.
    { id: 'as-a-podcast', entry: { ...entry, kind: 'podcast' } },
  ]);
  expect(drawings.map(({ drawn }) => drawn)).toEqual([true, true]);

  const card = page.locator('entry-drawing[data-id="rewritten"] article.video');
  await expect(card.locator('h3 a')).toHaveText('A New Title');
  await expect(card.locator('.summary')).toHaveText('A new sentence.');
  await expect(card.locator('img')).toHaveAttribute('src', /\/_astro\/.+\.webp$/);
  await expect(page.locator('entry-drawing[data-id="as-a-podcast"] li.row')).toHaveCount(1);
  await expect(page.locator('entry-drawing[data-id="as-a-podcast"] article')).toHaveCount(0);

  // Nothing is asked of the video's host until the button is pressed.
  expect(requested).toEqual([]);
  await card.getByRole('button', { name: 'Play video: A New Title' }).click();
  await expect(card.locator('iframe')).toHaveAttribute(
    'src',
    `https://www.youtube-nocookie.com/embed/${String(entry.youtubeId)}?autoplay=1&rel=0`,
  );
  await expect(card.locator('iframe')).toHaveAttribute('title', 'A New Title');
  expect(problems).toEqual([]);
});

test('what a draft says is shown as the letters it is, and never read as markup', async ({
  page,
}) => {
  const markup = '<img src=x onerror="window.hit = true"><script>window.hit = true</script>';
  const [{ entry }] = cards;
  const { drawings, problems } = await drawn(page, [
    {
      id: 'a-row',
      entry: { ...fresh.entry, title: markup, outlet: markup, summary: markup },
    },
    { id: 'a-card', entry: { ...entry, title: markup, outlet: markup, summary: markup } },
  ]);
  expect(drawings.map(({ drawn }) => drawn)).toEqual([true, true]);
  for (const part of [
    '[data-id="a-row"] h3 a',
    '[data-id="a-row"] .outlet',
    '[data-id="a-row"] .summary',
    '[data-id="a-card"] h3 a',
    '[data-id="a-card"] .where > span >> nth=0',
    '[data-id="a-card"] .summary',
  ]) {
    await expect(page.locator(`entry-drawing${part}`)).toHaveText(markup);
  }
  await expect(page.locator('entry-drawing[data-id="a-card"] button')).toHaveAttribute(
    'aria-label',
    `Play video: ${markup}`,
  );
  // No element came of it: the one picture is the card's own thumbnail, and nothing ran.
  await expect(page.locator('entry-drawing[data-id="a-row"] :is(img, script)')).toHaveCount(0);
  await expect(page.locator('entry-drawing[data-id="a-card"] script')).toHaveCount(0);
  await expect(page.locator('entry-drawing[data-id="a-card"] img')).toHaveAttribute(
    'src',
    /\/_astro\/.+\.webp$/,
  );
  expect(await page.evaluate(() => (window as { hit?: boolean }).hit)).toBeUndefined();
  expect(problems).toEqual([]);
});

test('an item whose address is not a web address is not drawn, so it cannot be followed', async ({
  page,
}) => {
  const [{ entry }] = cards;
  const addresses = [
    'javascript:window.hit = true',
    ' JavaScript:window.hit = true',
    'data:text/html,<script>window.hit = true</script>',
    'not a link',
    '',
  ];
  const { drawings, problems } = await drawn(page, [
    ...addresses.map((url, n) => ({ id: `a-row-${n}`, entry: { ...fresh.entry, url } })),
    ...addresses.map((url, n) => ({ id: `a-card-${n}`, entry: { ...entry, url } })),
  ]);
  expect(drawings.map(({ drawn, html }) => [drawn, html])).toEqual(drawings.map(() => [false, '']));
  await expect(page.locator('entry-drawing a')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('an item that cannot be drawn is left out, and nothing is thrown', async ({ page }) => {
  const { title: _title, ...untitled } = fresh.entry;
  const broken: [string, unknown][] = [
    ['no title', untitled],
    ['an empty title', { ...fresh.entry, title: '   ' }],
    ['a title that is not text', { ...fresh.entry, title: { en: 'A title' } }],
    ['no outlet', { ...fresh.entry, outlet: null }],
    ['no address', { ...fresh.entry, url: undefined }],
    ['no kind', { ...fresh.entry, kind: '' }],
    ['an unknown kind', { ...fresh.entry, kind: 'toString' }],
    ['nothing at all', {}],
  ];
  const { drawings, problems } = await drawn(
    page,
    broken.map(([id, entry]) => ({ id, entry })),
  );
  expect(drawings).toEqual(broken.map(([id]) => ({ id, drawn: false, html: '' })));
  expect(problems).toEqual([]);
});

test('no drawing of an item runs off the side of a phone, or of a column 320 pixels wide', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  await page.setViewportSize({ width: 390, height: 844 });
  await openAdmin(page);
  const all = [...items, fresh];
  const drawings = await draw(page, 'media', all);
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
