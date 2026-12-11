/**
 * Drawings of entries: how the site shows one entry of its content (a paper, a person, a talk),
 * drawn in the browser for the admin page's preview of a draft.
 *
 * A page of the site draws its entries when the site is built. A draft is not built yet, so the
 * preview draws its entries here, with the same markup and under the same styles. Each kind of
 * entry has a drawer in ./kinds/, named after the folder its entries are kept in. Tests hold
 * every drawer to its page: each entry of the sample content has to come out as its page shows it.
 */

/**
 * An entry as its YAML file gives it, before the content rules (src/content.config.ts) have read
 * it. A draft can hold anything, so nothing about it is promised: a drawer reads each field with
 * the helpers below and returns null when a field it cannot do without is missing.
 */
export type Entry = Record<string, unknown>;

/** Draws one entry the way its page does. `id` is the name of its file, without ".yaml". */
export type Drawer = (id: string, entry: Entry) => HTMLElement | null;

const drawers = new Map<string, Drawer>();

/** Makes a drawer known for one kind of entry, named as its folder is ("publications"). */
export function register(kind: string, drawer: Drawer) {
  drawers.set(kind, drawer);
}

export const drawerFor = (kind: string) => drawers.get(kind);

/*
 * Reading a field the way the content rules read it: a box left empty arrives as "" or as
 * nothing at all, and both mean "not given".
 */

/** A value, or undefined when it was not given. */
export const given = <T>(value: T | '' | null | undefined): T | undefined =>
  value === '' || value === null || value === undefined ? undefined : value;

/** Text with the spaces around it removed, or undefined when there is none. */
export const words = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** A list of phrases, without the rows left empty. */
export const phrases = (value: unknown): string[] =>
  Array.isArray(value) ? value.map(words).filter((item) => item !== undefined) : [];

/** A whole number, or undefined. */
export const whole = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) ? value : undefined;

/** A date as text, such as "2026-08" or "2026-08-26", however the YAML reader took it. */
export const dateText = (value: unknown): string | undefined => {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === 'number' ? String(value) : words(value);
};

/**
 * A link a visitor can follow: http or https only, as the content rules require. Anything else
 * (a `javascript:` address, say) is treated as not given.
 */
export const link = (value: unknown): string | undefined => {
  const text = words(value);
  if (!text) return undefined;
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol) ? text : undefined;
  } catch {
    return undefined;
  }
};

type Child = Node | string | false | null | undefined;

/**
 * Builds an element. What comes from an entry is only ever set as text or as an attribute's
 * value, never read as markup.
 */
export function h(
  tag: string,
  attributes: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElement {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === true) element.setAttribute(name, '');
    else if (typeof value === 'string') element.setAttribute(name, value);
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
}

/**
 * What the build left on the page for one kind (src/components/drawings/): a <template> marked
 * `data-drawing="<kind>"`. A drawer takes from it whatever only the build knows, such as the
 * mark Astro puts on a component's elements so that its styles reach them.
 */
export const pattern = (kind: string): DocumentFragment | undefined =>
  document.querySelector<HTMLTemplateElement>(`template[data-drawing="${kind}"]`)?.content;

/**
 * The mark Astro puts on a component's elements so that the component's styles reach them, read
 * from an element the build drew (one inside a kind's <template>, see `pattern`). A drawer passes
 * it to `h` for every element it makes in that component's place.
 */
export const markOf = (element: Element): Record<string, string> =>
  Object.fromEntries(
    element
      .getAttributeNames()
      .filter((name) => name.startsWith('data-astro-cid-'))
      .map((name) => [name, '']),
  );
