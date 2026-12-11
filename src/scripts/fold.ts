/**
 * Folded sections (src/components/FoldButton.astro).
 *
 * A section marked `data-fold` is folded until it also carries `data-open`: the style sheet
 * leaves its `.fold-part` elements out. The section's button opens it and folds it back.
 *
 * A link to a section, or to anything inside one, opens that section, whether the visitor
 * arrives by it or follows it on the page, so a link always shows what its words name. The
 * sections a visitor opened are kept with the page's place in the browser's history, so
 * coming back to the page, or loading it again, shows it as they left it.
 */

/** Where the open sections are kept in the history entry's state. */
const KEY = 'openSections';

const folds = () => [...document.querySelectorAll<HTMLElement>('[data-fold]')];
const sectionOf = (el: Element | null) => el?.closest<HTMLElement>('[data-fold]') ?? null;

function set(section: HTMLElement, open: boolean) {
  const button = section.querySelector<HTMLButtonElement>('[data-fold-toggle]');
  section.toggleAttribute('data-open', open);
  button?.setAttribute('aria-expanded', String(open));
  const word = button?.querySelector('[data-fold-word]');
  if (word) word.textContent = open ? 'Show less' : 'Show more';
}

function remember() {
  const open = folds()
    .filter((section) => section.id && section.hasAttribute('data-open'))
    .map((section) => section.id);
  const state: unknown = history.state;
  try {
    history.replaceState({ ...(state && typeof state === 'object' ? state : {}), [KEY]: open }, '');
  } catch {
    // A browser that will not keep it only forgets which sections were open.
  }
}

function restore() {
  const state: unknown = history.state;
  const open = state && typeof state === 'object' ? (state as Record<string, unknown>)[KEY] : [];
  if (!Array.isArray(open)) return;
  for (const section of folds()) {
    if (open.includes(section.id)) set(section, true);
  }
}

/** The element a link's `#name` points at. */
function targetOf(hash: string) {
  try {
    return hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
  } catch {
    return null;
  }
}

/**
 * Opens the folded section that holds `target`. Says whether `target` was out of the page
 * until then: the browser cannot have gone to it, so the caller has to.
 */
function open(target: Element | null) {
  const section = sectionOf(target);
  if (!target || !section || section.hasAttribute('data-open')) return false;
  const wasLeftOut = target.getClientRects().length === 0;
  set(section, true);
  remember();
  return wasLeftOut;
}

function reveal() {
  const target = targetOf(window.location.hash);
  if (open(target)) target?.scrollIntoView();
}

let mounted = false;

export function mountFolds() {
  if (mounted) return;
  mounted = true;

  document.addEventListener('click', (event) => {
    const el = event.target instanceof Element ? event.target : null;

    const button = el?.closest('[data-fold-toggle]');
    const section = sectionOf(button ?? null);
    if (button && section) {
      set(section, !section.hasAttribute('data-open'));
      remember();
      return;
    }

    // A link to a place on this page: its section is opened first, and the browser then goes
    // there as it would have. This also covers a link followed a second time.
    const link = el?.closest<HTMLAnchorElement>('a[href]');
    const here = window.location;
    if (link && link.origin === here.origin && link.pathname === here.pathname) {
      open(targetOf(link.hash));
    }
  });

  // A new place on the page is a new entry in the history, which starts with nothing kept.
  window.addEventListener('hashchange', () => {
    reveal();
    remember();
  });
  restore();
  reveal();
}
