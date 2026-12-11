import { expect, test, type Page } from '@playwright/test';
import { at } from './base-path';
import { colors, pages } from './helpers';

/**
 * The admin page (src/pages/admin.astro): what the website's automation has drafted and is
 * waiting for a person to approve, and a box to ask for a change in plain words.
 *
 * The page reads GitHub's public record of the content repository in the visitor's browser. No
 * test here reaches GitHub: each one answers in GitHub's place with a record of its own.
 */

test.use({ timezoneId: 'America/Detroit', locale: 'en-US' });

const NOW = new Date('2026-12-20T15:00:00Z');
const automation = { login: 'github-actions[bot]', type: 'Bot' };
const manager = { login: 'the-manager', type: 'User' };
const stranger = { login: 'a-stranger', type: 'User' };

/** One issue or pull request, as GitHub lists it. */
const entry = (number: number, title: string, more: Record<string, unknown> = {}) => ({
  number,
  title,
  state: 'open',
  created_at: '2026-12-11T00:21:39Z',
  comments: 0,
  labels: [],
  user: automation,
  author_association: 'CONTRIBUTOR',
  ...more,
});
const pull = { pull_request: { url: 'https://example.test/ignored' } };
const request = { labels: [{ name: 'request' }] };

/** What is open in the record these tests use. */
const open = [
  entry(12, 'Monthly review, January 2027: 3 entries to approve, 2 things to look at', {
    ...pull,
    created_at: '2027-01-01T09:20:00Z',
  }),
  entry(11, 'Request #10: Add the paper "A Paper on Video" (CVPR 2027)', pull),
  // Anyone on GitHub can open a pull request or an issue on a public repository.
  entry(13, 'Free followers <img src=x onerror="document.title=\'pwned\'">', {
    ...pull,
    user: stranger,
    author_association: 'NONE',
  }),
  entry(10, 'Add our CVPR paper', {
    ...request,
    user: manager,
    author_association: 'COLLABORATOR',
    comments: 1,
  }),
  entry(14, 'Make my name bigger', { ...request, user: stranger, author_association: 'NONE' }),
  entry(15, 'Also a stranger', { ...request, user: stranger, author_association: 'CONTRIBUTOR' }),
  entry(9, 'A change to the website could not be published'),
  entry(8, 'The photo on the People page is old', { user: manager, author_association: 'OWNER' }),
];
/** The newest of everything, open or not. */
const everything = [
  ...open,
  entry(5, 'Monthly review, December 2026: nothing to add, 7 things to look at', {
    state: 'closed',
    created_at: '2026-12-01T09:19:00Z',
  }),
];

/** Answers in GitHub's place, and notes what it was asked. */
async function github(page: Page, record: { open: unknown; all?: unknown; status?: number }) {
  const asked: string[] = [];
  await page.route('https://api.github.com/**', async (route) => {
    const url = new URL(route.request().url());
    asked.push(`${url.pathname}?${url.searchParams}`);
    const headers = { 'access-control-allow-origin': '*' };
    if (record.status) {
      return route.fulfill({ status: record.status, headers, json: { message: 'no' } });
    }
    const body = url.searchParams.get('state') === 'open' ? record.open : (record.all ?? []);
    await route.fulfill({ headers, json: body });
  });
  return asked;
}

const list = (page: Page, name: string) => page.locator(`[data-admin-list="${name}"]`);
const rows = (page: Page, name: string) => list(page, name).locator('li');
/** The sentences a list shows. Those for its other states are in the page, not shown. */
const said = (page: Page, name: string) => list(page, name).locator('p:visible');
/** Where each list is on GitHub, and how the page names it. */
const onGitHub = [
  ['proposals', 'pulls', 'The drafts waiting for approval are listed on GitHub.'],
  [
    'requests',
    'issues?q=is%3Aissue+is%3Aopen+label%3Arequest',
    'The open requests are listed on GitHub.',
  ],
  ['notes', 'issues', 'The open notes are listed on GitHub.'],
] as const;
const repository = (page: Page) => page.locator('[data-admin]').getAttribute('data-repo');

