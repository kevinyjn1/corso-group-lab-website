/**
 * The words the site shows for values of the content: the kind of a paper, the name of a link,
 * a date. Nothing here reads the content, so a browser can use these as well as the build: the
 * admin page's drawings of entries (src/scripts/draw/) say the same words as the pages do.
 */

export const TYPE_LABELS = {
  conference: 'Conference',
  journal: 'Journal',
  preprint: 'Preprint',
  report: 'Report',
  chapter: 'Book chapter',
  thesis: 'Thesis',
} as const;

/** The links a paper can have, in the order its row shows them. */
export const LINK_LABELS: Record<string, string> = {
  pdf: 'PDF',
  arxiv: 'arXiv',
  doi: 'DOI',
  link: 'Link',
  code: 'Code',
  data: 'Data',
  project: 'Project',
  poster: 'Poster',
  slides: 'Slides',
  video: 'Video',
};

export const MEDIA_KINDS = {
  video: { one: 'Video', many: 'Talks and video' },
  podcast: { one: 'Podcast', many: 'Podcasts and interviews' },
  press: { one: 'Press', many: 'In the press' },
  essay: { one: 'Essay', many: 'Essays and op-eds' },
} as const;

/** The kinds of release the Code & Data page lists, each under its heading. */
export const RESOURCE_KINDS = {
  dataset: 'Datasets & benchmarks',
  software: 'Software',
} as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-08-26" as "Aug 2026"; a bare year stays a year, and so does a month there is none of. */
export function formatDate(date: string | undefined): string {
  if (!date) return '';
  const [year, month] = date.split('-');
  const name = MONTHS[Number(month) - 1];
  return name ? `${name} ${year}` : year;
}
