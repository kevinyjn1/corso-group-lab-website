import type { ImageMetadata } from 'astro';

/**
 * The portraits the site has, by the id of the person each shows: an image in src/assets/people/
 * named after the person's file in the content's people/ folder (for example jason-corso.jpg).
 */
const files = import.meta.glob<{ default: ImageMetadata }>(
  '../assets/people/*.{jpg,jpeg,png,webp,avif}',
  { eager: true },
);

export const portraits = new Map(
  Object.entries(files).map(([path, file]) => [
    path
      .split('/')
      .pop()!
      .replace(/\.[^.]+$/, ''),
    file.default,
  ]),
);
