/**
 * What the People page says about a person: which of its lists they are on, and the words of
 * their entry there.
 *
 * The page builds its lists from this (src/pages/people.astro), and so does the admin page's
 * drawing of a person in a draft (src/scripts/draw/kinds/people.ts), so the two cannot come to
 * say different things. Nothing here needs the build: it runs in a browser as it is.
 */

export const ROLES = ['pi', 'phd', 'ms', 'undergrad', 'postdoc', 'staff', 'collaborator'] as const;
export const STATUSES = ['current', 'alumni'] as const;
export const INSTITUTIONS = ['michigan', 'buffalo'] as const;

/** A person's entry, as the content rules (src/content.config.ts) hand it on. */
export interface PersonData {
  name: string;
  role: (typeof ROLES)[number];
  status: (typeof STATUSES)[number];
  institution: (typeof INSTITUTIONS)[number];
  program?: string;
  year?: number;
  focus?: string;
  affiliation?: string;
  thesis?: string;
  firstPosition?: string;
  currentPosition?: string;
  note?: string;
}

/** The lists of the People page. */
export type PersonList =
  | 'students'
  | 'undergraduates'
  | 'staff'
  | 'collaborators'
  | 'graduates'
  | 'masters'
  | 'formerUndergraduates';

/**
 * The list a person is on. The principal investigator is on none: the block that opens the page
 * is written in src/lib/site.ts. Nor is anyone whose role and status have no list, such as a
 * current master's student or a former collaborator: the page does not show them.
 */
export function listOf({
  role,
  status,
}: Pick<PersonData, 'role' | 'status'>): PersonList | undefined {
  if (status === 'current') {
    if (role === 'phd') return 'students';
    if (role === 'undergrad') return 'undergraduates';
    if (role === 'postdoc' || role === 'staff') return 'staff';
    if (role === 'collaborator') return 'collaborators';
    return undefined;
  }
  if (role === 'phd') return 'graduates';
  if (role === 'ms') return 'masters';
  if (role === 'undergrad') return 'formerUndergraduates';
  return undefined;
}

/** A program's catalog code, as a name a visitor from outside Michigan can read. */
const PROGRAMS: Record<string, string> = { ROB: 'Robotics' };

/** Where a degree was earned: the school, and the program where the entry names one. */
function degreeFrom({ institution, program }: PersonData): string {
  const school = institution === 'buffalo' ? 'Buffalo' : 'Michigan';
  return program ? `${school} ${PROGRAMS[program] ?? program}` : school;
}

/** A Ph.D. student's card: the name, a line about the degree, and what they work on. */
export interface PersonCardWords {
  name: string;
  role: string;
  focus?: string;
}

export function cardOf(person: PersonData): PersonCardWords {
  return {
    name: person.name,
    role: person.year ? `Ph.D. student, degree expected ${person.year}` : 'Ph.D. student',
    focus: person.focus,
  };
}

/** One line of a list of names: the name, and a short note at the end of the line. */
export interface PersonRowWords {
  name: string;
  note?: string;
}

/**
 * The note says what the list's heading does not: a collaborator's place, which of "Researchers
 * and staff" a person is, or a graduate's degree and year.
 */
export function rowOf(person: PersonData): PersonRowWords {
  const { name, role, status, year } = person;
  if (status === 'alumni') {
    return { name, note: year ? `${degreeFrom(person)}, ${year}` : degreeFrom(person) };
  }
  if (role === 'collaborator') return { name, note: person.affiliation };
  if (role === 'postdoc') return { name, note: 'Postdoctoral fellow' };
  if (role === 'staff') return { name, note: 'Staff' };
  return { name };
}

/** A Ph.D. graduate: when and where, the dissertation, and the positions since. */
export interface PersonThesisWords {
  year?: string;
  from: string;
  name: string;
  thesis?: string;
  note?: string;
  positions: { label: string; place: string }[];
}

export function thesisOf(person: PersonData): PersonThesisWords {
  const positions = [
    { label: 'After the Ph.D.', place: person.firstPosition },
    { label: 'Later', place: person.currentPosition },
  ];
  return {
    year: person.year ? String(person.year) : undefined,
    from: degreeFrom(person),
    name: person.name,
    thesis: person.thesis,
    note: person.note,
    positions: positions.filter((position): position is { label: string; place: string } =>
      Boolean(position.place),
    ),
  };
}

/** The letters shown where a person has no portrait: the first letters of two of their names. */
export function initials(name: string): string {
  return name
    .split(' ')
    .filter((part) => /^[A-Z][a-z]/.test(part))
    .map((part) => part[0])
    .join('')
    .slice(0, 2);
}

/** What a portrait is described as, for people who cannot see it. */
export const portraitAlt = (name: string) => `Portrait of ${name}`;
