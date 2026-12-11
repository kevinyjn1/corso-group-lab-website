/**
 * The mark of a component.
 *
 * Astro writes a component's styles against a mark it puts on each of the component's elements
 * (an attribute named data-astro-cid-...), and only the build knows what it is. A drawer builds a
 * component's markup by hand, so it copies the mark from the component as the build drew it: an
 * element of the pattern the build left for its kind (see `pattern` in ./registry.ts).
 */
import { h } from './registry';

/**
 * `h`, with the mark of one component on every element it builds. `like` is an element of that
 * component in the pattern. Without it there is nothing to copy the mark from, the drawing
 * would be set without its styles, and the drawer should draw nothing.
 */
export function marked(like: Element | null | undefined): typeof h | undefined {
  if (!like) return undefined;
  const marks = Object.fromEntries(
    [...like.attributes]
      .filter((attribute) => attribute.name.startsWith('data-astro-cid-'))
      .map((attribute) => [attribute.name, attribute.value]),
  );
  return (tag, attributes = {}, ...children) => h(tag, { ...attributes, ...marks }, ...children);
}
