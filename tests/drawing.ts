import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { parse } from 'yaml';
import { at } from './base-path';

/**
 * Helpers for the tests of the drawings of entries (src/scripts/draw/): the entries of the
 * content the tests are built from, and a way to have the admin page draw one.
 */

const CONTENT = fileURLToPath(new URL('../sample-content/', import.meta.url));

/** The entries of one kind ("publications"), each as its YAML file gives it. */
export function entriesOf(kind: string): { id: string; entry: Record<string, unknown> }[] {
  return readdirSync(`${CONTENT}${kind}`)
    .filter((name) => name.endsWith('.yaml'))
    .sort()
    .map((name) => ({
      id: name.replace(/\.yaml$/, ''),
      entry: parse(readFileSync(`${CONTENT}${kind}/${name}`, 'utf8')),
    }));
}

/** Opens the admin page, with GitHub answering that nothing is open, ready to draw. */
export async function openAdmin(page: Page) {
  await page.route('https://api.github.com/**', (route) =>
    route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: [] }),
  );
  await page.goto(at('/admin/'));
  await page.evaluate(() => customElements.whenDefined('entry-drawing'));
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Has the admin page draw entries, and returns for each whether it was drawn and its markup.
 * The drawings stay on the page, in <main>, each marked with its entry's id
 * (`entry-drawing[data-id="..."]`), so a test can also measure them.
 */
export function draw(page: Page, kind: string, entries: { id: string; entry: unknown }[]) {
  return page.evaluate(
    ([kind, entries]) =>
      entries.map(({ id, entry }) => {
        const drawing = document.createElement('entry-drawing') as HTMLElement & {
          show(kind: string, id: string, entry: unknown): boolean;
        };
        drawing.dataset.id = id;
        document.querySelector('main')!.append(drawing);
        const drawn = drawing.show(kind, id, entry);
        return { id, drawn, html: drawing.innerHTML };
      }),
    [kind, entries] as const,
  );
}
