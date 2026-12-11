import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { at } from './base-path';
import { colors, pages } from './helpers';

/**
 * The admin page (src/pages/admin.astro): when the monthly review last ran and how it looks, what
 * the website's automation has drafted and is waiting for a person to approve, and a box to ask
 * for a change in plain words.
 *
 * The page reads GitHub's public record of the content repository in the visitor's browser. No
 * test here reaches GitHub: each one answers in GitHub's place with a record of its own.
 */

test.use({ timezoneId: 'America/Detroit', locale: 'en-US' });

const NOW = new Date('2027-01-10T15:00:00Z');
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

/** One run of the monthly review, as GitHub lists the runs of its workflow. It takes four minutes. */
const run = (id: number, started: string, more: Record<string, unknown> = {}) => ({
  id,
  name: 'Monthly review',
  display_title: 'Monthly review',
  event: 'schedule',
  status: 'completed',
  conclusion: 'success',
  created_at: started,
  run_started_at: started,
  updated_at: new Date(Date.parse(started) + 4 * 60_000).toISOString(),
  html_url: 'https://example.test/ignored',
  ...more,
});
/** A run that has not ended. */
const underWay = { status: 'in_progress', conclusion: null };
/** The reviews of the two months: each opened its report, above, three minutes in. */
const runs = [run(302, '2027-01-01T09:17:20Z'), run(301, '2026-12-01T09:17:05Z')];

/** What GitHub is to answer in a test. A test may change it between two questions. */
interface Answers {
  open: unknown;
  all?: unknown;
  /** The runs of the monthly review, newest first: a list, or what to answer the nth time. */
  runs?: unknown[] | ((nth: number) => unknown[]);
  /** Every question is refused with this status. */
  status?: number;
  /** The status one question is refused with, if it is to be. */
  refuse?: (question: string) => number | undefined;
  /** The headers of a refusal: how GitHub says that the hour's questions are used up. */
  limit?: Record<string, string>;
  /** No question is answered before this is. */
  hold?: Promise<void>;
  /** The files each draft changes, by the draft's number. */
  files?: Record<string, unknown>;
  /** A file's whole text, by the name GitHub gives that version of it. */
  blobs?: Record<string, string>;
  /** What became of each draft, by its number. */
  pulls?: Record<string, unknown>;
}

/** Answers in GitHub's place, and notes what it was asked. */
async function github(page: Page, record: Answers) {
  const asked: string[] = [];
  let aboutRuns = 0;
  await page.route('https://api.github.com/**', async (route) => {
    const url = new URL(route.request().url());
    const question = `${url.pathname}?${url.searchParams}`;
    asked.push(question);
    await record.hold;
    const headers = { 'access-control-allow-origin': '*' };
    const no = (status: number) =>
      route.fulfill({
        status,
        // A page may read only the headers GitHub names for it.
        headers: {
          ...headers,
          ...record.limit,
          'access-control-expose-headers': Object.keys(record.limit ?? {}).join(', '),
        },
        json: { message: 'no' },
      });
    const refused = record.status ?? record.refuse?.(question);
    if (refused) return no(refused);
    const [kind, ...rest] = url.pathname.split('/').slice(4);
    if (kind === 'actions' && rest.join('/') === 'workflows/monthly-review.yml/runs') {
      const listed = typeof record.runs === 'function' ? record.runs(aboutRuns) : record.runs;
      aboutRuns += 1;
      return route.fulfill({
        headers,
        json: { total_count: listed?.length ?? 0, workflow_runs: listed ?? [] },
      });
    }
    if (kind === 'issues') {
      const body = url.searchParams.get('state') === 'open' ? record.open : (record.all ?? []);
      return route.fulfill({ headers, json: body });
    }
    if (kind === 'pulls' && rest[1] === 'files') {
      const files = record.files?.[rest[0]];
      return files ? route.fulfill({ headers, json: files }) : no(404);
    }
    if (kind === 'pulls' && rest.length === 1) {
      return route.fulfill({ headers, json: record.pulls?.[rest[0]] ?? { state: 'open' } });
    }
    if (kind === 'git' && rest[0] === 'blobs' && record.blobs?.[rest[1]] !== undefined) {
      return route.fulfill({ headers, contentType: 'text/plain', body: record.blobs[rest[1]] });
    }
    return no(404);
  });
  return asked;
}

const list = (page: Page, name: string) => page.locator(`[data-admin-list="${name}"]`);
const rows = (page: Page, name: string) => list(page, name).locator('> ul > li');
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
/** The questions about the runs of the monthly review, among those that were asked. */
const aboutRuns = (asked: string[]) => asked.filter((question) => question.includes('/actions/'));
/** The line under the page's introduction that says when GitHub was read. */
const stamp = (page: Page) => page.locator('[data-admin-read]');
const again = (page: Page) => page.getByRole('button', { name: 'Check again' });
/** Coming back to the page from another tab. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));

test('lists what is waiting: the drafts, the requests, and the notes, each with where it leads', async ({
  page,
}) => {
  await page.clock.install({ time: NOW });
  const asked = await github(page, { open, all: everything, runs });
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

  // The monthly review: the last one with what it found, and when it runs next.
  const last = page.locator('[data-admin-last]');
  await expect(last).toHaveText(
    'Last review: January 1, 2027. 3 entries to approve, 2 things to look at.',
  );
  await expect(last.locator('a')).toHaveText('3 entries to approve, 2 things to look at');
  await expect(last.locator('a')).toHaveAttribute('href', `${site}/pull/12`);
  await expect(page.locator('[data-admin-next]')).toHaveText('Next review: February 1, 2027.');
  await expect(page.locator('[data-admin-running]')).toBeHidden();
  // And when all of it was read, in the reader's own time.
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:00 AM.');

  // GitHub was asked three times, for the public record of that repository and nothing else.
  expect([...asked].sort()).toEqual([
    `/repos/${repo}/actions/workflows/monthly-review.yml/runs?per_page=10`,
    `/repos/${repo}/issues?state=all&per_page=50`,
    `/repos/${repo}/issues?state=open&per_page=100`,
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
  await expect(page.locator('[data-admin-running]')).toBeHidden();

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
    // Nothing is said of a review that could not be read, and the next one is still named.
    await expect(stamp(page), fault).toHaveText('GitHub did not answer.');
    await expect(page.locator('[data-admin-last]'), fault).toBeHidden();
    await expect(page.locator('[data-admin-next]'), fault).toBeVisible();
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
  await github(page, { open, all: everything, runs });
  await page.goto(at('/admin/'));
  await page.evaluate(() => document.fonts.ready);
  await expect(rows(page, 'proposals')).toHaveCount(2);
  await expect(page.locator('[data-admin-last]')).toBeVisible();

  await expect(page.locator('h1')).toHaveText('Website updates');
  await expect(page.locator('main h2')).toHaveText([
    'The monthly review',
    'Waiting for approval',
    'Ask for a change',
    'Requests in progress',
    'Notes to read',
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
  // What the review looks for is set on the same two columns, and all of it is in view.
  const looks = await page
    .locator('.looks > div')
    .evaluateAll((all) =>
      all.map((row) => [
        Math.round(row.querySelector('dt')!.getBoundingClientRect().left),
        Math.round(row.querySelector('dd')!.getBoundingClientRect().left),
      ]),
    );
  expect(looks).toHaveLength(4);
  for (const columns of looks) expect(columns).toEqual(lefts[0]);
  // The button to ask again and the line beside it stand on one line where there is room.
  const [button, line] = await Promise.all([again(page).boundingBox(), stamp(page).boundingBox()]);
  if (page.viewportSize()!.width > 700) {
    expect(Math.abs(button!.y + button!.height / 2 - (line!.y + line!.height / 2))).toBeLessThan(2);
  }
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
    // Nothing is said of the review's runs, which only a script can read, and no button offers
    // to ask again. The review can still be started, and how it looks is still said.
    const lines = page.locator('[data-admin-running], [data-admin-last], [data-admin-next]');
    await expect(lines).toHaveCount(3);
    for (const line of await lines.all()) await expect(line).toBeHidden();
    await expect(again(page)).toBeHidden();
    await expect(stamp(page)).toBeHidden();
    await expect(page.getByRole('link', { name: 'Run the review now' })).toHaveAttribute(
      'href',
      `https://github.com/${repo}/actions/workflows/monthly-review.yml`,
    );
    await expect(page.locator('.looks dt')).toHaveText([
      'Papers',
      'Talks and articles',
      'Links',
      'Entries that may be out of date',
    ]);
    await expect(page.locator('.access')).toContainText('Anyone can read this page');
    await expect(page.locator('main h2')).toHaveCount(5);
  });
});

/*
 * A draft's buttons: Preview, Approve and Decline.
 */

