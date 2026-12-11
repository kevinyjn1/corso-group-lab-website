/** Site-wide configuration: names, navigation, and the facts about the group that are not lists. */

export const site = {
  name: 'Corso Group',
  mark: 'COG',
  university: 'University of Michigan',
  title: 'Corso Group (COG) at the University of Michigan',
  description:
    'The Corso Group at the University of Michigan builds AI that understands what people are doing in the physical world and guides them through it: computer vision, language, and robotics, from surgical video to rural healthcare.',
  email: 'jjcorso@umich.edu',
  location: 'Ann Arbor, Michigan',
  links: {
    github: 'https://github.com/MichiganCOG',
    scholar: 'https://scholar.google.com/citations?hl=en&user=g9bV-_sAAAAJ',
    voxel51: 'https://voxel51.com/',
    cv: 'https://web.eecs.umich.edu/~jjcorso/jcorso-cv.pdf',
    essays: 'https://medium.com/@jasoncorso',
    x: 'https://x.com/_JasonCorso_',
    linkedin: 'https://www.linkedin.com/in/jason-corso/',
    robotics: 'https://robotics.umich.edu/',
    eecs: 'https://eecs.engin.umich.edu/',
    legacy: 'https://web.eecs.umich.edu/~jjcorso/',
  },
  /** Citation figures from Prof. Corso's Google Scholar profile. */
  scholar: { citations: '24K+', hIndex: 53, asOf: 'November 2026' },
  /** Date of the public curriculum vitae that the alumni and course lists were taken from. */
  cv: { asOf: 'April 2025' },
  /** When the list of current members was last checked against the group's own list. */
  roster: { asOf: 'November 2026' },
} as const;

/**
 * The repository on GitHub that holds the site's content, as "owner/name". The admin page
 * (src/pages/admin.astro) reads its public record of drafts and sends requests to it. A build
 * can name another one (CONTENT_REPOSITORY), so the page follows the repository if it moves.
 */
export const contentRepository =
  process.env.CONTENT_REPOSITORY ?? 'kevinyjn1/corso-group-lab-website-content';
if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/.test(contentRepository)) {
  throw new Error(`CONTENT_REPOSITORY must be "owner/name", not "${contentRepository}".`);
}

export const nav = [
  { label: 'Research', path: '/research/' },
  { label: 'VIGIL', path: '/vigil/' },
  { label: 'Publications', path: '/publications/' },
  { label: 'People', path: '/people/' },
  { label: 'Code & Data', path: '/resources/' },
  { label: 'Teaching', path: '/teaching/' },
  { label: 'Media', path: '/media/' },
  { label: 'Join', path: '/join/' },
] as const;

export const pi = {
  name: 'Jason J. Corso',
  titles: [
    'Toyota Professor of Artificial Intelligence',
    'Professor of Robotics',
    'Professor of Electrical Engineering and Computer Science',
    'Co-Founder and Chief Science Officer, Voxel51',
  ],
  bio: [
    'Jason Corso is the Toyota Professor of Artificial Intelligence at the University of Michigan, where he is a Professor of Robotics and of Electrical Engineering and Computer Science. He is also Co-Founder and Chief Science Officer of Voxel51, which builds data infrastructure for physical AI and is the company behind the open-source FiftyOne software.',
    'The Toyota Professorship recognizes his contributions to computer vision, artificial intelligence, and multimodal machine learning, as well as his work translating AI research into real-world applications. He has led projects applying AI to challenges ranging from surgical video analysis to rural healthcare delivery.',
    'His research focuses on cognitive systems and their entangled challenges in vision, language, robotics, and the physical world. Much of his work is on video understanding - video segmentation, activity recognition, and connecting video to natural language.',
    'He received his Ph.D. in Computer Science from The Johns Hopkins University, was a postdoctoral fellow at UCLA, and served on the faculty at SUNY at Buffalo from 2007 to 2014 before joining Michigan.',
  ],
  honors: [
    {
      year: 2025,
      name: 'Toyota Professor of Artificial Intelligence, University of Michigan',
      href: 'https://ece.engin.umich.edu/stories/jason-corso-named-toyota-professor-of-artificial-intelligence',
    },
    { year: 2018, name: 'EECS Outstanding Achievement Award, University of Michigan' },
    { year: 2016, name: 'Best Associate Editor Award, ICRA' },
    { year: 2015, name: 'Google Faculty Research Award' },
    { year: 2011, name: 'SUNY at Buffalo Young Investigator Award' },
    { year: 2010, name: 'Army Research Office Young Investigator Award' },
    { year: 2009, name: 'National Science Foundation CAREER Award' },
    { year: 2009, name: 'DARPA Computer Science Study Group' },
    { year: 2003, name: 'Link Foundation Fellowship in Advanced Simulation and Training' },
  ],
} as const;

/** Agencies and companies that have funded the group, per Prof. Corso's CV. */
export const sponsors = [
  'National Science Foundation',
  'National Institutes of Health',
  'DARPA',
  'ARPA-H',
  'Army Research Office',
  'IARPA',
  'NIST',
  'Toyota Research Institute',
  'Google',
  'Samsung',
] as const;

const base = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Prefix an absolute site path with the configured base path. */
export function href(path: string): string {
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/** True when `current` is `path` or a page beneath it. */
export function isActive(current: string, path: string): boolean {
  const target = href(path);
  return current === target || current.startsWith(target);
}
