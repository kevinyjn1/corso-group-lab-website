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
      return true;
    } catch {
      this.replaceChildren();
      return false;
    }
  }
}

if (!customElements.get('entry-drawing')) customElements.define('entry-drawing', EntryDrawing);