test('lists what is waiting: the drafts, the requests, and the notes, each with where it leads', async ({
  page,
}) => {
  await page.clock.install({ time: NOW });
  const asked = await github(page, { open, all: everything });
  await page.goto(at('/admin/'));

  const repo = await repository(page);
  expect(repo).toMatch(/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/);
  const site = `https://github.com/${repo}`;

  // Drafts waiting for approval: the pull requests, each leading to its own page on GitHub.
  const drafts = rows(page, 'proposals');
  await expect(drafts).toHaveCount(2);
  await expect(drafts.nth(0).locator('h3 a')).toHaveText(
    'Monthly review, January 2027: 3 entries to approve, 2 things to look at',
  );
  await expect(drafts.nth(0).locator('h3 a')).toHaveAttribute('href', `${site}/pull/12`);
  await expect(drafts.nth(0).locator('time')).toHaveText('January 1, 2027');
  await expect(drafts.nth(0).locator('.admin-note')).toHaveText('Drafted by the monthly review.');
  await expect(drafts.nth(1).locator('h3 a')).toHaveAttribute('href', `${site}/pull/11`);
  // A time is shown in the reader's own: the evening of December 10 in Michigan.
  await expect(drafts.nth(1).locator('time')).toHaveText('December 10, 2026');
  await expect(drafts.nth(1).locator('.admin-note')).toHaveText('Drafted from request 10.');

  // Requests in progress, with how far each has got.
  const requests = rows(page, 'requests');
  await expect(requests).toHaveCount(1);
  await expect(requests.locator('h3 a')).toHaveText('Add our CVPR paper');
  await expect(requests.locator('h3 a')).toHaveAttribute('href', `${site}/issues/10`);
  await expect(requests.locator('.admin-note')).toHaveText('Asked by the-manager. 1 reply.');

  // Notes: what is open and is neither.
  const notes = rows(page, 'notes');
  await expect(notes.locator('h3 a')).toHaveText([
    'A change to the website could not be published',
    'The photo on the People page is old',
  ]);
  await expect(notes.nth(0).locator('.admin-note')).toHaveText("From the website's automation.");
  await expect(notes.nth(1).locator('.admin-note')).toHaveText('From the-manager.');

  // The monthly review: when it runs next, and the last one, open or not.
  await expect(page.locator('[data-admin-next]')).toHaveText(
    'The next review runs on January 1, 2027.',
  );
  const last = page.locator('[data-admin-last]');
  await expect(last).toContainText('The last one, on January 1, 2027:');
  await expect(last.locator('a')).toHaveAttribute('href', `${site}/pull/12`);

  // GitHub was asked twice, for the public record of that repository and nothing else.
  expect(asked).toEqual([
    `/repos/${repo}/issues?state=open&per_page=100`,
    `/repos/${repo}/issues?state=all&per_page=50`,
  ]);
});

test('shows only what the group and its automation opened, and only ever as text', async ({
  page,
}) => {
  await github(page, { open, all: everything });
  await page.goto(at('/admin/'));
  await expect(rows(page, 'proposals')).toHaveCount(2);

  // What a stranger opened is counted and left on GitHub.
  const main = page.locator('main');
  await expect(main).not.toContainText('Free followers');
  await expect(main).not.toContainText('Make my name bigger');
  await expect(main).not.toContainText('Also a stranger');
  await expect(list(page, 'proposals').locator('[data-admin-others]')).toHaveText(
    '1 more was opened by people outside the group and can be read on GitHub.',
  );
  await expect(list(page, 'requests').locator('[data-admin-others]')).toContainText(
    '2 more were opened by people outside the group',
  );
  await expect(list(page, 'notes').locator('[data-admin-others]')).toBeHidden();

  // A title from someone in the group that holds markup is shown as the letters it is.
  await page.unrouteAll();
  const markup = '<img src=x onerror="document.title=\'pwned\'"><script>document.title=1</script>';
  await github(page, {
    open: [entry(20, markup, { ...pull, user: manager, author_association: 'MEMBER' })],
  });
  await page.reload();
  await expect(rows(page, 'proposals').locator('h3 a')).toHaveText(markup);
  await expect(page.locator('main img, main script')).toHaveCount(0);
  await expect(page).toHaveTitle('Website updates - Corso Group');
  // Every link in the lists leads to GitHub, to this repository.
  const repo = await repository(page);
  for (const link of await page.locator('[data-admin-list] a').all()) {
    expect(await link.getAttribute('href')).toMatch(
      new RegExp(`^https://github\\.com/${repo!.replace(/[.]/g, '\\.')}/`),
    );
  }
});

