import { expect, type Page } from '@playwright/test';
import { at } from './base-path';

/**
 * How the tests of a kind's drawing compare it with the page (tests/drawing-*.spec.ts): the
 * element a page shows for an entry and the element the admin page draws for the same entry are
 * each described the same way, and the two descriptions have to be equal.
 *
 * A description has three parts, and each is compared.
 *
 * 1. The markup: every element with its tag and its attributes, and every piece of text, in the
 *    order of the page. Compared as written, except for what is listed here, which is the whole
 *    list of what a drawing may differ in. A test of one kind names, in `without`, the attributes
 *    of the entry's own element that it also leaves aside, and says why.
 *
 *    - White space between tags. It is how a component's source happens to be laid out, and
 *      whether it shows depends on the styles (none shows between the parts of a grid, one
 *      space shows between two words). So text is compared with its white space collapsed and
 *      trimmed, and the white space a reader does see is compared in part 2.
 *    - The value of Astro's mark on an element (data-astro-cid-...). The mark has to be there,
 *      or the component's styles do not reach the element. Its value means nothing: the build
 *      writes "true" on an element whose tag is chosen in code (a heading of a set level, a
 *      picture) and nothing on the others.
 *    - Text given in two pieces where the page has one ("a" then "b" for "ab"). A browser shows
 *      both the same.
 *
 * 2. The text as a reader sees it (innerText): what is shown and what is hidden, the spaces
 *    between words and the breaks between lines.
 *
 * 3. The layout: where every element inside stands and how large it is, measured from the
 *    entry's own element. The drawing is given the width the page gives the entry, and every
 *    box has to agree to half a pixel, which is closer than a line is thick.
 */

export interface Described {
  id: string;
  /** Set when the element was not found, or more than one was. */
  problem?: string;
  markup: string;
  text: string;
  /** Each element inside, in order: what it is, then left, top, width and height. */
  boxes: [string, number, number, number, number][];
  /** How wide the entry's own element is, and the list it stands in. */
  width: number;
  listWidth: number;
}

export interface Target {
  id: string;
  /** A CSS selector that finds the entry's element, and only it. */
  selector: string;
}

/** Opens a page of the site and waits until its type is loaded, so that text is measured as set. */
export async function openPage(page: Page, path: string) {
  await page.goto(at(path));
  await page.evaluate(() => document.fonts.ready);
}

/** A CSS selector for an attribute with this value, whatever characters the value holds. */
export const withAttribute = (name: string, value: string) => `[${name}=${JSON.stringify(value)}]`;

/** Describes the element each target names. `without` lists attributes of that element to leave aside. */
export function describeAll(
  page: Page,
  targets: Target[],
  without: string[] = [],
): Promise<Described[]> {
  return page.evaluate(
    ([targets, without]) => {
      const words = (text: string) => text.replace(/\s+/g, ' ').trim();

      function markup(element: Element, depth: number, lines: string[], root: boolean) {
        const attributes = element
          .getAttributeNames()
          .filter((name) => !(root && without.includes(name)))
          .sort()
          .map((name) =>
            name.startsWith('data-astro-cid-')
              ? name
              : `${name}=${JSON.stringify(element.getAttribute(name))}`,
          );
        const indent = '  '.repeat(depth);
        lines.push(`${indent}<${[element.localName, ...attributes].join(' ')}>`);
        let text = '';
        const flush = () => {
          if (words(text)) lines.push(`${indent}  ${JSON.stringify(words(text))}`);
          text = '';
        };
        for (const child of element.childNodes) {
          if (child instanceof Text) text += child.data;
          else if (child instanceof Element) {
            flush();
            markup(child, depth + 1, lines, false);
          }
        }
        flush();
      }

      return targets.map(({ id, selector }) => {
        const found = document.querySelectorAll<HTMLElement>(selector);
        const nothing = { id, markup: '', text: '', boxes: [], width: 0, listWidth: 0 };
        if (found.length !== 1) {
          return { ...nothing, problem: `${found.length} elements match ${selector}` };
        }
        const [element] = found;
        const lines: string[] = [];
        markup(element, 0, lines, true);
        const origin = element.getBoundingClientRect();
        const round = (value: number) => Math.round(value * 100) / 100;
        return {
          id,
          markup: lines.join('\n'),
          text: element.innerText,
          boxes: [element, ...element.querySelectorAll('*')].map((part) => {
            const box = part.getBoundingClientRect();
            const name = `${part.localName}${part.classList.length ? `.${[...part.classList].join('.')}` : ''}`;
            // An element that is not shown has no box, and so no place to compare.
            const shown = part.getClientRects().length > 0;
            return [
              shown ? name : `${name} (not shown)`,
              shown ? round(box.left - origin.left) : 0,
              shown ? round(box.top - origin.top) : 0,
              round(box.width),
              round(box.height),
            ] as [string, number, number, number, number];
          }),
          width: origin.width,
          listWidth: element.closest('ul')?.getBoundingClientRect().width ?? origin.width,
        };
      });
    },
    [targets, without] as const,
  );
}

