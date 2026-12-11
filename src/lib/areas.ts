/**
 * Which releases (datasets and software) the Research page names under a research area.
 *
 * The page chooses them with this (src/pages/research.astro), and so does the admin page's
 * drawing of an area in a draft (src/scripts/draw/kinds/areas.ts), so the two cannot come to
 * choose differently. Nothing here needs the build: it runs in a browser as it is.
 */

/** A release, as an area names it: its id, and the area it belongs to first and foremost. */
export interface Release {
  id: string;
  topic: string;
}

/**
 * The releases of an area, out of all of them given newest first: the ones its entry lists, in
 * the entry's order, or without such a list its five newest. An id that names no release is
 * passed over.
 */
export function releasesOf<R extends Release>(
  area: { id: string; releases?: string[] },
  all: R[],
): R[] {
  return area.releases
    ? area.releases.flatMap((id) => all.filter((release) => release.id === id))
    : all.filter((release) => release.topic === area.id).slice(0, 5);
}