test('says so when nothing is waiting, and when GitHub does not answer', async ({ page }) => {
  await page.clock.install({ time: NOW });
  await github(page, { open: [], all: [] });
  await page.goto(at('/admin/'));
  await expect(said(page, 'proposals')).toHaveText(['Nothing is waiting for approval.']);
  await expect(said(page, 'requests')).toHaveText(['No request is in progress.']);
  await expect(said(page, 'notes')).toHaveText(['There is no note to read.']);
  // No review is on record, so only the next one is named.
  await expect(page.locator('[data-admin-next]')).toBeVisible();
  await expect(page.locator('[data-admin-last]')).toBeHidden();

  // GitHub allows a visitor 60 questions an hour. Past that, and when it cannot be reached, the
  // page says so and points to the lists on GitHub.
  for (const fault of ['refused', 'unreachable', 'nonsense'] as const) {
    await page.unrouteAll();
    if (fault === 'refused') await github(page, { open: [], status: 403 });
    if (fault === 'nonsense') await github(page, { open: { message: 'not a list' } });
    if (fault === 'unreachable') {
      await page.route('https://api.github.com/**', (route) => route.abort());
    }
    await page.reload();
    const repo = await repository(page);
    for (const [name, path, sentence] of onGitHub) {
      await expect(said(page, name), fault).toHaveText(['GitHub did not answer.', sentence]);
      await expect(list(page, name).locator('a:visible'), fault).toHaveAttribute(
        'href',
        `https://github.com/${repo}/${path}`,
      );
      await expect(rows(page, name), fault).toHaveCount(0);
    }
  }
});

test("the box turns a request in plain words into GitHub's own form, filled in", async ({
  page,
}) => {
  await github(page, { open: [], all: [] });
  await page.goto(at('/admin/'));
  const repo = await repository(page);
  const form = `https://github.com/${repo}/issues/new?template=request.md`;

  const box = page.getByLabel('What should change');
  const send = page.getByRole('link', { name: 'Continue on GitHub' });
  await expect(box).toBeVisible();
  // With nothing written, the link is GitHub's empty form. It opens beside this page.
  await expect(send).toHaveAttribute('href', form);
  await expect(send).toHaveAttribute('target', '_blank');
  await expect(send).toHaveAttribute('rel', 'noopener');
  await expect(page.locator('.ask-plain')).toBeHidden();

  // The words go to GitHub as written; the first line is the request's title.
  const words =
    'Jane Doe defended in May 2026.\nShe is now a research scientist at Example Labs & Co: 100% remote?';
  await box.fill(words);
  const filled = new URL((await send.getAttribute('href'))!);
  expect(`${filled.origin}${filled.pathname}`).toBe(`https://github.com/${repo}/issues/new`);
  expect([...filled.searchParams.keys()]).toEqual(['template', 'title', 'body']);
  expect(filled.searchParams.get('template')).toBe('request.md');
  expect(filled.searchParams.get('title')).toBe('Jane Doe defended in May 2026');
  expect(filled.searchParams.get('body')).toBe(words);

  // A long first line is cut at a word.
  await box.fill(
    'The code link on the 2018 paper on bimodal sparse coding by Kumar and others is dead, so remove it please',
  );
  const title = new URL((await send.getAttribute('href'))!).searchParams.get('title')!;
  expect(title).toBe('The code link on the 2018 paper on bimodal sparse coding by Kumar and...');
  expect(title.length).toBeLessThanOrEqual(73);

  // Cleared, it is the empty form again.
  await box.fill('   ');
  await expect(send).toHaveAttribute('href', form);
});

test('the admin page is not in the menu, is not linked from any page, and is hidden from search', async ({
  page,
}) => {
  for (const path of pages) {
    await page.goto(at(path));
    await expect(page.locator('a[href*="/admin"]'), path).toHaveCount(0);
  }
  await github(page, { open: [], all: [] });
  await page.goto(at('/admin/'));
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.locator('nav[aria-label="Primary"] [aria-current]')).toHaveCount(0);
});