/**
 * Gives each drawing on the admin page a box of its own of a set width, as a column of the
 * preview would: a plain block, so many pixels wide.
 */
export function setWidths(page: Page, widths: { id: string; width: number }[]) {
  return page.evaluate((widths) => {
    for (const { id, width } of widths) {
      const drawing = [...document.querySelectorAll<HTMLElement>('entry-drawing')].find(
        (candidate) => candidate.dataset.id === id,
      )!;
      drawing.style.display = 'block';
      drawing.style.width = `${width}px`;
    }
  }, widths);
}

/** Holds each drawing to what the page shows for the same entry: markup, text and layout. */
export function expectSame(drawn: Described[], onPage: Described[]) {
  expect(drawn.map(({ id }) => id)).toEqual(onPage.map(({ id }) => id));
  for (const [n, page] of onPage.entries()) {
    const drawing = drawn[n];
    expect(page.problem, `${page.id} on its page`).toBeUndefined();
    expect(drawing.problem, `${page.id} as drawn`).toBeUndefined();
    expect(drawing.markup, `${page.id}: markup`).toBe(page.markup);
    expect(drawing.text, `${page.id}: text as shown`).toBe(page.text);
    expectSameLayout(drawing, page);
  }
}

/** Holds the layout of each drawing to the page's, to half a pixel. */
export function expectSameLayout(drawing: Described, page: Described) {
  expect(page.problem, `${page.id} on its page`).toBeUndefined();
  expect(drawing.problem, `${page.id} as drawn`).toBeUndefined();
  expect(
    drawing.boxes.map(([name]) => name),
    `${page.id}: elements`,
  ).toEqual(page.boxes.map(([name]) => name));
  const apart = page.boxes.flatMap(([name, ...box], n) => {
    const [, ...other] = drawing.boxes[n];
    return box.some((value, side) => Math.abs(value - other[side]) > 0.5)
      ? [`${name}: on the page ${box.join(', ')}; drawn ${other.join(', ')}`]
      : [];
  });
  expect(apart, `${page.id}: layout (left, top, width, height)`).toEqual([]);
}

/**
 * Every part of every drawing stays inside the drawing's own box, and the page does not scroll
 * sideways. Returns what sticks out, as sentences.
 */
export function overflows(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      out.push(`the page scrolls sideways: ${root.scrollWidth} in ${root.clientWidth}`);
    }
    for (const drawing of document.querySelectorAll<HTMLElement>('entry-drawing')) {
      const frame = drawing.getBoundingClientRect();
      for (const part of drawing.querySelectorAll<HTMLElement>('*')) {
        const box = part.getBoundingClientRect();
        // What is not shown has no box. What is wider than its box is found by its scroll width.
        if (box.width === 0 && box.height === 0) continue;
        if (
          box.left < frame.left - 0.5 ||
          box.right > frame.right + 0.5 ||
          part.scrollWidth > part.clientWidth + 1
        ) {
          out.push(
            `${drawing.dataset.id}: ${part.localName}.${part.getAttribute('class') ?? ''} is ${box.left}-${box.right}, ` +
              `${part.scrollWidth} in ${part.clientWidth}; its drawing is ${frame.left}-${frame.right}`,
          );
        }
      }
    }
    return out;
  });
}
