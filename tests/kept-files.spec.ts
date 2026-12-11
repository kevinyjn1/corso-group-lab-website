import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test as base, type Page } from '@playwright/test';
import { basePath } from './base-path';
import { siteServer } from './serve.mjs';

/**
 * A publish replaces the whole site, and a built page names its style sheets by a fingerprint
 * of their contents. So a page that a browser kept from before a publish (the host lets it keep
 * one for ten minutes) asks for a style sheet that is gone, and is drawn with no styles. That
 * was seen on the live site on 2026-12-11. Each publish now also serves the files of the
 * publishes before it (scripts/keep-files.mjs).
 *
 * These tests publish the real build to a server of their own, twice, the way the host serves
 * it, and read the page as a visitor's browser does.
 */

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const KEEP = fileURLToPath(new URL('../scripts/keep-files.mjs', import.meta.url));
const run = promisify(execFile);

/** A site that is online, and a way to publish another build in its place. */
async function online(first: string) {
  let root = first;
  // GitHub Pages lets a browser keep a page for ten minutes. Its own cache has often held a
  // style sheet for a while already, and says so, which leaves the browser less time for the
  // sheet than for the page: that is how the live site lost its styles. Here the sheet's time
  // is up at once, so the browser asks for it again when the page is next shown.
  const server = siteServer({ root: () => root, mount: basePath, maxAge: 600, heldFor: 600 });
  await new Promise<void>((ready) => server.listen(0, ready));
  const { port } = server.address() as AddressInfo;
  return {
    home: `http://localhost:${port}${basePath}/`,
    publish(next: string) {
      root = next;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((closed) => server.close(closed));
    },
  };
}

type Site = Awaited<ReturnType<typeof online>>;

const test = base.extend<{ work: string; goOnline: (first: string) => Promise<Site> }>({
  /** A folder for the builds of one test, cleared away after it. */
  work: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'kept-files-'));
    await use(folder);
    await rm(folder, { recursive: true, force: true });
  },
  /** Puts a build online, and takes it down when the test is over. */
  goOnline: async ({}, use) => {
    const sites: Site[] = [];
    await use(async (first) => {
      const site = await online(first);
      sites.push(site);
      return site;
    });
    for (const site of sites) await site.close();
  },
});

/** The build, copied to a folder of its own. */
async function build(folder: string) {
  await cp(DIST, folder, { recursive: true, mode: constants.COPYFILE_FICLONE });
  return folder;
}

/**
 * The next build: the same site after a change to its styles, so every style sheet has a new
 * name and every page asks for it by that name.
 */
async function nextBuild(folder: string) {
  await build(folder);
  const assets = join(folder, '_astro');
  const renamed = new Map<string, string>();
  for (const name of await readdir(assets)) {
    if (!name.endsWith('.css')) continue;
    renamed.set(name, name.replace(/\.css$/, 'x.css'));
    await rename(join(assets, name), join(assets, renamed.get(name)!));
  }
  for (const entry of await readdir(folder, { recursive: true })) {
    if (!entry.endsWith('.html')) continue;
    let html = await readFile(join(folder, entry), 'utf8');
    for (const [before, after] of renamed) html = html.replaceAll(before, after);
    await writeFile(join(folder, entry), html);
  }
  return { folder, renamed };
}

/** The publish step that keeps earlier files, run as the Publish workflow runs it. */
const keepFiles = (folder: string, live: string) => run('node', [KEEP, folder, live]);

/** What a visitor's browser makes of the page it is on. */
const reading = (page: Page) =>
  page.evaluate(() => {
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return {
      // Nothing came over the network: the browser showed the copy it had kept.
      fromItsOwnCopy: entry.transferSize === 0,
      font: getComputedStyle(document.body).fontFamily,
      sheets: [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(
        (link) => link.href.split('/').pop()!,
      ),
    };
  });

/** A visitor reads the Research page, goes to the home page, and later follows the menu back. */
async function readThenLeave(page: Page, home: string) {
  await page.goto(`${home}research/`);
  expect((await reading(page)).font).toContain('Open Sans');
  await page.goto(home);
}
async function comeBack(page: Page) {
  await page.locator('nav[aria-label="Primary"] a', { hasText: 'Research' }).click();
  await page.waitForURL(/\/research\/$/);
  await page.waitForLoadState('load');
}

test.describe('a page that a browser kept from before a publish', () => {
  test.skip(({ isMobile }) => isMobile, 'one browser is enough');
  test.describe.configure({ timeout: 90_000 });

  test('loses its styles when the publish does not keep earlier files: the fault being guarded against', async ({
    page,
    work,
    goOnline,
  }) => {
    const site = await goOnline(DIST);
    await readThenLeave(page, site.home);

    const next = await nextBuild(join(work, 'next'));
    site.publish(next.folder);

    await comeBack(page);
    const seen = await reading(page);
    expect(seen.fromItsOwnCopy).toBe(true);
    expect(next.renamed.has(seen.sheets[0])).toBe(true);
    expect(seen.font).not.toContain('Open Sans');
  });

  test('keeps its styles, because the publish still serves the files of the one before', async ({
    page,
    browser,
    work,
    goOnline,
  }) => {
    // The site as it is online: a publish that already keeps the record of its own files.
    const site = await goOnline(DIST);
    const first = await build(join(work, 'first'));
    await keepFiles(first, site.home);
    site.publish(first);

    const failed: string[] = [];
    page.on('response', (response) => {
      if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
    });
    await readThenLeave(page, site.home);

    // The next publish, with its style sheets under new names.
    const next = await nextBuild(join(work, 'next'));
    await keepFiles(next.folder, site.home);
    site.publish(next.folder);

    // The visitor's browser shows the page it kept, which asks for the old names.
    await comeBack(page);
    const seen = await reading(page);
    expect(seen.fromItsOwnCopy).toBe(true);
    expect(seen.sheets.length).toBeGreaterThan(0);
    for (const sheet of seen.sheets) expect(next.renamed.has(sheet), sheet).toBe(true);
    // It is drawn as it was, and it works.
    expect(seen.font).toContain('Open Sans');
    expect(failed).toEqual([]);
    const button = page.locator('#robotics [data-fold-toggle]');
    await expect(button).toBeVisible();
    await button.click();
    await expect(page.locator('#robotics .area-body')).toBeVisible();

    // A visitor who arrives after the publish gets the new page and its new style sheets.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto(`${site.home}research/`);
    const fresh = await reading(visitor);
    expect(fresh.fromItsOwnCopy).toBe(false);
    for (const sheet of fresh.sheets) {
      expect([...next.renamed.values()], sheet).toContain(sheet);
    }
    expect(fresh.font).toContain('Open Sans');
    await context.close();

    // The site says which earlier files it still serves, for the publish after this one.
    const record = await (await fetch(`${site.home}kept-files.json`)).json();
    expect(Object.keys(record.kept).sort()).toEqual(
      [...next.renamed.keys()].map((name) => `_astro/${name}`).sort(),
    );
  });
});