test('only the admin page may ask GitHub anything, and it may ask for nothing else', async ({
  page,
}) => {
  const policy = () =>
    page.locator('meta[http-equiv="content-security-policy"]').getAttribute('content');
  const directive = (csp: string, name: string) =>
    csp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name} `));

  for (const path of pages) {
    await page.goto(at(path));
    const csp = (await policy())!;
    expect(directive(csp, 'connect-src'), path).toBe("connect-src 'self'");
    expect(csp, path).not.toContain('github');
  }

  await github(page, { open: [], all: [] });
  await page.goto(at('/admin/'));
  const csp = (await policy())!;
  expect(directive(csp, 'connect-src')).toBe("connect-src 'self' https://api.github.com");
  // Nothing else about the policy is wider here: no form, no outside script, style or picture.
  expect(directive(csp, 'form-action')).toBe("form-action 'none'");
  expect(directive(csp, 'default-src')).toBe("default-src 'self'");
  expect(csp.match(/github/g)).toHaveLength(1);
});

test('the admin page keeps the plain look and fits the screen', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  await github(page, { open, all: everything });
  await page.goto(at('/admin/'));
  await page.evaluate(() => document.fonts.ready);
  await expect(rows(page, 'proposals')).toHaveCount(2);

  await expect(page.locator('h1')).toHaveText('Website updates');
  await expect(page.locator('main h2')).toHaveText([
    'Waiting for approval',
    'Ask for a change',
    'Requests in progress',
    'Notes to read',
    'The monthly review',
    'Who can use this page',
  ]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);

  // One typeface, a white page, and links that are underlined.
  const look = await page.evaluate(() => ({
    page: getComputedStyle(document.body).backgroundColor,
    fonts: [
      ...new Set(
        [...document.querySelectorAll('main *')].map(
          (el) => getComputedStyle(el).fontFamily.split(',')[0],
        ),
      ),
    ],
    plainLinks: [...document.querySelectorAll('main a:not(.btn)')]
      .filter((a) => a.checkVisibility())
      .filter((a) => !getComputedStyle(a).textDecorationLine.includes('underline'))
      .map((a) => a.textContent),
  }));
  expect(look.page).toBe(colors.white);
  expect(look.fonts).toHaveLength(1);
  expect(look.fonts[0]).toContain('Open Sans');
  expect(look.plainLinks).toEqual([]);

  // Every row is set the same way: the date in one column, the title in the next.
  const lefts = await page
    .locator('.admin-row')
    .evaluateAll((all) =>
      all.map((row) => [
        Math.round(row.querySelector('time')!.getBoundingClientRect().left),
        Math.round(row.querySelector('h3')!.getBoundingClientRect().left),
      ]),
    );
  expect(new Set(lefts.map(([date]) => date)).size).toBe(1);
  expect(new Set(lefts.map(([, title]) => title)).size).toBe(1);
  expect(problems).toEqual([]);
});

test.describe('with JavaScript disabled, the admin page', () => {
  test.use({ javaScriptEnabled: false });

  test('points to the lists and the form on GitHub, and offers no box that could not work', async ({
    page,
  }) => {
    await page.goto(at('/admin/'));
    const repo = await repository(page);
    for (const [name, path, sentence] of onGitHub) {
      await expect(said(page, name)).toHaveText([sentence]);
      await expect(list(page, name).locator('a:visible')).toHaveAttribute(
        'href',
        `https://github.com/${repo}/${path}`,
      );
    }
    await expect(page.getByLabel('What should change')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Continue on GitHub' })).toBeHidden();
    await expect(page.getByRole('link', { name: 'Ask for a change on GitHub' })).toHaveAttribute(
      'href',
      `https://github.com/${repo}/issues/new?template=request.md`,
    );
    await expect(page.locator('[data-admin-next], [data-admin-last]')).toHaveCount(2);
    for (const line of await page.locator('[data-admin-next], [data-admin-last]').all()) {
      await expect(line).toBeHidden();
    }
  });
});
