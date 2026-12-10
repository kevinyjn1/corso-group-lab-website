/**
 * The "stale" part of the monthly review: entries that time has overtaken.
 *
 * Most of what goes wrong on a site like this one goes wrong without anyone touching it. A
 * student's expected year passes, a term ends, a preprint is published, and the entry still says
 * what was true on the day it was written. This script reads the content and today's date, and
 * nothing else, and points out each such entry in one plain sentence for a person to look at.
 * It proposes nothing, changes nothing, and never uses the network.
 *
 * What it points out. Each rule has a short name, used in the result and in the settings:
 * - student-year: a current member whose expected year of finishing has passed. From the month
 *   of graduation in that year itself it says, more softly, that they may have graduated.
 * - course-current: a course marked as being taught now whose newest term has ended. A term the
 *   script cannot read is never called ended: a note says that it could not be read.
 * - old-preprint: a preprint between two ages, which may have appeared at a venue since. A
 *   younger one has had little time to be published. An older one that was never published has
 *   settled as a preprint, and asking about it again every month would be noise: those are
 *   only counted, in a note. The newest come first and the list is capped; a note counts the
 *   rest.
 * - featured: featured talks and essays whose numbers tie or skip, and a set of featured items
 *   with nothing recent in it.
 * - future-date: a paper, talk or article dated after today, which is probably a typing mistake.
 * - person-twice: one name twice in the same list of people.
 * - preprint-published: a preprint whose title is also on the list as a published paper.
 *
 * Each flag is marked "likely" (almost certainly out of date) or "check" (deserves a look).
 * What a maintainer can switch off and tune is listed under DEFAULTS below.
 *
 * Usage: node scripts/review/stale.mjs --content content --out <file.json> [--today YYYY-MM-DD]
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { normalizeTitle, readArgs, readSources, writeJson } from './lib.mjs';

/** Every rule and the function that applies it, in the order their flags are listed. */
const CHECKS = {
  'student-year': studentYear,
  'course-current': courseCurrent,
  'old-preprint': oldPreprint,
  featured: featuredMedia,
  'future-date': futureDate,
  'person-twice': personTwice,
  'preprint-published': preprintPublished,
};

/** The names of the rules. */
export const RULES = Object.keys(CHECKS);

/** What a maintainer can set in scripts/review/sources/stale.json, and what is used otherwise. */
const DEFAULTS = {
  /** A rule set to false here is not run, and a note says so. */
  rules: Object.fromEntries(RULES.map((rule) => [rule, true])),
  /** The month, 1 to 12, from which a student who expected to finish this year may have. */
  graduationMonth: 9,
  /**
   * The day each term ends, as "MM-DD". These are the terms of the University of Michigan. A
   * term whose name is not listed here cannot be read, and is never called ended.
   */
  termEnds: { Winter: '04-30', Spring: '06-30', Summer: '08-31', Fall: '12-20' },
  /** A preprint older than this many months is pointed out... */
  preprintMonths: 12,
  /**
   * ...until it is older than this many months. By then a paper that was going to appear at a
   * venue has, so the preprint is treated as settled and is no longer pointed out.
   */
  preprintSettledMonths: 36,
  /** At most this many old preprints are listed, the newest first. */
  maxPreprints: 15,
  /** Featured media are pointed out when the newest of them is older than this many months. */
  featuredMonths: 12,
  /**
   * Entries a person has looked at and found right as they are, by rule, for example
   * { "old-preprint": ["publications/li2024handi.yaml"] }. They are not flagged again.
   */
  checked: {},
};

/** The folders of the content this part reads. */
const FOLDERS = ['people', 'courses', 'publications', 'media'];

/** The longest a name, a title, and a file name may run inside a sentence. */
const NAME = 60;
const TITLE = 80;
const FILE = 60;

