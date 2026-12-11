import { getCollection, type CollectionEntry } from 'astro:content';
import { TYPE_LABELS as typeLabels } from './labels';

// The words for values of the content are kept where a browser can use them too.
export { LINK_LABELS, MEDIA_KINDS, formatDate } from './labels';

export type Publication = CollectionEntry<'publications'>;
export type Person = CollectionEntry<'people'>;
export type Area = CollectionEntry<'areas'>;
export type Resource = CollectionEntry<'resources'>;
export type Course = CollectionEntry<'courses'>;
export type Topic = Area['id'];

/** Newest first: by year, then by month when known, then alphabetically by title. */
export function byRecency(a: Publication, b: Publication): number {
  return (
    b.data.year - a.data.year ||
    (b.data.date ?? '').localeCompare(a.data.date ?? '') ||
    a.data.title.localeCompare(b.data.title)
  );
}

export async function getPublications(): Promise<Publication[]> {
  return (await getCollection('publications')).sort(byRecency);
}

export async function getAreas(): Promise<Area[]> {
  return (await getCollection('areas')).sort((a, b) => a.data.order - b.data.order);
}

/** The name of each research area, by its key, as the legend and the filters show it. */
export async function getAreaNames(): Promise<Map<string, string>> {
  return new Map((await getAreas()).map((area) => [area.id, area.data.short]));
}

export async function getResources(): Promise<Resource[]> {
  return (await getCollection('resources')).sort(
    (a, b) => b.data.year - a.data.year || a.data.name.localeCompare(b.data.name),
  );
}

export async function getCourses(): Promise<Course[]> {
  return (await getCollection('courses')).sort((a, b) => a.data.order - b.data.order);
}

export type MediaItem = CollectionEntry<'media'>;

/** Media, newest first; items with no stated date come last. */
export async function getMedia(): Promise<MediaItem[]> {
  return (await getCollection('media')).sort(
    (a, b) =>
      (b.data.date ?? '').localeCompare(a.data.date ?? '') ||
      a.data.title.localeCompare(b.data.title),
  );
}

export async function getPeople(): Promise<Person[]> {
  return (await getCollection('people')).sort(
    (a, b) => (b.data.year ?? 0) - (a.data.year ?? 0) || a.data.name.localeCompare(b.data.name),
  );
}

/** Peer-reviewed work: conference papers, journal articles, and book chapters. */
export function isPeerReviewed(pub: Publication): boolean {
  return ['conference', 'journal', 'chapter'].includes(pub.data.type);
}

/** Every kind of paper the content rules allow has its word. */
export const TYPE_LABELS: Record<Publication['data']['type'], string> = typeLabels;

/** Round down to a friendly "200+" style figure. */
export function approx(count: number, step = 10): string {
  return `${Math.floor(count / step) * step}+`;
}
