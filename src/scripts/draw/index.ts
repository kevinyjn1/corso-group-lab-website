/**
 * <entry-drawing>: one entry of the content, drawn the way its page on the site draws it.
 *
 *   const drawing = document.createElement('entry-drawing');
 *   place.append(drawing);
 *   const drawn = drawing.show('publications', 'doe2027paper', entry);
 *
 * It draws into itself, in the page, so the page's styles apply. See ./registry.ts.
 */
import { drawerFor, type Entry } from './registry';

// Every drawer in ./kinds/ makes itself known when it is loaded.
import.meta.glob('./kinds/*.ts', { eager: true });

export class EntryDrawing extends HTMLElement {
  /**
   * Draws an entry: `kind` is the folder it is kept in, `id` the name of its file, `entry` what
   * its YAML holds. Says whether it could. A kind with no drawer, or an entry its drawer cannot
   * read, leaves the element empty: a draft may hold anything, and this never throws.
   */
  show(kind: string, id: string, entry: unknown): boolean {
    this.replaceChildren();
    const drawer = drawerFor(kind);
    if (!drawer || typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return false;
    }
    try {
      const drawn = drawer(id, entry as Entry);
      if (!drawn) return false;
      this.append(drawn);
      this.placeHeadings();
      return true;
    } catch {
      this.replaceChildren();
      return false;
    }
  }

  /**
   * A page draws an entry's title as a heading of the level it has on that page. Drawn somewhere
   * else, under a heading of the page that shows the drawing, that level can be wrong. With
   * `under="3"` the drawing's highest heading is announced one level below 3, and the ones under
   * it follow. The elements stay what they are, so they look as they do on their page.
   */
  private placeHeadings() {
    const under = Number(this.getAttribute('under'));
    const headings = [...this.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
    if (!Number.isInteger(under) || under < 1 || headings.length === 0) return;
    const levelOf = (heading: HTMLElement) => Number(heading.tagName.slice(1));
    const highest = Math.min(...headings.map(levelOf));
    for (const heading of headings) {
      heading.setAttribute('aria-level', String(under + 1 + levelOf(heading) - highest));
    }
  }
}

if (!customElements.get('entry-drawing')) customElements.define('entry-drawing', EntryDrawing);