/**
 * @param {{ content: string, today: string, sources?: Record<string, unknown> }} options
 *   The content's folder, today's date as "YYYY-MM-DD", and the settings.
 * @returns {Promise<{
 *   kind: 'stale', checkedAt: string, asked: string[], notes: string[],
 *   flags: { rule: string, entry: string, what: string, weight: 'check' | 'likely' }[],
 *   counts: Record<string, number>,
 * }>}
 */
export async function findStale({ content, today, sources }) {
  const now = typeof today === 'string' ? readWhen(today) : null;
  if (!now || now.day === null) {
    throw new Error(`Today's date must look like 2026-12-01, and "${plain(today, 40)}" does not.`);
  }

  // Notes are kept in three lists and joined in this order, because a reader may be shown only
  // the first few: what could not be read, what the rules have to say, and the settings.
  const unread = [];
  const said = [];
  const setup = [];
  const settings = readSettings(sources, setup);

  const context = { now, settings, notes: said, missing: new Set() };
  for (const folder of FOLDERS) {
    const entries = await readFolder(content, folder, unread);
    if (!entries) context.missing.add(folder);
    context[folder] = entries ?? [];
  }

  const flags = [];
  /** @type {Record<string, number>} */
  const counts = {};
  let leftOut = 0;
  for (const rule of RULES) {
    if (!settings.rules[rule]) continue;
    const found = CHECKS[rule](context);
    const open = found.filter((flag) => !settings.checked[rule]?.has(flag.entry));
    leftOut += found.length - open.length;
    // The old preprints keep their own order, newest first, and only so many are listed.
    // Every other rule's flags are listed by entry.
    const listed =
      rule === 'old-preprint'
        ? capPreprints(open, settings, said)
        : open.sort((a, b) => compare(a.entry, b.entry));
    counts[rule] = listed.length;
    for (const { entry, what, weight } of listed) flags.push({ rule, entry, what, weight });
  }
  // Likely first. The sort keeps the order within each weight: by rule, then as listed above.
  flags.sort((a, b) => Number(b.weight === 'likely') - Number(a.weight === 'likely'));

  const off = RULES.filter((rule) => !settings.rules[rule]);
  if (off.length > 0) {
    setup.push(
      `${off.length === 1 ? 'This check is' : 'These checks are'} switched off in the settings: ${off.join(', ')}.`,
    );
  }
  if (leftOut > 0) {
    setup.push(
      `${leftOut === 1 ? 'One flag was' : `${leftOut} flags were`} left out because the settings list ${leftOut === 1 ? 'its entry' : 'their entries'} as already checked by a person.`,
    );
  }

  return {
    kind: 'stale',
    checkedAt: now.text,
    asked: [],
    notes: [...unread, ...said, ...setup],
    flags,
    counts,
  };
}

/* --- The rules ------------------------------------------------------------------------------
 * Each takes the content and returns its flags, without the rule's name: { entry, what, weight }.
 * A rule never guesses. A value it cannot read is left alone, or mentioned in a note.
 */

/** What the site calls each role, for a sentence about a current member. */
const ROLES = {
  pi: 'principal investigator',
  phd: 'Ph.D. student',
  ms: "master's student",
  undergrad: 'undergraduate researcher',
  postdoc: 'postdoctoral fellow',
  staff: 'staff member',
  collaborator: 'collaborator',
};

/**
 * A current member whose year has come. For a current student `year` is the year they expect to
 * finish, and the People page prints it as "degree expected 2027".
 */
function studentYear({ people, now, settings }) {
  const flags = [];
  for (const person of people) {
    const { status, year, role } = person.data;
    if (status !== 'current' || !Number.isInteger(year)) continue;
    const who = `${nameOf(person)} is listed as a current ${lookUp(ROLES, role) ?? 'member'}`;
    if (year < now.year) {
      flags.push({
        entry: person.file,
        weight: 'likely',
        what: `${who}, but the year they expected to finish, ${year}, has passed.`,
      });
    } else if (year === now.year && now.month >= settings.graduationMonth) {
      flags.push({
        entry: person.file,
        weight: 'check',
        what: `${who} expecting to finish in ${year}; they may have graduated this year.`,
      });
    }
  }
  return flags;
}

