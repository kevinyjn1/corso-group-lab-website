import type { Release } from './areas';
import { getResources } from './content';
import { href } from './site';

/** A release with what a research area shows of it: its name, as a link to it on Code & Data. */
export interface ReleaseLink extends Release {
  name: string;
  href: string;
}

/**
 * Every release, newest first, for the Research page to choose an area's from
 * (`releasesOf` in ./areas.ts). The admin page is handed the same list, to draw an area with.
 */
export async function getReleaseLinks(): Promise<ReleaseLink[]> {
  return (await getResources()).map((resource) => ({
    id: resource.id,
    topic: resource.data.topics[0],
    name: resource.data.name,
    href: href(`/resources/#${resource.id}`),
  }));
}
