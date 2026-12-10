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
 * in the menu, and its title is the group's aim, in the words of Prof. Corso's 2026 talk.
 */
export const pageNames: Record<string, string> = {
  '/': 'Physically-grounded agentic upskilling',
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