/**
 * A course marked `current` whose newest term ended before today. The Teaching page leads with
 * such a course. Also says, as a note, when no course at all is marked.
 */
function courseCurrent({ courses, now, settings, notes, missing }) {
  const flags = [];
  const endOf = termReader(settings.termEnds);
  const marked = courses.filter((course) => course.data.current === true);
  if (marked.length === 0 && !missing.has('courses')) {
    notes.push(
      'No course is marked as being taught now, so the Teaching page leads with no course.',
    );
  }
  for (const course of marked) {
    const { code, title, terms } = course.data;
    const name = [plain(code, 30), plain(title, NAME) && `"${plain(title, NAME)}"`]
      .filter(Boolean)
      .join(' ');
    const what = `${name || `The entry ${plain(course.file, FILE)}`} is marked as being taught now`;
    const read = (Array.isArray(terms) ? terms : []).map((term) => ({ term, end: endOf(term) }));
    const unreadable = read.filter(({ end }) => !end);
    // The newest term is the one that ends last, wherever it stands in the list.
    const newest = read
      .filter(({ end }) => end)
      .sort((a, b) => compare(a.end, b.end))
      .at(-1);

    // A term that is still running settles it, whatever the unreadable terms may be.
    if (newest && newest.end >= now.text) continue;
    if (read.length === 0) {
      notes.push(
        `${what} but lists no term, so the review cannot tell whether it has ended (${plain(course.file, FILE)}).`,
      );
    } else if (unreadable.length > 0) {
      notes.push(
        `${what}, but its term "${plain(unreadable[0].term, 30)}" cannot be read, so the review cannot tell whether the course has ended (${plain(course.file, FILE)}).`,
      );
    } else {
      flags.push({
        entry: course.file,
        weight: 'check',
        what: `${what} and leads the Teaching page, but its newest term, ${plain(newest.term, 30)}, ended on ${newest.end}.`,
      });
    }
  }
  return flags;
}

/**
 * A reader of terms as the content writes them, "Fall 2026" or "Fall 2015 (as EECS 598)". It
 * gives the day the term ended as "YYYY-MM-DD", or null for a term it cannot read.
 * @param {Record<string, string>} termEnds
 */
function termReader(termEnds) {
  const ends = new Map(
    Object.entries(termEnds).map(([season, end]) => [season.trim().toLowerCase(), end]),
  );
  return (term) => {
    if (typeof term !== 'string' || term.length > 80) return null;
    const match = /^(\S.*?)\s+(\d{4})(?:\s*\([^()]*\))?$/.exec(term.trim());
    const end = match && ends.get(match[1].toLowerCase());
    return end ? `${match[2]}-${end}` : null;
  };
}

/**
 * A preprint that has had time to appear at a venue and is not yet settled as a preprint: older
 * than `preprintMonths` and no older than `preprintSettledMonths`. Its age is counted from its
 * `date`, or from the end of its `year` when it has no date, so it is never overstated. The
 * newest come first: they are the ones most likely to have just been published. The settled
 * ones are counted in a note. A preprint that the next rule already shows to be published is
 * left to that rule.
 */
