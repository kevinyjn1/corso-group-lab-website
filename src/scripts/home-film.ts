/**
 * The film in the home page's opening (src/components/HomeFilm.astro).
 *
 * The frame holds a still, the film's first frame, with an empty video over it. The video is
 * given its address only when it first plays: the full-size film on a wide screen, the smaller
 * copy on a narrow one. So a visitor who asks for reduced motion, or to save data, fetches no
 * film unless they press Play. The film plays while it is on screen and stops when it leaves.
 * One button, on the film's corner, holds it still, and that choice outlasts scrolling.
 */

/** The width from which the full-size film is fetched. Below it, the smaller copy. */
const WIDE = '(min-width: 48rem)';

export function mountHomeFilm() {
  const figure = document.querySelector<HTMLElement>('[data-home-film]');
  const frame = figure?.querySelector<HTMLElement>('[data-home-film-frame]');
  const video = frame?.querySelector('video');
  const button = figure?.querySelector<HTMLButtonElement>('[data-home-film-toggle]');
  if (!figure || !frame || !video || !button || figure.dataset.mounted) return;
  figure.dataset.mounted = 'true';

  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const saving =
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData ===
    true;

  // For visitors who ask for reduced motion or to save data, the film starts held, and plays
  // only if they ask.
  let held = still.matches || saving;
  let visible = false;

  const sync = () => {
    if (visible && !held) {
      if (!video.getAttribute('src')) {
        const file = window.matchMedia(WIDE).matches ? video.dataset.src : video.dataset.srcSmall;
        if (file) video.src = file;
      }
      // A refused play (a browser that blocks it, a tab in the background) leaves the still up.
      video.play().catch(() => undefined);
    } else {
      video.pause();
    }
    // The button shows what pressing it does (the icons are in HomeFilm.astro).
    button.toggleAttribute('data-held', held);
    button.setAttribute('aria-label', held ? 'Play the film' : 'Pause the film');
  };

  // The still stays in view until the film has a frame of its own to show.
  video.addEventListener('loadeddata', () => video.setAttribute('data-ready', ''), { once: true });

  button.addEventListener('click', () => {
    held = !held;
    sync();
  });
  still.addEventListener('change', () => {
    held = still.matches || saving;
    sync();
  });

  new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting;
      sync();
    },
    { threshold: 0.25 },
  ).observe(frame);

  button.hidden = false;
  sync();
}