const SAMPLE = new URL('../sample-content/', import.meta.url);
const sample = (file: string) => readFileSync(new URL(file, SAMPLE), 'utf8');

/** A new file, as GitHub lists it among a draft's files: its patch is the whole file. */
function added(filename: string, text: string) {
  const lines = text.replace(/\n$/, '').split('\n');
  return {
    filename,
    status: 'added',
    sha: 'a'.repeat(40),
    patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join('\n')}`,
  };
}

/** A removed file: its patch is the whole file as it was. */
function removed(filename: string, text: string) {
  const lines = text.replace(/\n$/, '').split('\n');
  return {
    filename,
    status: 'removed',
    sha: 'b'.repeat(40),
    patch: `@@ -1,${lines.length} +0,0 @@\n${lines.map((line) => `-${line}`).join('\n')}`,
  };
}

/** A paper of the sample content, proposed as if the site did not list it yet. */
const PAPER = 'publications/fan2026reswam.yaml';

/** A person as their entry is after a draft, and the draft's change to it, in two places. */
const PERSON = 'people/pat-example.yaml';
const personAfter = `name: Pat Example
role: phd
status: alumni
program: ROB
year: 2026
focus: Video understanding
thesis: On Things
firstPosition: Example Labs
url: https://example.org/pat
`;
const personPatch = `@@ -2,3 +2,3 @@
 role: phd
-status: current
+status: alumni
 program: ROB
@@ -5,4 +5,5 @@
-year: 2027
+year: 2026
 focus: Video understanding
+thesis: On Things
+firstPosition: Example Labs
 url: https://example.org/pat
-note: A note
\\ No newline at end of file`;

/** The descriptions the two workflows write, with what they say about each entry. */
const reviewBody = `Nothing in it is published until a person approves it.

## Proposed entries (2)

Each is in "Files changed". Read it against its source before approving.

- **New paper:** A paper \\(new\\) (\`${PAPER}\`)  
  Source: [arxiv.org](https://arxiv.org/abs/2601.00001)  
  The model's reason: One of its authors is J. J. Corso, and the site does not list it \\(yet\\).  
  The venue: Not one the site already names. It is the source's name for it with words left out. In full: "2026 Conference on Examples \\(CE\\)".
- **New paper:** Another (\`publications/untitled-paper.yaml\`)  
  Source: not given. Check this entry with extra care.

## To accept
`;
const requestBody = `## Changes to approve (1)

- **Changed entry:** \`${PERSON}\` - Pat Example  
  Changed: \`status\`, \`year\`.  
  The model's reason: The request says Pat defended in May 2026 <b>and left</b>.

Closes #10
`;

const drafts = [
  entry(12, 'Monthly review, January 2027: 2 entries to approve', { ...pull, body: reviewBody }),
  entry(11, 'Request #10: Pat Example defended', { ...pull, body: requestBody }),
];
const draftFiles = {
  12: [
    added(PAPER, sample(PAPER)),
    // An entry its page could not draw: it has no title.
    added('publications/untitled-paper.yaml', 'venue: Example Conference\nyear: 2027\n'),
  ],
  11: [{ filename: PERSON, status: 'modified', sha: 'c'.repeat(40), patch: personPatch }],
};
const draftBlobs = { ['c'.repeat(40)]: personAfter };

const draft = (page: Page, number: number) => page.locator(`[data-admin-draft="${number}"]`);
const panel = (page: Page, number: number) => draft(page, number).locator('[data-admin-panel]');

test('Preview shows what a draft would add, with the reason and the source of each entry', async ({
  page,
}) => {
  const asked = await github(page, { open: drafts, files: draftFiles, blobs: draftBlobs });
  await page.goto(at('/admin/'));
  const repo = await repository(page);
  const review = draft(page, 12);
  const button = review.getByRole('button', { name: 'Preview' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toHaveAttribute('aria-controls', 'preview-of-12');
  await expect(panel(page, 12)).toHaveId('preview-of-12');
  await expect(panel(page, 12)).toBeHidden();
  // Nothing about a draft's files is asked until its preview is.
  expect(asked.filter((question) => question.includes('/pulls/'))).toEqual([]);

  await button.click();
  await expect(review.getByRole('button', { name: 'Hide preview' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  const shown = panel(page, 12);
  await expect(shown.locator('.group-name')).toHaveText([
    '2 new papers for the Publications page.',
  ]);
  const entries = shown.locator('.entry');
  await expect(entries).toHaveCount(2);

  const paper = entries.nth(0);
  // What the review wrote about it: where it was found, and why.
  await expect(paper.locator('.entry-why')).toHaveText(
    "The AI model's reason: One of its authors is J. J. Corso, and the site does not list it (yet).",
  );
  // A venue that is new to the site comes with the review's line about it.
  await expect(paper.locator('.entry-note')).toHaveText(
    'The venue: Not one the site already names. It is the source\'s name for it with words left out. In full: "2026 Conference on Examples (CE)".',
  );
  const source = paper.locator('.entry-links a').first();
  await expect(source).toHaveText('arxiv.org');
  await expect(source).toHaveAttribute('href', 'https://arxiv.org/abs/2601.00001');
  // And its own place on the draft's "Files changed" page on GitHub.
  await expect(
    paper.getByRole('link', { name: 'Read or correct this entry on GitHub' }),
  ).toHaveAttribute(
    'href',
    new RegExp(`^https://github\\.com/${repo}/pull/12/files#diff-[0-9a-f]{64}$`),
  );

  // An entry its page could not draw is said field by field, under the name of its file.
  const untitled = entries.nth(1);
  await expect(untitled.locator('.entry-title')).toHaveText('untitled-paper');
  await expect(untitled.locator('entry-drawing')).toHaveCount(0);
  await expect(untitled.locator('.fields tbody tr')).toHaveText([
    /^\s*Venue\s*Example Conference\s*$/,
    /^\s*Year\s*2027\s*$/,
  ]);
  await expect(untitled.locator('.entry-note')).toHaveText(
    'No source was given for this entry. Check it with extra care.',
  );

  // Folded and opened again, it is not asked for twice.
  await review.getByRole('button', { name: 'Hide preview' }).click();
  await expect(shown).toBeHidden();
  await review.getByRole('button', { name: 'Preview' }).click();
  await expect(entries).toHaveCount(2);
  expect(asked.filter((question) => question.includes('/pulls/'))).toEqual([
    `/repos/${repo}/pulls/12/files?per_page=100`,
  ]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
});

test('Preview shows a change field by field, and the entry as its page shows it now and would', async ({
  page,
}) => {
  await github(page, { open: drafts, files: draftFiles, blobs: draftBlobs });
  await page.goto(at('/admin/'));
  await draft(page, 11).getByRole('button', { name: 'Preview' }).click();
  const shown = panel(page, 11);

  await expect(shown.locator('.group-name')).toHaveText([
    'A change to a person on the People page.',
  ]);
  await expect(shown.locator('.entry-title')).toHaveText('Pat Example');
  // Only what changes, worked out from the entry after the change and the change itself.
  await expect(shown.locator('.fields thead th')).toHaveText(['Field', 'Now', 'After approval']);
  const cells = await shown
    .locator('.fields tbody tr')
    .evaluateAll((rows) =>
      rows.map((row) => [...row.children].map((cell) => cell.textContent!.trim())),
    );
  expect(cells).toEqual([
    ['Status', 'current', 'alumni'],
    ['Year', '2027', '2026'],
    ['Note', 'A note', 'Removed'],
    ['Thesis', 'Not given', 'On Things'],
    ['First position', 'Not given', 'Example Labs'],
  ]);
  // And as the People page shows them: a student's card now, a graduate's row after approval.
  await expect(shown.locator('.picture-name')).toHaveText(['Now on the site', 'After approval']);
  const [now, then] = await shown.locator('entry-drawing').all();
  await expect(now.locator('.member')).toContainText('Pat Example');
  await expect(now.locator('.member')).toContainText('Ph.D. student, degree expected 2027');
  await expect(then.locator('.thesis')).toContainText('Pat Example');
  await expect(then.locator('.thesis')).toContainText('On Things');
  await expect(then.locator('.thesis')).toContainText('Example Labs');
  // Markup in what the model wrote is shown as the letters it is.
  await expect(shown.locator('.entry-why')).toHaveText(
    "The AI model's reason: The request says Pat defended in May 2026 <b>and left</b>.",
  );
  await expect(shown.locator('.entry-why b')).toHaveCount(0);
});

test('a preview says what it could not read, and never takes a draft at its word', async ({
  page,
}) => {
  const record: Answers = {
    open: [
      entry(30, 'A draft of odd files', { ...pull, user: manager, author_association: 'OWNER' }),
    ],
    files: {
      30: [
        added(
          'people/mallory.yaml',
          'name: <img src=x onerror="document.title=\'pwned\'">\nrole: phd\nstatus: current\n',
        ),
        added('publications/broken.yaml', 'title: [unclosed\n  - nonsense: {\n'),
        removed(
          'resources/old-release.yaml',
          'name: An Example Release\nkind: dataset\nyear: 2019\n',
        ),
        // Changed, but with no patch to read (GitHub leaves it out of a large change).
        { filename: 'areas/video.yaml', status: 'modified', sha: 'd'.repeat(40) },
        // A field with a name every object answers to is a field like any other.
        {
          filename: 'people/odd-fields.yaml',
          status: 'modified',
          sha: 'e'.repeat(40),
          patch: '@@ -1,2 +1,2 @@\n name: Odd Fields\n-constructor: before\n+constructor: after',
        },
        added('README.md', '# A guide\n'),
        added('scripts/run.sh', 'echo hello\n'),
        // So is a folder with such a name: it is not one of the five kinds.
        added('constructor/prototype.yaml', 'title: Not an entry\n'),
        // And so is a folder the site once read and no longer does: it listed courses.
        added('courses/old-course.yaml', 'order: 1\ncode: EX 101\ntitle: An Example\n'),
      ],
    },
    blobs: { ['e'.repeat(40)]: 'name: Odd Fields\nconstructor: after\n' },
  };
  await github(page, record);
  await page.goto(at('/admin/'));
  await draft(page, 30).getByRole('button', { name: 'Preview' }).click();
  const shown = panel(page, 30);

  await expect(shown.locator('.group-name')).toHaveText([
    'A new paper for the Publications page.',
    'A new person for the People page.',
    'A change to a person on the People page.',
    'A change to a research area on the Research page.',
    'Takes a release off the Code & Data page.',
  ]);
  await expect(
    shown.locator('.entry', { hasText: 'Odd Fields' }).locator('.fields tbody tr'),
  ).toHaveText([/^\s*Constructor\s*before\s*after\s*$/]);
  // Markup in an entry is text, wherever it is shown.
  await expect(shown).toContainText('<img src=x onerror="document.title=\'pwned\'">');
  await expect(page.locator('main img, main script')).toHaveCount(0);
  await expect(page).toHaveTitle('Website updates - Corso Group');
  // What could not be read is said, not guessed.
  await expect(shown.locator('.entry', { hasText: 'broken' }).locator('.entry-note')).toHaveText(
    'This entry could not be read here. Read it on GitHub before approving.',
  );
  await expect(shown.locator('.entry', { hasText: 'video' }).locator('.entry-note')).toHaveText(
    'This entry could not be read here. Read it on GitHub before approving.',
  );
  await expect(shown.locator('.entry', { hasText: 'An Example Release' })).toHaveCount(1);
  await expect(shown.locator('.entry', { hasText: 'EX 101' })).toHaveCount(0);
  // Files that are not entries are named, and left to GitHub.
  const others = shown.locator('.panel-others');
  await expect(others).toContainText(
    'It also changes 4 files that are not entries: README.md, scripts/run.sh, constructor/prototype.yaml, and courses/old-course.yaml.',
  );
  const repo = await repository(page);
  await expect(others.locator('a')).toHaveAttribute(
    'href',
    `https://github.com/${repo}/pull/30/files`,
  );
  // Every link a preview makes leads to GitHub, to this repository.
  for (const link of await shown.locator('.entry-links a, .panel-others a').all()) {
    expect(await link.getAttribute('href')).toContain(`https://github.com/${repo}/pull/30/files`);
  }

  // When GitHub does not answer, the preview says so, and asks again the next time.
  record.status = 403;
  await page.reload();
  const button = draft(page, 30).getByRole('button', { name: 'Preview' });
  await expect(button).toHaveCount(0); // the list itself could not be read
  record.status = undefined;
  record.files = {};
  await page.reload();
  await draft(page, 30).getByRole('button', { name: 'Preview' }).click();
  await expect(panel(page, 30)).toContainText('GitHub did not answer.');
  await expect(panel(page, 30).locator('a')).toHaveAttribute(
    'href',
    `https://github.com/${repo}/pull/30/files`,
  );
  record.files = { 30: [added('README.md', '# A guide\n')] };
  await draft(page, 30).getByRole('button', { name: 'Hide preview' }).click();
  await draft(page, 30).getByRole('button', { name: 'Preview' }).click();
  await expect(panel(page, 30)).toContainText('This draft changes no entry of the website.');
});

test('Approve and Decline open the draft on GitHub, and the page says what became of it', async ({
  page,
}) => {
  const record: Answers = { open: drafts, files: draftFiles, blobs: draftBlobs, pulls: {} };
  const asked = await github(page, record);
  await noGitHub(page);
  await page.goto(at('/admin/'));
  const repo = await repository(page);

  // Each opens its own draft in a new tab, at the foot of its page, where GitHub's buttons are.
  for (const [number, name] of [
    [12, 'Approve'],
    [12, 'Decline'],
    [11, 'Approve'],
    [11, 'Decline'],
  ] as const) {
    const link = draft(page, number).getByRole('link', { name: new RegExp(`^${name}: `) });
    await expect(link).toHaveAttribute(
      'href',
      `https://github.com/${repo}/pull/${number}#issuecomment-new`,
    );
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener');
  }
  await expect(draft(page, 12).locator('[data-admin-step]')).toBeHidden();

  // Approve: the page says what to press on GitHub.
  const [approving] = await Promise.all([
    page.waitForEvent('popup'),
    draft(page, 12)
      .getByRole('link', { name: /^Approve: / })
      .click(),
  ]);
  await expect(draft(page, 12).locator('[data-admin-step]')).toHaveText(
    'GitHub opened in a new tab. Press Merge pull request there, then Confirm merge. This page shows the result when you come back.',
  );
  // Back before anything was pressed there: nothing changes.
  await approving.close();
  await comeBack(page);
  await expect.poll(() => asked.filter((q) => q === `/repos/${repo}/pulls/12?`).length).toBe(1);
  await expect(draft(page, 12).getByRole('link', { name: /^Approve: / })).toBeVisible();
  // Back after it was approved there.
  record.pulls = { 12: { state: 'closed', merged: true } };
  await comeBack(page);
  await expect(draft(page, 12).locator('[data-admin-step]')).toHaveText(
    'Approved on GitHub. The website publishes it within about three minutes.',
  );
  await expect(draft(page, 12).locator('[data-admin-actions]')).toBeHidden();

  // Decline: the same, with the other button.
  const [declining] = await Promise.all([
    page.waitForEvent('popup'),
    draft(page, 11)
      .getByRole('link', { name: /^Decline: / })
      .click(),
  ]);
  await expect(draft(page, 11).locator('[data-admin-step]')).toHaveText(
    'GitHub opened in a new tab. Press Close pull request there. This page shows the result when you come back.',
  );
  await declining.close();
  record.pulls = { 11: { state: 'closed', merged: false } };
  await comeBack(page);
  await expect(draft(page, 11).locator('[data-admin-step]')).toHaveText(
    'Declined on GitHub. Nothing was published.',
  );
  await expect(draft(page, 11).locator('[data-admin-actions]')).toBeHidden();
  // A draft that was settled is not asked about again.
  const questions = asked.length;
  await comeBack(page);
  await page.waitForTimeout(200);
  expect(asked.length).toBe(questions);
});

/*
 * The monthly review, and asking GitHub again.
 */

/** A setting of the monthly review (scripts/review/sources/), which the page's words follow. */
const setting = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../scripts/review/sources/${name}.json`, import.meta.url), 'utf8'),
  );
/** GitHub's own page is never reached: the tab it would open in gets an empty page. */
const noGitHub = (page: Page) =>
  page
    .context()
    .route('https://github.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>GitHub</title>' }),
    );
/** Time stands still at the hour of the test, and moves only when the test moves it. */
async function stopTheClock(page: Page) {
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(NOW);
}

test('the page says who can use it, and how the monthly review looks for what is new', async ({
  page,
}) => {
  await github(page, { open: [], all: [] });
  await page.goto(at('/admin/'));
  const repo = await repository(page);

  // Who can use the page stands under its introduction, with the guide.
  const access = page.locator('.page-head .lead + p');
  await expect(access).toHaveText(
    "Anyone can read this page: everything listed here is already public on GitHub. Asking, approving, and declining need a GitHub account that was added to the website's content repository, and GitHub asks for the sign-in. This page holds no password and no key, and cannot change the website. Each step is described in the guide to looking after the website.",
  );
  await expect(
    access.getByRole('link', { name: 'the guide to looking after the website' }),
  ).toHaveAttribute('href', `https://github.com/${repo}#readme`);

  // The review comes first: what it is, and under it how it looks.
  await expect(page.locator('main section').first()).toHaveId('review');
  const review = page.locator('#review');
  await expect(review.locator('.section-head p')).toHaveText(
    'On the first of each month the website checks itself and drafts what is new. What it finds arrives below: as a draft under Waiting for approval when there are entries to add, and as a note under Notes to read when there are not.',
  );
  await expect(review.getByRole('heading', { level: 3 })).toHaveText('What it looks for');
  await expect(review.locator('.looks dt')).toHaveText([
    'Papers',
    'Talks and articles',
    'Links',
    'Entries that may be out of date',
  ]);
  const looks = review.locator('.looks dd');

  // How far back it looks is what the review's own settings say.
  const [papers, media, links, stale] = ['papers', 'media', 'links', 'stale'].map(setting);
  await expect(looks.nth(0)).toHaveText(
    `It asks two public indexes, OpenAlex and arXiv, for work from the last ${papers.months} months that lists Prof. Corso as an author, and keeps what the website does not list yet. A paper counts as listed when its title, its arXiv number, or its DOI matches. It also checks whether a preprint on the website has since appeared at a conference or in a journal.`,
  );
  await expect(looks.nth(1)).toHaveText(
    `It asks the news feeds of Michigan Engineering, Michigan Robotics, MIDAS, and the Michigan AI Lab, and the Medium pages of Voxel51 and Prof. Corso, for items from the last ${media.months} months. It keeps every item from his own page, and from the others the items that name him. A site may turn the review away, and a review's report says which feeds did not answer.`,
  );
  await expect(looks.nth(2)).toHaveText(
    'It asks each outside address that an entry gives as a link whether it still answers, and lists the ones that answer "not found" or "gone". Sites known to refuse every automatic visitor, such as LinkedIn and Medium, are not asked.',
  );
  await expect(looks.nth(3)).toHaveText(
    `For example a current member past the year they expected to finish, or a preprint between ${stale.preprintMonths} and ${stale.preprintSettledMonths} months old.`,
  );
  await expect(review.locator('.misses')).toHaveText(
    'What it can miss: a paper that does not list Prof. Corso as an author, a paper the indexes have not caught up with, a talk or article published anywhere but those feeds, and videos, because YouTube asks robots not to read its channels. Ask for those below, under Ask for a change.',
  );

  // The rest of those words is the page's own. They hold for the settings as they are here, so
  // a change to one of these is a reason to read the page's words again. (University of Michigan
  // News is in the settings and not on the page: its site asks robots not to read its feed.)
  const feeds = media.feeds as { outlet: string; kind: string; match: string }[];
  expect([
    ...new Set(feeds.filter(({ kind }) => kind !== 'video').map(({ outlet }) => outlet)),
  ]).toEqual([
    'Jason Corso on Medium',
    'Voxel51 on Medium',
    'Michigan Engineering News',
    'Michigan Robotics News',
    'Michigan Institute for Data & AI in Society',
    'Michigan AI Lab',
    'University of Michigan News',
  ]);
  expect(feeds.filter(({ match }) => match === 'all').map(({ outlet }) => outlet)).toEqual([
    'Jason Corso on Medium',
    'Jason Corso on YouTube',
  ]);
  expect(links.ignoreHosts).toEqual(expect.arrayContaining(['linkedin.com', 'medium.com']));
  for (const rule of ['student-year', 'old-preprint']) {
    expect(stale.rules[rule], rule).toBe(true);
  }
});

test('says what the last review came to, and tells a review from a rehearsal', async ({ page }) => {
  await stopTheClock(page);
  const record: Answers = { open: [], all: everything, runs: [runs[1]] };
  await github(page, record);
  await page.goto(at('/admin/'));
  const site = `https://github.com/${await repository(page)}`;
  const last = page.locator('[data-admin-last]');
  const december = 'Last review: December 1, 2026. Nothing to add, 7 things to look at.';
  /** Has the page read everything again, with these runs and this record. */
  const read = async (answers: Partial<Answers>) => {
    Object.assign(record, { all: everything, refuse: undefined }, answers);
    await again(page).click();
    await expect(stamp(page)).toHaveText('Read from GitHub at 10:00 AM.');
  };

  // A review that found things to look at: its note, whether it is still open or not.
  await expect(last).toHaveText(december);
  await expect(last.locator('a')).toHaveText('Nothing to add, 7 things to look at');
  await expect(last.locator('a')).toHaveAttribute('href', `${site}/issues/5`);

  // A review that found nothing opens nothing, and the page says so.
  await read({ runs: [run(303, '2027-01-05T12:00:00Z'), runs[1]] });
  await expect(last).toHaveText(
    'Last review: January 5, 2027. It found nothing to add and nothing to look at.',
  );
  await expect(last.locator('a')).toHaveCount(0);
  // But only when the record that was read reaches back to that review.
  const since = Array.from({ length: 50 }, (_, nth) =>
    entry(100 + nth, `A later note ${nth}`, { created_at: '2027-01-09T10:00:00Z' }),
  );
  await read({ runs: [run(303, '2027-01-05T12:00:00Z'), runs[1]], all: since });
  await expect(last).toHaveText('Last review: January 5, 2027.');

  // One that could not finish leads to its own page on GitHub, where its log is.
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
    await read({ runs: [run(304, '2027-01-06T12:00:00Z', { conclusion }), runs[1]] });
    await expect(last, conclusion).toHaveText('Last review: January 6, 2027. It could not finish.');
    await expect(last.locator('a'), conclusion).toHaveAttribute('href', `${site}/actions/runs/304`);
  }

  // A rehearsal is not a review. Its run is named as one,
  const rehearsed = entry(
    21,
    'Rehearsal of the monthly review, January 2027: found 4 of 4 hidden papers',
    { created_at: '2027-01-07T12:03:40Z' },
  );
  const rehearsal = { display_title: 'Rehearsal of the monthly review' };
  await read({ runs: [run(305, '2027-01-07T12:00:00Z', rehearsal), runs[1]] });
  await expect(last).toHaveText(december);
  // or, for a run from before runs were named, the report it opened is.
  await read({
    runs: [run(305, '2027-01-07T12:00:00Z'), runs[1]],
    all: [rehearsed, ...everything],
  });
  await expect(last).toHaveText(december);
  // Nor is a run that GitHub skipped.
  await read({ runs: [run(306, '2027-01-08T12:00:00Z', { conclusion: 'skipped' }), runs[1]] });
  await expect(last).toHaveText(december);

  // With no review among the runs, or no run at all, nothing is said of a last one.
  await read({ runs: [run(305, '2027-01-07T12:00:00Z', rehearsal)] });
  await expect(last).toBeHidden();
  await read({ runs: [runs[1]] });
  await expect(last).toHaveText(december);
  await read({ runs: [] });
  await expect(last).toBeHidden();
  await expect(page.locator('[data-admin-next]')).toHaveText('Next review: February 1, 2027.');

  // When the runs cannot be read, an earlier answer is not left standing as if it were new.
  await read({ runs: [runs[1]] });
  await expect(last).toHaveText(december);
  await read({ refuse: (question) => (question.includes('/actions/') ? 500 : undefined) });
  await expect(last).toBeHidden();
  await expect(page.locator('[data-admin-next]')).toBeVisible();
  // Nor when the record cannot: a rehearsal could not be told from a review.
  await read({ runs: [runs[1]] });
  await expect(last).toHaveText(december);
  await read({ refuse: (question) => (question.includes('state=all') ? 500 : undefined) });
  await expect(last).toBeHidden();
});

test('Check again asks GitHub anew, says when, and keeps an open preview open', async ({
  page,
}) => {
  await stopTheClock(page);
  // How each question lets the browser answer from what it kept, as the page asks it.
  await page.addInitScript(() => {
    const ask = window.fetch;
    const kept: string[][] = [];
    Object.assign(window, { kept });
    window.fetch = (input, init) => {
      kept.push([String(input), init?.cache ?? 'default']);
      return ask(input, init);
    };
  });
  const record: Answers = { open: drafts, all: drafts, runs, files: draftFiles, blobs: draftBlobs };
  const asked = await github(page, record);
  await page.goto(at('/admin/'));
  const repo = await repository(page);
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:00 AM.');
  await expect(again(page)).toBeEnabled();
  await draft(page, 12).getByRole('button', { name: 'Preview' }).click();
  await expect(panel(page, 12).locator('.entry')).toHaveCount(2);
  await draft(page, 12).evaluate((row) => row.setAttribute('data-seen', ''));

  // Five minutes on. On GitHub one draft was settled, and a request was drafted.
  await page.clock.runFor('05:00');
  const drafted = entry(16, 'Request #15: Add a talk', pull);
  record.open = [drafted, drafts[0]];
  let answer = () => {};
  record.hold = new Promise<void>((resolve) => (answer = resolve));
  const before = asked.length;
  await again(page).click();
  // While GitHub is asked the page says so, the button waits, and nothing shown is taken away.
  await expect(stamp(page)).toHaveText('Asking GitHub.');
  await expect(again(page)).toBeDisabled();
  await expect(rows(page, 'proposals')).toHaveCount(2);
  await expect(panel(page, 12).locator('.entry')).toHaveCount(2);
  answer();
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:05 AM.');
  await expect(again(page)).toBeEnabled();

  // The new draft is listed first, and the one that was settled is gone.
  await expect(rows(page, 'proposals').locator('h3 a')).toHaveText([
    drafted.title,
    drafts[0].title,
  ]);
  // The draft that is still open is the row it was, with its preview as it was.
  await expect(draft(page, 12)).toHaveAttribute('data-seen', '');
  await expect(draft(page, 12).getByRole('button', { name: 'Hide preview' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(panel(page, 12).locator('.entry')).toHaveCount(2);
  expect(asked.filter((question) => question.includes('/pulls/'))).toHaveLength(1);

  // Everything was asked again, once, and never answered from what the browser had kept.
  expect(asked.slice(before).sort()).toEqual([
    `/repos/${repo}/actions/workflows/monthly-review.yml/runs?per_page=10`,
    `/repos/${repo}/issues?state=all&per_page=50`,
    `/repos/${repo}/issues?state=open&per_page=100`,
  ]);
  const kept = await page.evaluate(() => (window as unknown as { kept: string[][] }).kept);
  const lists = kept.filter(([address]) => /\/(issues|actions)\b/.test(new URL(address).pathname));
  expect(lists).toHaveLength(6);
  for (const [address, mode] of lists) expect(mode, address).toBe('no-store');
});

test('a draft the person went to GitHub for stays after Check again, to say what became of it', async ({
  page,
}) => {
  const record: Answers = { open: drafts, all: drafts, pulls: {} };
  const asked = await github(page, record);
  await noGitHub(page);
  await page.goto(at('/admin/'));
  const read = async () => {
    await again(page).click();
    await expect(stamp(page)).toHaveText(/^Read from GitHub at /);
  };

  const [approving] = await Promise.all([
    page.waitForEvent('popup'),
    draft(page, 12)
      .getByRole('link', { name: /^Approve: / })
      .click(),
  ]);
  // Approved there, it is no longer among the drafts that are open.
  record.open = [drafts[1]];
  record.pulls = { 12: { state: 'closed', merged: true } };
  await approving.close();
  await read();
  await expect(draft(page, 12).locator('[data-admin-step]')).toHaveText(
    'Approved on GitHub. The website publishes it within about three minutes.',
  );
  await expect(draft(page, 12).locator('[data-admin-actions]')).toBeHidden();
  // It keeps its place, above the draft that is still waiting.
  await expect(rows(page, 'proposals').locator('h3 a')).toHaveText([
    drafts[0].title,
    drafts[1].title,
  ]);
  await expect(draft(page, 11).getByRole('link', { name: /^Approve: / })).toBeVisible();

  // Read again, it still says so, and GitHub is not asked about it a second time.
  const about = () => asked.filter((question) => question.includes('/pulls/12?')).length;
  const once = about();
  await read();
  await expect(draft(page, 12).locator('[data-admin-step]')).toContainText('Approved on GitHub.');
  expect(about()).toBe(once);

  // A draft that nobody went to GitHub for is gone once it is no longer open.
  record.open = [];
  await read();
  await expect(rows(page, 'proposals')).toHaveCount(1);
  await expect(draft(page, 11)).toHaveCount(0);
});

test("says when GitHub's hourly limit is used up, and keeps what it shows when a reading fails", async ({
  page,
}) => {
  await stopTheClock(page);
  // GitHub's own way of saying it: a refusal, none remaining, and the second it starts again.
  const limit = {
    'x-ratelimit-limit': '60',
    'x-ratelimit-remaining': '0',
    'x-ratelimit-reset': String(Date.parse('2027-01-10T15:41:07Z') / 1000),
  };
  const usedUp =
    'GitHub answers 60 questions an hour from one network, and this one has used them. It answers again at 10:41 AM.';
  const record: Answers = { open, all: everything, runs, status: 403, limit };
  await github(page, record);
  await page.goto(at('/admin/'));
  const last = page.locator('[data-admin-last]');

  // Used up when the page opens: the lists point to GitHub, and the page says when to come back.
  await expect(stamp(page)).toHaveText(usedUp);
  await expect(said(page, 'proposals')).toHaveText(['GitHub did not answer.', onGitHub[0][2]]);
  await expect(again(page)).toBeEnabled();

  // GitHub answers again.
  record.status = undefined;
  await again(page).click();
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:00 AM.');
  await expect(rows(page, 'proposals')).toHaveCount(2);
  await expect(last).toBeVisible();

  // A later reading that fails takes nothing away, and says that what is shown may be old.
  const kept = async (sentence: string) => {
    await again(page).click();
    await expect(stamp(page)).toHaveText(sentence);
    await expect(again(page)).toBeEnabled();
    for (const name of ['proposals', 'requests', 'notes']) {
      await expect(list(page, name)).toHaveAttribute('data-state', 'list');
    }
    await expect(rows(page, 'proposals')).toHaveCount(2);
    await expect(list(page, 'proposals').locator('[data-admin-others]')).toBeVisible();
    await expect(list(page, 'proposals').getByText('GitHub did not answer.')).toBeHidden();
    await expect(last).toBeVisible();
  };
  record.status = 500;
  record.limit = undefined;
  await kept('GitHub did not answer. What is shown may be out of date.');
  await page.unrouteAll();
  await page.route('https://api.github.com/**', (route) => route.abort());
  await kept('GitHub did not answer. What is shown may be out of date.');
  await page.unrouteAll();
  await github(page, Object.assign(record, { status: 429, limit }));
  await kept(usedUp);

  // A refusal that is not about the limit is not taken for one.
  record.limit = { ...limit, 'x-ratelimit-remaining': '12' };
  await kept('GitHub did not answer. What is shown may be out of date.');
  record.status = undefined;
  await kept('Read from GitHub at 10:00 AM.');
});

test('follows a review that is under way, and lists what it drafted once it has ended', async ({
  page,
}) => {
  await stopTheClock(page);
  const started = '2027-01-10T14:56:30Z';
  const record: Answers = {
    open: [],
    all: everything,
    runs: [run(303, started, underWay), ...runs],
  };
  const asked = await github(page, record);
  await page.goto(at('/admin/'));
  const repo = await repository(page);
  const running = page.locator('[data-admin-running]');
  const last = page.locator('[data-admin-last]');

  await expect(running).toHaveText(
    'A review is running now. It started at 9:56 AM and takes about four minutes. This page shows the result when it ends.',
  );
  // The last review is still the one before it.
  await expect(last).toHaveText(
    'Last review: January 1, 2027. 3 entries to approve, 2 things to look at.',
  );
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:00 AM.');
  expect(asked).toHaveLength(3);

  // It ends, with an entry drafted.
  const drafted = entry(16, 'Monthly review, January 2027: 1 entry to approve', {
    ...pull,
    created_at: '2027-01-10T14:59:50Z',
  });
  Object.assign(record, {
    open: [drafted],
    all: [drafted, ...everything],
    runs: [run(303, started), ...runs],
  });
  // The page does not ask before a minute has passed.
  await page.clock.runFor(59_000);
  await page.waitForTimeout(100);
  expect(asked).toHaveLength(3);
  // Then it asks about the runs and, since the run has ended, reads everything again.
  await page.clock.runFor(1_000);
  await expect(running).toBeHidden();
  await expect(last).toHaveText('Last review: January 10, 2027. 1 entry to approve.');
  await expect(last.locator('a')).toHaveAttribute('href', `https://github.com/${repo}/pull/16`);
  await expect(rows(page, 'proposals').locator('h3 a')).toHaveText([drafted.title]);
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:01 AM.');
  const about = `/repos/${repo}/actions/workflows/monthly-review.yml/runs?per_page=10`;
  expect(asked.slice(3).sort()).toEqual([
    about,
    about,
    `/repos/${repo}/issues?state=all&per_page=50`,
    `/repos/${repo}/issues?state=open&per_page=100`,
  ]);

  // With no review under way, GitHub is not asked again.
  await page.clock.runFor('10:00');
  await page.waitForTimeout(100);
  expect(asked).toHaveLength(7);
});

test('looks at a review under way once a minute while the page is in view, fifteen times at most', async ({
  page,
}) => {
  await stopTheClock(page);
  // Each answer gives the run another minute as its start, so that the page shows which answer
  // it has read. This run is a rehearsal.
  const record: Answers = {
    open: [],
    all: [],
    runs: (nth) => [
      run(305, new Date(Date.parse('2027-01-10T14:00:00Z') + nth * 60_000).toISOString(), {
        ...underWay,
        display_title: 'Rehearsal of the monthly review',
      }),
    ],
  };
  const asked = await github(page, record);
  await page.goto(at('/admin/'));
  const running = page.locator('[data-admin-running]');
  const shows = (nth: number) =>
    expect(running.locator('time')).toHaveText(`9:${String(nth).padStart(2, '0')} AM`);
  await expect(running).toHaveText(
    'A rehearsal of the review is running now. It started at 9:00 AM and takes about four minutes. This page shows the result when it ends.',
  );
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:00 AM.');

  // While the page is out of view, it asks nothing.
  await page.evaluate(() =>
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }),
  );
  await page.clock.runFor('03:00');
  await page.waitForTimeout(100);
  expect(aboutRuns(asked)).toHaveLength(1);
  await page.evaluate(
    () => delete (document as unknown as Record<string, unknown>).visibilityState,
  );

  // In view, it asks once a minute, about the runs alone.
  for (let look = 1; look <= 15; look += 1) {
    await page.clock.runFor('01:00');
    await shows(look);
  }
  expect(aboutRuns(asked)).toHaveLength(16);
  // After fifteen looks it stops.
  await page.clock.runFor('10:00');
  await page.waitForTimeout(100);
  expect(aboutRuns(asked)).toHaveLength(16);
  expect(asked).toHaveLength(18);
  // Coming back to the page is a reason to look once more.
  await comeBack(page);
  await shows(16);
  await expect(stamp(page)).toHaveText('Read from GitHub at 10:00 AM.');
});

test('Run the review now opens the review on GitHub, and the page shows the review once it starts', async ({
  page,
}) => {
  await stopTheClock(page);
  const record: Answers = { open: [], all: everything, runs };
  const asked = await github(page, record);
  await noGitHub(page);
  await page.goto(at('/admin/'));
  const repo = await repository(page);
  const button = page.getByRole('link', { name: 'Run the review now' });
  const step = page.locator('[data-admin-run-step]');
  const running = page.locator('[data-admin-running]');
  const last = page.locator('[data-admin-last]');
  const press = async () => {
    const [opened] = await Promise.all([page.waitForEvent('popup'), button.click()]);
    await expect(step).toHaveText(
      'GitHub opened in a new tab. Press Run workflow there, then the green Run workflow button. This page shows the review once it starts.',
    );
    await opened.close();
  };
  /** Comes back to the page until it shows what coming back is to show. */
  const backUntil = (shown: () => Promise<void>) =>
    expect(async () => {
      await comeBack(page);
      await shown();
    }).toPass();

  await expect(button).toHaveAttribute(
    'href',
    `https://github.com/${repo}/actions/workflows/monthly-review.yml`,
  );
  await expect(button).toHaveAttribute('target', '_blank');
  await expect(button).toHaveAttribute('rel', 'noopener');
  await expect(page.locator('#review .ask-note')).toHaveText(
    'Running it needs a GitHub account that was added to the content repository. A run that finds something new asks an AI model one question, which costs the group a few cents.',
  );
  await expect(step).toBeHidden();
  await expect(last).toHaveText(
    'Last review: January 1, 2027. 3 entries to approve, 2 things to look at.',
  );

  // Back before anything was pressed there: the page asks about the runs, and nothing changes.
  await press();
  await comeBack(page);
  await expect.poll(() => aboutRuns(asked).length).toBeGreaterThan(1);
  await expect(step).toBeVisible();
  await expect(running).toBeHidden();

  // Back after the review was started there.
  const started = '2027-01-10T15:00:00Z';
  record.runs = [run(303, started, { ...underWay, event: 'workflow_dispatch' }), ...runs];
  await backUntil(() => expect(running).toBeVisible({ timeout: 500 }));
  await expect(running).toContainText('A review is running now. It started at 10:00 AM');
  await expect(step).toBeHidden();
  // For that, only the runs were asked about.
  expect(asked.filter((question) => question.includes('/issues?'))).toHaveLength(2);

  // Back after it has ended: everything is read again.
  const drafted = entry(16, 'Monthly review, January 2027: 2 entries to approve', {
    ...pull,
    created_at: '2027-01-10T15:03:30Z',
  });
  Object.assign(record, {
    open: [drafted],
    all: [drafted, ...everything],
    runs: [run(303, started), ...runs],
  });
  await backUntil(() =>
    expect(last).toHaveText('Last review: January 10, 2027. 2 entries to approve.', {
      timeout: 500,
    }),
  );
  await expect(running).toBeHidden();
  await expect(rows(page, 'proposals')).toHaveCount(1);

  // A review that started and ended while the person was away is shown as well.
  await press();
  const second = entry(17, 'Monthly review, January 2027: nothing to add, 1 thing to look at', {
    created_at: '2027-01-10T15:13:30Z',
  });
  Object.assign(record, {
    open: [second],
    all: [second, drafted, ...everything],
    runs: [run(304, '2027-01-10T15:10:00Z'), run(303, started), ...runs],
  });
  await backUntil(() =>
    expect(last).toHaveText('Last review: January 10, 2027. Nothing to add, 1 thing to look at.', {
      timeout: 500,
    }),
  );
  await expect(step).toBeHidden();

  // A review that is never started there: the page looks once a minute, fifteen times, then
  // takes its line away and asks no more.
  await press();
  const before = aboutRuns(asked).length;
  await expect(step).toBeVisible();
  // Minute after minute. (The page waits for one answer before it sets the minute for its next
  // question, so a minute can pass here with nothing to ask.)
  await expect(async () => {
    await page.clock.runFor('01:00');
    await expect(step).toBeHidden({ timeout: 50 });
  }).toPass({ intervals: [10] });
  expect(aboutRuns(asked).length - before).toBe(15);
  await page.clock.runFor('05:00');
  await comeBack(page);
  await page.waitForTimeout(100);
  expect(aboutRuns(asked).length - before).toBe(15);
});

/*
 * Entries drawn the way their pages show them (src/scripts/draw/). That a drawing is true to its
 * page is held by tests/drawing-*.spec.ts; these hold what the preview does with one.
 */

/**
 * The levels of the headings with a name, as the browser tells them to a screen reader. (The
 * test tool's own reading of a level goes by the element alone.)
 */
async function levels(page: Page, name: string) {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  return nodes
    .filter((node) => node.role?.value === 'heading' && node.name?.value === name)
    .map((node) => node.properties?.find((property) => property.name === 'level')?.value.value);
}

/** A paper of the sample content, and a draft that takes its code link away. */
const KUMAR = 'publications/kumar2014learning.yaml';
const CODE = 'https://bitbucket.org/surenkum/bimodal_sparse';
const kumarNow = sample(KUMAR);
const kumarAfter = kumarNow.replace(`  code: ${CODE}\n`, '');
const kumarPatch = `@@ -12,5 +12,4 @@ topics:
   - learning
 links:
   pdf: https://web.eecs.umich.edu/~jjcorso/pubs/aaai2014_kumar_final.pdf
   doi: https://doi.org/10.1609/aaai.v28i1.8753
-  code: ${CODE}`;

test('Preview draws a new paper the way the Publications page will show it', async ({ page }) => {
  await github(page, { open: drafts, files: draftFiles, blobs: draftBlobs });
  await page.goto(at('/admin/'));
  await draft(page, 12).getByRole('button', { name: 'Preview' }).click();
  const paper = panel(page, 12).locator('.entry').first();
  const drawn = paper.locator('entry-drawing');

  // The row of the Publications page: where it appeared, its title, its authors, its links.
  await expect(drawn.locator('.title')).toHaveText(
    'ResWAM: Learning What Changes, Not What Stays, for World-Action Models',
  );
  await expect(drawn.locator('.authors')).toHaveText(
    'C. Fan, G. Liu, R. R. Kompella, J. J. Corso, S. Liu',
  );
  await expect(drawn.locator('.authors .pi')).toHaveText('J. J. Corso');
  await expect(drawn.getByRole('link', { name: 'arXiv' })).toHaveAttribute(
    'href',
    'https://arxiv.org/abs/2611.19559',
  );
  // The drawing says the paper, so it is not named a second time or listed field by field.
  await expect(paper.locator('.entry-title')).toHaveCount(0);
  await expect(paper.locator('.fields')).toHaveCount(0);
  // Its title is a heading under the draft's own, which is the third level of the page.
  expect(await levels(page, 'Monthly review, January 2027: 2 entries to approve')).toEqual([3]);
  expect(
    await levels(page, 'ResWAM: Learning What Changes, Not What Stays, for World-Action Models'),
  ).toEqual([4]);
  // It has the width of the preview, and the page does not scroll sideways for it.
  const [frame, row] = await Promise.all([
    paper.locator('.picture-frame').boundingBox(),
    drawn.locator('.pub').boundingBox(),
  ]);
  expect(row!.width).toBeGreaterThan(200);
  expect(row!.x).toBeGreaterThan(frame!.x);
  expect(row!.x + row!.width).toBeLessThan(frame!.x + frame!.width);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
});

test('Preview draws a changed paper twice: as it is now on the site, and as it would be', async ({
  page,
}) => {
  const body = `## Changes to approve (1)

- **Changed entry:** \`${KUMAR}\` - Learning Compositional Sparse Models of Bimodal Percepts  
  Changed: \`links\`.  
  The model's reason: The request says the code link is dead and asks to remove it.

Closes #13
`;
  await github(page, {
    open: [entry(14, 'Request #13: Remove the dead code link', { ...pull, body })],
    files: {
      14: [{ filename: KUMAR, status: 'modified', sha: 'f'.repeat(40), patch: kumarPatch }],
    },
    blobs: { ['f'.repeat(40)]: kumarAfter },
  });
  await page.goto(at('/admin/'));
  await draft(page, 14).getByRole('button', { name: 'Preview' }).click();
  const shown = panel(page, 14);

  await expect(shown.locator('.group-name')).toHaveText([
    'A change to a paper on the Publications page.',
  ]);
  await expect(shown.locator('.entry-title')).toHaveText(
    'Learning Compositional Sparse Models of Bimodal Percepts',
  );
  // What changes, in words. The address is the entry's own, letter for letter, and a narrow
  // column may break it only where an address is broken in print.
  const cells = shown.locator('.fields tbody tr').first().locator('th, td');
  await expect(cells).toHaveText(['Code link', CODE, 'Removed']);
  expect(await cells.nth(1).evaluate((cell) => cell.textContent)).toBe(CODE);
  expect(
    await cells
      .nth(1)
      .evaluate((cell) => [...cell.childNodes].map((node) => node.textContent).filter(Boolean)),
  ).toEqual(['https://bitbucket', '.org', '/surenkum', '/bimodal', '_sparse']);

  // And as the page shows it: with the link now, without it after approval.
  await expect(shown.locator('.picture-name')).toHaveText(['Now on the site', 'After approval']);
  const [now, then] = await shown.locator('entry-drawing').all();
  for (const drawn of [now, then]) {
    await expect(drawn.locator('.title')).toHaveText(
      'Learning Compositional Sparse Models of Bimodal Percepts',
    );
    await expect(drawn.getByRole('link', { name: 'PDF' })).toHaveCount(1);
  }
  await expect(now.getByRole('link', { name: 'Code' })).toHaveAttribute('href', CODE);
  await expect(then.getByRole('link', { name: 'Code' })).toHaveCount(0);
  // The paper's name is a heading of the preview, and the two drawings come under it.
  expect(await levels(page, 'Learning Compositional Sparse Models of Bimodal Percepts')).toEqual([
    4, 5, 5,
  ]);
});

test('Preview draws a change once when it does not show in the entry itself', async ({ page }) => {
  // The month a paper appeared: the Publications page sorts by it, and a row shows the year only.
  const after = kumarNow.replace('year: 2014\n', 'year: 2014\ndate: 2014-07\n');
  const patch = `@@ -5,3 +5,4 @@ authors:
   - J. J. Corso
 year: 2014
+date: 2014-07
 type: conference`;
  await github(page, {
    open: [entry(14, 'Request #13: Say when the paper appeared', { ...pull, body: '' })],
    files: { 14: [{ filename: KUMAR, status: 'modified', sha: 'e'.repeat(40), patch }] },
    blobs: { ['e'.repeat(40)]: after },
  });
  await page.goto(at('/admin/'));
  await draft(page, 14).getByRole('button', { name: 'Preview' }).click();
  const shown = panel(page, 14);

  // The table says what changes.
  await expect(shown.locator('.fields tbody tr').first().locator('th, td')).toHaveText([
    'Date',
    'Not given',
    '2014-07',
  ]);
  // One picture, named for both, and a line that says why there is one.
  await expect(shown.locator('.picture-name')).toHaveText(['Now and after approval']);
  await expect(shown.locator('entry-drawing')).toHaveCount(1);
  await expect(shown.locator('entry-drawing .title')).toHaveText(
    'Learning Compositional Sparse Models of Bimodal Percepts',
  );
  await expect(shown.locator('.entry-note')).toHaveText([
    'This change does not show in the entry itself.',
  ]);
});