function oldPreprint({ publications, now, settings, notes }) {
  const published = settings.rules['preprint-published'] ? publishedTwins(publications) : new Map();
  const flags = [];
  let settled = 0;
  for (const pub of publications) {
    if (pub.data.type !== 'preprint' || published.has(pub)) continue;
    const since = readWhen(pub.data.date) ?? readWhen(pub.data.year);
    if (!since) continue;
    const months = monthsSince(since, now);
    if (months <= settings.preprintMonths) continue;
    if (months > settings.preprintSettledMonths) {
      settled += 1;
      continue;
    }
    flags.push({
      entry: pub.file,
      weight: 'check',
      what: `${titleOf(pub)} has been a preprint for ${since.month === null ? 'at least ' : ''}${months} months (since ${since.text}); check whether it has since appeared at a venue.`,
      months,
      since: since.text,
    });
  }
  if (settled > 0) {
    notes.push(
      settled === 1
        ? `One preprint is over ${settings.preprintSettledMonths} months old and is treated as settled, so it is not flagged.`
        : `${settled} preprints are over ${settings.preprintSettledMonths} months old and are treated as settled, so they are not flagged.`,
    );
  }
  return flags.sort((a, b) => a.months - b.months || compare(a.entry, b.entry));
}

/** The first `maxPreprints` of the old preprints, with a note that counts the ones left off. */
function capPreprints(flags, settings, notes) {
  const rest = flags.slice(settings.maxPreprints);
  if (rest.length > 0) {
    const ages = `between ${settings.preprintMonths} and ${settings.preprintSettledMonths} months old`;
    const oldest = rest.at(-1).since;
    notes.push(
      rest.length === 1
        ? `One more preprint is ${ages} and is not listed, because the list stops at ${settings.maxPreprints}; it is from ${oldest}.`
        : `${rest.length} more preprints are ${ages} and are not listed, because the list stops at ${settings.maxPreprints}; the oldest of them is from ${oldest}.`,
    );
  }
  return flags.slice(0, settings.maxPreprints);
}

/**
 * Featured media. The Media page shows the items that have a `featured` number, lowest first,
 * so each needs a number of its own, counted from 1 with none skipped. And a set of featured
 * items whose newest is old has probably not been looked at in that long.
 */
function featuredMedia({ media, now, settings, notes }) {
  const flags = [];
  const items = media.filter(({ data }) => Number.isInteger(data.featured) && data.featured > 0);
  const byNumber = new Map();
  for (const item of items) {
    byNumber.set(item.data.featured, [...(byNumber.get(item.data.featured) ?? []), item]);
  }

  let before = 0;
  for (const number of [...byNumber.keys()].sort((a, b) => a - b)) {
    const sharing = byNumber.get(number);
    for (const item of sharing) {
      if (sharing.length > 1) {
        const others = sharing.filter((other) => other !== item);
        const title = plain(others[0].data.title, NAME);
        const whom =
          others.length > 1
            ? `${others.length} other items`
            : title
              ? `"${title}"`
              : 'another item';
        flags.push({
          entry: item.file,
          weight: 'likely',
          what: `${titleOf(item)} shares the featured number ${number} with ${whom}; each featured item needs its own number.`,
        });
      }
      if (number > before + 1) {
        const skipped =
          number === before + 2
            ? `the number ${before + 1}`
            : `the numbers ${before + 1} to ${number - 1}`;
        flags.push({
          entry: item.file,
          weight: 'check',
          what: `${titleOf(item)} has the featured number ${number}, but no featured item has ${skipped}, so the numbering skips.`,
        });
      }
    }
    before = number;
  }

  // How old the newest featured item is. One with no date may be newer than all the others,
  // so then the age is not judged.
  const dated = items.map((item) => ({ item, when: readWhen(item.data.date) }));
  const undated = dated.find(({ when }) => !when);
  if (undated) {
    notes.push(
      `${titleOf(undated.item)} is featured but has no date the review can read, so the age of the featured items was not judged (${plain(undated.item.file, FILE)}).`,
    );
  } else if (dated.length > 0) {
    const [newest] = dated
      .map(({ item, when }) => ({ item, when, months: monthsSince(when, now) }))
      .sort((a, b) => a.months - b.months || compare(b.when.text, a.when.text));
    if (newest.months > settings.featuredMonths) {
      flags.push({
        entry: newest.item.file,
        weight: 'check',
        what: `${titleOf(newest.item)} is the newest featured item and is dated ${newest.when.text}, ${newest.when.month === null ? 'at least ' : ''}${newest.months} months ago; the featured items may be due for something newer.`,
      });
    }
  }
  return flags;
}

