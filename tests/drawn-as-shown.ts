import type { Page } from '@playwright/test';

/**
 * How the tests of the drawings (tests/drawing-people.spec.ts and its neighbors) compare a
 * drawing of an entry with what the entry's own page shows: both are described by one function,
 * run in the browser, and the two descriptions have to agree.
 */

/** An element as a browser shows it: what it is made of, what it says, and where its parts are. */
export interface Shown {
  /**
   * The element and everything in it: each element's name and all of its attributes, and each
   * piece of text, one to a line.
   *
   * The only thing set aside is white space around a piece of text. The build leaves a space
   * where the source of a page had a line break, a drawer leaves none, and a browser draws none
   * of it at the start of a block or between two blocks. The spaces a reader does see are in
   * `text`, which is compared as well, so a space gone missing between two words, or one too
   * many before a comma, is still caught.
   */
  markup: string;
  /** The text as the browser sets it, with the spaces and line breaks a reader sees. */
  text: string;
  /**
   * The box of the element and of each element in it, in the order of the markup: left and top
   * measured from the element's own corner, then width and height, in pixels.
   */
  boxes: number[][];
}

/**
 * The function that describes an element, kept in the page so that a test's own code there can
 * call it. It is gone when the page loads another address: ask for it again after `goto`.
 */
export const describer = (page: Page) =>
  page.evaluateHandle(() => (root: Element): Shown => {
    const spell = (node: Node, depth: number): string[] => {
      const indent = '  '.repeat(depth);
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
        return text ? [`${indent}${JSON.stringify(text)}`] : [];
      }
      if (!(node instanceof Element)) return [];
      const attributes = [...node.attributes]
        .map((attribute) => ` ${attribute.name}=${JSON.stringify(attribute.value)}`)
        .sort()
        .join('');
      return [
        `${indent}<${node.tagName.toLowerCase()}${attributes}>`,
        ...[...node.childNodes].flatMap((child) => spell(child, depth + 1)),
      ];
    };
    const corner = root.getBoundingClientRect();
    return {
      markup: spell(root, 0).join('\n'),
      text: (root as HTMLElement).innerText,
      boxes: [root, ...root.querySelectorAll('*')].map((element) => {
        const box = element.getBoundingClientRect();
        return [box.x - corner.x, box.y - corner.y, box.width, box.height].map(
          (length) => Math.round(length * 100) / 100,
        );
      }),
    };
  });

/**
 * The largest difference between two sets of boxes, in pixels, with the box it was found on
 * (0 is the element itself). `skip` names measures that are not compared, as "box:measure",
 * where measure 0 to 3 is left, top, width, height.
 */
export function apart(a: number[][], b: number[][], skip: string[] = []) {
  let worst = { by: a.length === b.length ? 0 : Infinity, box: -1 };
  for (const [i, box] of a.entries()) {
    for (const [j, length] of box.entries()) {
      if (skip.includes(`${i}:${j}`)) continue;
      const by = Math.abs(length - (b[i]?.[j] ?? Infinity));
      if (by > worst.by) worst = { by, box: i };
    }
  }
  return worst;
}
