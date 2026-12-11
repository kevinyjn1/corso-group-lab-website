/**
 * The picture shown with a link to the site wherever links are previewed: in a chat, in mail,
 * on a social site. It is the group's mark on its Michigan blue, the same for every page.
 * src/pages/link-preview.png.ts draws it, and src/layouts/Base.astro names it on every page.
 */
export const linkPreview = {
  /** Where the picture is on the site. */
  path: '/link-preview.png',
  /** The size link previews ask for: 1.91 to 1. */
  width: 1200,
  height: 630,
  /** What it shows, for people who cannot see it. */
  alt: "The Corso Group's mark: a maize gear whose hub is an eye, on Michigan blue.",
} as const;