/** A paper, talk or article dated after today. */
function futureDate({ publications, media, now }) {
  const flags = [];
  const flag = (entry, dated) =>
    flags.push({
      entry: entry.file,
      weight: 'check',
      what: `${titleOf(entry)} ${dated}, which is after today (${now.text}); check that this is not a typing mistake.`,
    });
  for (const pub of publications) {
    const date = readWhen(pub.data.date);
    if (date && isAfter(date, now)) flag(pub, `is dated ${date.text}`);
    else if (Number.isInteger(pub.data.year) && pub.data.year > now.year) {
      flag(pub, `has the year ${pub.data.year}`);
    }
  }
  for (const item of media) {
    const date = readWhen(item.data.date);
    if (date && isAfter(date, now)) flag(item, `is dated ${date.text}`);
  }
  return flags;
}

/** The lists of alumni on the People page, by role. */
const ALUMNI_LISTS = {
  phd: 'the Ph.D. graduates',
  ms: "the master's graduates",
  undergrad: 'the former undergraduate researchers',
};

/**
 * One name twice in the same list: among the current members, or among the alumni of one role.
 * The same person under two roles (a master's graduate who is also a Ph.D. graduate, or a
 * graduate who is now a member again) is listed twice on purpose, and is not flagged.
 */
function personTwice({ people }) {
  const lists = new Map();
  for (const person of people) {
    const { status, role } = person.data;
    const name = keyOf(person.data.name);
    if (!name || (status !== 'current' && status !== 'alumni')) continue;
    const list =
      status === 'current'
        ? 'the current members'
        : (lookUp(ALUMNI_LISTS, role) ?? 'the alumni with the same role');
    const key = `${status}|${status === 'current' ? '' : plain(role, 30)}|${name}`;
    lists.set(key, { list, entries: [...(lists.get(key)?.entries ?? []), person] });
  }
  const flags = [];
  for (const { list, entries } of lists.values()) {
    if (entries.length < 2) continue;
    for (const person of entries) {
      const others = entries.filter((other) => other !== person);
      const where =
        others.length <= 2
          ? others.map((other) => plain(other.file, FILE)).join(' and ')
          : `${others.length} other entries`;
      flags.push({
        entry: person.file,
        weight: 'check',
        what: `${nameOf(person)} is listed more than once among ${list}: in this entry and in ${where}.`,
      });
    }
  }
  return flags;
}

/** What the site calls each kind of published paper. The same kinds it counts as peer-reviewed. */
const PUBLISHED = {
  conference: 'conference paper',
  journal: 'journal article',
  chapter: 'book chapter',
};

/** A preprint whose title is also on the list as a published paper. */
function preprintPublished({ publications }) {
  const flags = [];
  for (const [preprint, twin] of publishedTwins(publications)) {
    const year = Number.isInteger(twin.data.year) ? ` from ${twin.data.year}` : '';
    flags.push({
      entry: preprint.file,
      weight: 'likely',
      what: `${titleOf(preprint)} is listed as a preprint and, under the same title, as a ${PUBLISHED[twin.data.type]}${year} (${plain(twin.file, FILE)}); the preprint entry has probably been overtaken.`,
    });
  }
  return flags;
}

/**
 * The preprints that have a published paper of the same title on the list.
 * @returns {Map<object, { file: string, data: Record<string, any> }>} Each such preprint's
 *   entry, with the published entry.
 */
function publishedTwins(publications) {
  const published = new Map();
  for (const pub of publications) {
    const title = keyOf(pub.data.title);
    if (title && lookUp(PUBLISHED, pub.data.type) && !published.has(title)) {
      published.set(title, pub);
    }
  }
  const twins = new Map();
  for (const pub of publications) {
    const twin = published.get(keyOf(pub.data.title));
    if (pub.data.type === 'preprint' && twin) twins.set(pub, twin);
  }
  return twins;
}

