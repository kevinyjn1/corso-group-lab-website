/**
 * The wall of clips that opens the home page (src/components/ClipWall.astro).
 *
 * Each tile is a still, the first frame of its clip, with an empty video over it. A clip is
 * given its address only when the wall first plays, so a phone, or a visitor who asks for
 * reduced motion, never fetches one. The wall plays while it is on screen and stops when it
 * leaves. One button holds all six still, and that choice outlasts scrolling.
 */

/** The width from which the clips play. The component's style sheet hides them below it. */
const WIDE = '(min-width: 48rem)';

export function mountClipWall() {
  const wall = document.querySelector<HTMLElement>('[data-clip-wall]');
  const tiles = wall?.querySelector<HTMLElement>('[data-clip-wall-tiles]');
  const button = wall?.querySelector<HTMLButtonElement>('[data-clip-wall-toggle]');
  if (!wall || !tiles || !button || wall.dataset.mounted) return;
  wall.dataset.mounted = 'true';

  const videos = [...tiles.querySelectorAll('video')];
  const wide = window.matchMedia(WIDE);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  // For visitors who ask for reduced motion the wall starts held, and plays only if they ask.
  let held = still.matches;
  let visible = false;

  const sync = () => {
    const playing = wide.matches && visible && !held;
    for (const video of videos) {
      if (playing) {
        if (!video.src && video.dataset.src) video.src = video.dataset.src;
        // A refused play (a browser that blocks it, a tab in the background) leaves the still up.
        video.play().catch(() => undefined);
      } else {
        video.pause();
      }
    }
    // Where no clip plays there is nothing to pause.
    button.hidden = !wide.matches;
    button.textContent = held ? 'Play' : 'Pause';
    button.setAttribute('aria-label', held ? 'Play the clips' : 'Pause the clips');
  };

  for (const video of videos) {
    // The still stays in view until the clip has a frame of its own to show.
    video.addEventListener('loadeddata', () => video.setAttribute('data-ready', ''), {
      once: true,
    });
  }

  button.addEventListener('click', () => {
    held = !held;
    sync();
  });
  wide.addEventListener('change', sync);
  still.addEventListener('change', () => {
    held = still.matches;
    sync();
  });

  new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting;
      sync();
    },
    { threshold: 0.25 },
  ).observe(tiles);

  sync();
}
