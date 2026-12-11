/**
 * What one row of a list of papers says, worked out from the paper's fields.
 *
 * PubItem draws the row when the site is built. The admin page draws the same row in the browser
 * for a paper in a draft (src/scripts/draw/kinds/publications.ts). Both ask here, so the two
 * cannot come to say different things.
 */
import { LINK_LABELS, TYPE_LABELS } from './labels';

/** The fields of a paper that its row shows, as the content rules leave them. */
export interface Paper {
  title: string;
  authors: string[];
  year: number;
  type: keyof typeof TYPE_LABELS;
  venue: string;
  venueShort?: string;
  note?: string;
  topics: string[];
  links: Partial<Record<string, string>>;
}

/** A name as the lists of authors write it: "Jason J. Corso" as "J. J. Corso". */
export const asAuthor = (name: string) => name.replace(/^(\w)\w+ (\w)\. /, '$1. $2. ');

/**
 * A paper by a large consortium names its first three authors and counts the rest, so one row
 * does not run to ten lines.
 */
const MANY_AUTHORS = 12;

/** @param piName The group's lead, as the lists of authors write the name. */
export function pubRow(paper: Paper, piName: string) {
  const named = paper.authors.length > MANY_AUTHORS ? paper.authors.slice(0, 3) : paper.authors;
  const others = paper.authors.length - named.length;
  return {
    /** Where it appeared, in a word: the venue's abbreviation, or else the kind of paper. */
    badge: paper.venueShort ?? TYPE_LABELS[paper.type],
    /** The authors the row names, and how many more it only counts. */
    named,
    others,
    /** The lead is named after the count when the count would otherwise hide the name. */
    piAmongOthers: others > 0 && !named.includes(piName) && paper.authors.includes(piName),
    /** Every author, for the pointer to show over a list that was cut short. */
    everyAuthor: others > 0 ? paper.authors.join(', ') : undefined,
    /** A preprint's badge and its link already say where it is, so its venue line is left out. */
    showVenue: paper.type !== 'preprint' || Boolean(paper.note),
    /** The links the paper has, in the order of LINK_LABELS, each with its name. */
    links: Object.entries(LINK_LABELS).flatMap(([kind, label]) => {
      const href = paper.links[kind];
      return href ? [{ label, href }] : [];
    }),
  };
}