/* --- Reading the content and the settings ------------------------------------------------- */

/**
 * Every entry in one folder that can be read. An entry that cannot (broken YAML, or something
 * other than a set of named fields) is left out and named in a note, so that one bad file does
 * not hide the rest. A folder that cannot be read at all gives null, and a note.
 * @returns {Promise<{ id: string, file: string, data: Record<string, any> }[] | null>}
 */
async function readFolder(contentDir, folder, notes) {
  let names;
  try {
    names = (await readdir(join(contentDir, folder)))
      .filter((name) => name.endsWith('.yaml'))
      .sort();
  } catch {
    notes.push(`The folder ${folder}/ could not be read, so nothing in it was checked.`);
    return null;
  }
  const entries = [];
  const bad = [];
  for (const name of names) {
    try {
      const data = parse(await readFile(join(contentDir, folder, name), 'utf8'));
      if (!isRecord(data)) throw new Error('not a set of named fields');
      entries.push({ id: name.replace(/\.yaml$/, ''), file: `${folder}/${name}`, data });
    } catch {
      bad.push(plain(name, FILE));
    }
  }
  if (bad.length > 0) {
    const which = `${bad.slice(0, 5).join(', ')}${bad.length > 5 ? ', and others' : ''}`;
    notes.push(
      bad.length === 1
        ? `One entry in ${folder}/ could not be read and was not checked: ${which}.`
        : `${bad.length} entries in ${folder}/ could not be read and were not checked: ${which}.`,
    );
  }
  return entries;
}

/**
 * The settings, with the usual value wherever one is left out. A value of the wrong kind is not
 * used: the usual one is, and a note says so.
 */
function readSettings(sources, notes) {
  const given = isRecord(sources) ? sources : {};
  const number = (name, least, most) => {
    const value = given[name] ?? DEFAULTS[name];
    if (Number.isInteger(value) && value >= least && value <= most) return value;
    notes.push(
      `The setting "${name}" must be a whole number from ${least} to ${most}, so the usual value, ${DEFAULTS[name]}, was used.`,
    );
    return DEFAULTS[name];
  };

  let termEnds = DEFAULTS.termEnds;
  if (given.termEnds !== undefined) {
    const ends = isRecord(given.termEnds) ? Object.entries(given.termEnds) : [];
    if (ends.length > 0 && ends.every(([season, end]) => season.trim() && isMonthDay(end))) {
      termEnds = Object.fromEntries(ends);
    } else {
      notes.push(
        'The setting "termEnds" must give each term the day it ends, such as "Fall": "12-20", so the usual term ends were used.',
      );
    }
  }

  const graduationMonth = number('graduationMonth', 1, 12);
  let preprintMonths = number('preprintMonths', 1, 1200);
  let preprintSettledMonths = number('preprintSettledMonths', 1, 1200);
  if (preprintSettledMonths <= preprintMonths) {
    ({ preprintMonths, preprintSettledMonths } = DEFAULTS);
    notes.push(
      `The setting "preprintSettledMonths" must be more than "preprintMonths", so the usual values, ${preprintMonths} and ${preprintSettledMonths}, were used.`,
    );
  }

  const rules = isRecord(given.rules) ? given.rules : {};
  const checked = isRecord(given.checked) ? given.checked : {};
  return {
    rules: Object.fromEntries(RULES.map((rule) => [rule, rules[rule] !== false])),
    graduationMonth,
    termEnds,
    preprintMonths,
    preprintSettledMonths,
    maxPreprints: number('maxPreprints', 1, 1000),
    featuredMonths: number('featuredMonths', 1, 1200),
    checked: Object.fromEntries(
      RULES.map((rule) => [rule, new Set(Array.isArray(checked[rule]) ? checked[rule] : [])]),
    ),
  };
}

