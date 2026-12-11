import type { Page } from '@playwright/test';

/** Every page of the site. */
export const pages = [
  '/',
  '/research/',
  '/vigil/',
  '/publications/',
  '/people/',
  '/resources/',
  '/teaching/',
  '/join/',
  '/media/',
];

/**
 * The plain name of each page, which is its title: what the menu calls it. The home page is not
 * in the menu, and its title is what the group works on, in Prof. Corso's words for it.
 */
export const pageNames: Record<string, string> = {
  '/': 'Human-AI teams, digital and physical',
  '/research/': 'Research',
  '/vigil/': 'VIGIL',
  '/publications/': 'Publications',
  '/people/': 'People',
  '/resources/': 'Code & Data',
  '/teaching/': 'Teaching',
  '/join/': 'Join',
  '/media/': 'Media',
};

/** The colors of the plain look, as a browser reports them. */
export const colors = {
  white: 'rgb(255, 255, 255)',
  text: 'rgb(27, 31, 36)',
  blue: 'rgb(0, 39, 76)',
  maize: 'rgb(255, 203, 5)',
  quiet: 'rgb(243, 245, 247)',
  line: 'rgb(216, 221, 227)',
  none: 'rgba(0, 0, 0, 0)',
};

/** Collect console errors, uncaught exceptions, and failed requests for a page. */
export function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`exception: ${error.message}`));
  page.on('requestfailed', (request) => problems.push(`request failed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`);
  });
  return problems;
}

/**
 * Opens every folded section of the page, by pressing each "Show more" as a visitor would. The
 * long sections of the Research page start folded (src/components/FoldButton.astro); a test of
 * what a section says or how it is laid out opens them first. On a page with nothing folded
 * this does nothing.
 */
export async function unfold(page: Page) {
  await page.evaluate(() => {
    for (const button of document.querySelectorAll<HTMLButtonElement>(
      '[data-fold-toggle][aria-expanded="false"]',
    )) {
      button.click();
    }
  });
}

/**
 * Waits until the page's type is loaded and the page has been drawn with it, so that what is
 * measured next is what a visitor sees.
 *
 * Waiting for the type alone is not enough where a block sets itself by its own width
 * (`container-type`: a course on the Teaching page, a thesis on the People page). When the type
 * arrives after the page was first laid out, a measurement asked of Chromium before it draws
 * again finds the inside of such a block at the browser's own type size, not the page's: text
 * that takes its size from the page is 16px for 18px, and the parts of the block do not line up.
 * The frame drawn next is right.
 */
export async function settled(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((drawn) =>
      requestAnimationFrame(() => requestAnimationFrame(() => drawn())),
    );
  });
}
