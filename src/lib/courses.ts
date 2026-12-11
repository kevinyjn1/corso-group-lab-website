/**
 * What the Teaching page says about a course: its row in its school's list, and, for the course
 * being taught now, the block at the top of the page.
 *
 * The page sets its courses from this (src/pages/teaching.astro), and so does the admin page's
 * drawing of a course in a draft (src/scripts/draw/kinds/courses.ts), so the two cannot come to
 * say different things. Nothing here needs the build: it runs in a browser as it is.
 */

export const INSTITUTIONS = ['michigan', 'buffalo'] as const;

/** A course's entry, as the content rules (src/content.config.ts) hand it on. */
export interface CourseData {
  code: string;
  title: string;
  institution: (typeof INSTITUTIONS)[number];
  terms: string[];
  summary?: string;
  url?: string;
  urlTerm?: string;
  current: boolean;
  with?: string;
  links: { label: string; href: string }[];
}

/** A course's row: its code, its title and what it covers, and the terms it was taught. */
export interface CourseRowWords {
  code: string;
  title: string;
  /** Where the title leads, when the course has one page for every term. */
  href?: string;
  summary?: string;
  /** Newest first. The one term whose own page is on the web is a link. */
  terms: { term: string; href?: string }[];
}

export function rowOf(course: CourseData): CourseRowWords {
  const { url, urlTerm } = course;
  return {
    code: course.code,
    title: course.title,
    // A page that belongs to one term is linked from that term, so no link promises more than
    // it opens.
    href: urlTerm ? undefined : url,
    // The course being taught now is described in full at the top of the page.
    summary: course.current ? undefined : course.summary,
    terms: course.terms.map((term) => ({ term, href: term === urlTerm ? url : undefined })),
  };
}

/** The course being taught now, as the block at the top of the page. */
export interface CourseLatestWords {
  title: string;
  /** The term, the course's number, and who it is taught with, in a sentence. */
  facts: string;
  summary?: string;
  /** The course's own page, behind the block's button. */
  href?: string;
  links: { label: string; href: string }[];
}

export function latestOf(course: CourseData): CourseLatestWords {
  const taughtWith = course.with ? `, taught with ${course.with}` : '';
  return {
    title: course.title,
    // Named so that it stays true after the term ends.
    facts: `Latest course, ${course.terms[0]}. ${course.code}${taughtWith}.`,
    summary: course.summary,
    href: course.url,
    links: course.links,
  };
}