/* --- Dates ---------------------------------------------------------------------------------- */

/**
 * A date as the content gives it: "2026", "2026-08" or "2026-08-26". Written without quotes in a
 * YAML file, a bare year is read as a number, so that is accepted too.
 * @returns {{ text: string, year: number, month: number | null, day: number | null } | null}
 *   Null for anything that is not a real date in one of those forms.
 */
function readWhen(value) {
  let text = '';
  if (typeof value === 'string') text = value.trim();
  else if (typeof value === 'number') text = String(value);
  else if (value instanceof Date && !Number.isNaN(value.getTime())) {
    text = value.toISOString().slice(0, 10);
  }
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : null;
  const day = match[3] ? Number(match[3]) : null;
  if (month !== null && (month < 1 || month > 12)) return null;
  if (day !== null && new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return null;
  return { text, year, month, day };
}

/** True for "MM-DD" that names a real day of the year. */
function isMonthDay(value) {
  // 2024 is a leap year, so February 29 is accepted.
  return (
    typeof value === 'string' && /^\d{2}-\d{2}$/.test(value) && readWhen(`2024-${value}`) !== null
  );
}

/**
 * How many whole months lie between a date and today. A date that gives only a year is counted
 * from December of that year, and one that gives only a month has no day taken off, so the
 * answer is never more than the truth.
 */
function monthsSince(when, now) {
  const months = (now.year - when.year) * 12 + (now.month - (when.month ?? 12));
  return when.day !== null && now.day < when.day ? months - 1 : months;
}

/** True when a date is after today, judged as finely as the date is given. */
function isAfter(when, now) {
  return when.text > now.text.slice(0, when.text.length);
}

/* --- Words ---------------------------------------------------------------------------------- */

/**
 * Text from an entry, made fit for a sentence: one line, no markup or angle brackets, no hidden
 * characters, and not too long. Anything that is not text or a number gives "".
 */
function plain(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  // Only the start of a very long value is looked at, so that cleaning it stays quick.
  const text = String(value)
    .slice(0, 2000)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 3).trimEnd()}...` : text;
}

/** A person's name to begin a sentence with, or the entry's file when it has no name. */
function nameOf(person) {
  return plain(person.data.name, NAME) || `The entry ${plain(person.file, FILE)}`;
}

/** An entry's title in quotes to begin a sentence with, or its file when it has no title. */
function titleOf(entry) {
  const title = plain(entry.data.title, TITLE);
  return title ? `"${title}"` : `The entry ${plain(entry.file, FILE)}`;
}

/** A name or a title reduced to its letters and digits, to find the same one written twice. */
function keyOf(value) {
  return typeof value === 'string' ? normalizeTitle(value.slice(0, 500)) : '';
}

/** A table's own value for a key read from the content, or undefined. */
function lookUp(table, key) {
  return typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;
}

/** True for a set of named fields: not a list, not text, not nothing. */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The order of two pieces of text, the same on every machine. */
function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { content, out, today } = readArgs(process.argv.slice(2));
  if (!out) {
    console.error(
      'Usage: node scripts/review/stale.mjs --content <content folder> --out <file.json> [--today YYYY-MM-DD]',
    );
    process.exit(2);
  }
  const result = await findStale({
    content: resolve(content),
    today,
    sources: await readSources('stale'),
  });
  await writeJson(out, result);
  const likely = result.flags.filter((flag) => flag.weight === 'likely').length;
  console.log(
    `Stale entries: ${result.flags.length} flagged, ${likely} of them likely out of date. ${JSON.stringify(result.counts)}`,
  );
  for (const { weight, what, entry } of result.flags)
    console.log(`- ${weight}: ${what} (${entry})`);
  for (const note of result.notes) console.log(`Note: ${note}`);
}
