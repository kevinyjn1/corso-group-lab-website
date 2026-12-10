/**
 * Tests of the "stale" part of the monthly review: which entries it points out as overtaken by
 * time, and which it leaves alone. Every rule is tried on both sides of its boundary, with
 * today's date given to it, so nothing here depends on the day the tests run or on the network.
 * Run with `node --test scripts/review/stale.test.mjs`.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { readSources } from './lib.mjs';
import { findStale, RULES } from './stale.mjs';

const SCRIPT = fileURLToPath(new URL('./stale.mjs', import.meta.url));
/** A small site on which nothing is out of date on TODAY, or within a few weeks of it. */
const CLEAN = fileURLToPath(new URL('./fixtures/stale/content/', import.meta.url));
/** The site's real content, where it is checked out. */
const REAL = fileURLToPath(new URL('../../content/', import.meta.url));
const TODAY = '2026-12-10';
/** The settings as they ship. */
const SETTINGS = await readSources('stale');

/** A copy of the clean content to spoil, with the given entries written into it. */
async function contentWith(t, entries = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'review-stale-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(CLEAN, dir, { recursive: true });
  for (const [file, entry] of Object.entries(entries)) {
    // An entry is given as its fields, or as the file's own text when the text is the point.
    await writeFile(join(dir, file), typeof entry === 'string' ? entry : stringify(entry));
  }
  return dir;
}

/** Run the finder on that content, on TODAY and with the shipped settings unless told otherwise. */
function find(content, today = TODAY, sources = SETTINGS) {
  return findStale({ content, today, sources });
}

/** The flags as short lines, "rule entry weight", in the order they were given. */
function lines(result, rule) {
  return result.flags
    .filter((flag) => !rule || flag.rule === rule)
    .map((flag) => `${flag.rule} ${flag.entry} ${flag.weight}`);
}

/** The sentence of the one flag on an entry, failing if there is not exactly one. */
function sentence(result, entry) {
  const flags = result.flags.filter((flag) => flag.entry === entry);
  assert.equal(flags.length, 1, JSON.stringify(result.flags, null, 2));
  return flags[0].what;
}

const student = (fields) => ({ name: 'Sam Rivera', role: 'phd', status: 'current', ...fields });
const course = (fields) => ({
  order: 0,
  code: 'ROB 599',
  title: 'Perception for Embodied Agents',
  institution: 'michigan',
  terms: ['Fall 2026'],
  current: true,
  ...fields,
});
const paper = (fields) => ({
  title: 'A Paper',
  authors: ['S. Rivera', 'J. J. Corso'],
  year: 2025,
  type: 'preprint',
  venue: 'arXiv preprint',
  venueShort: 'arXiv',
  topics: ['video'],
  links: { arxiv: 'https://arxiv.org/abs/2501.00001' },
  ...fields,
});
const talk = (fields) => ({
  title: 'A Talk',
  kind: 'video',
  outlet: 'Example Institute',
  date: '2026-10-01',
  url: 'https://example.org/a-talk/',
  ...fields,
});

test('a site with nothing out of date gets no flags and no notes', async (t) => {
  const content = await contentWith(t);
  const clean = {
    kind: 'stale',
    checkedAt: TODAY,
    asked: [],
    notes: [],
    flags: [],
    counts: Object.fromEntries(RULES.map((rule) => [rule, 0])),
  };
  assert.deepEqual(await find(content), clean);
  // With no settings at all, the usual values are the ones that ship.
  assert.deepEqual(await find(content, TODAY, {}), clean);
  assert.deepEqual(await findStale({ content, today: TODAY }), clean);
});

/* --- student-year --------------------------------------------------------------------------- */

test('a current student whose expected year has passed is likely out of date', async (t) => {
  const content = await contentWith(t, {
    'people/sam-rivera.yaml': student({ year: 2025 }),
    'people/ira-novak.yaml': student({ name: 'Ira Novak', role: 'undergrad', year: 2024 }),
    // Not pointed out: a year still to come, a graduate, and a member with no year.
    'people/next-year.yaml': student({ name: 'Noor Haddad', year: 2027 }),
    'people/graduate.yaml': student({ name: 'Lee Okafor', status: 'alumni', year: 2020 }),
    'people/staff.yaml': student({ name: 'Dana Whitlock', role: 'staff', year: undefined }),
  });
  const result = await find(content);
  assert.deepEqual(lines(result), [
    'student-year people/ira-novak.yaml likely',
    'student-year people/sam-rivera.yaml likely',
  ]);
  assert.equal(
    sentence(result, 'people/sam-rivera.yaml'),
    'Sam Rivera is listed as a current Ph.D. student, but the year they expected to finish, 2025, has passed.',
  );
  assert.match(
    sentence(result, 'people/ira-novak.yaml'),
    /^Ira Novak is listed as a current undergraduate researcher, but .* 2024, has passed\.$/,
  );
  assert.equal(result.counts['student-year'], 2);
});

test('in the expected year itself, a student is pointed out only from the month of graduation', async (t) => {
  const content = await contentWith(t, { 'people/sam-rivera.yaml': student({ year: 2026 }) });
  assert.deepEqual(lines(await find(content, '2026-08-31')), []);
  const fall = await find(content, '2026-09-01');
  assert.deepEqual(lines(fall), ['student-year people/sam-rivera.yaml check']);
  assert.equal(
    sentence(fall, 'people/sam-rivera.yaml'),
    'Sam Rivera is listed as a current Ph.D. student expecting to finish in 2026; they may have graduated this year.',
  );
  // On the first day of the next year the same entry is no longer a maybe.
  assert.deepEqual(lines(await find(content, '2027-01-01'), 'student-year'), [
    'student-year people/sam-rivera.yaml likely',
  ]);
});

test('the month of graduation comes from the settings', async (t) => {
  const content = await contentWith(t, { 'people/sam-rivera.yaml': student({ year: 2026 }) });
  const november = { ...SETTINGS, graduationMonth: 11 };
  assert.deepEqual(lines(await find(content, '2026-10-31', november)), []);
  assert.deepEqual(lines(await find(content, '2026-11-01', november)), [
    'student-year people/sam-rivera.yaml check',
  ]);
});

/* --- course-current ------------------------------------------------------------------------- */

test('a course is pointed out once its newest term has ended, and not a day before', async (t) => {
  // The clean content's ROB 599 is marked as being taught in Fall 2026, which ends December 20.
  const content = await contentWith(t);
  assert.deepEqual(lines(await find(content, '2026-12-19')), [], 'the term ends tomorrow');
  assert.deepEqual(lines(await find(content, '2026-12-20')), [], 'the term ends today');
  const after = await find(content, '2026-12-21');
  assert.deepEqual(lines(after), ['course-current courses/rob-599.yaml check']);
  assert.equal(
    sentence(after, 'courses/rob-599.yaml'),
    'ROB 599 "Perception for Embodied Agents" is marked as being taught now and leads the Teaching page, but its newest term, Fall 2026, ended on 2026-12-20.',
  );
});

test('each term of the year ends on its own day', async (t) => {
  for (const [term, lastDay, dayAfter] of [
    ['Winter 2027', '2027-04-30', '2027-05-01'],
    ['Spring 2027', '2027-06-30', '2027-07-01'],
    ['Summer 2027', '2027-08-31', '2027-09-01'],
    ['Fall 2027', '2027-12-20', '2027-12-21'],
  ]) {
    const content = await contentWith(t, { 'courses/rob-599.yaml': course({ terms: [term] }) });
    assert.deepEqual(lines(await find(content, lastDay), 'course-current'), [], term);
    assert.deepEqual(
      lines(await find(content, dayAfter), 'course-current'),
      ['course-current courses/rob-599.yaml check'],
      term,
    );
  }
});

test('the newest term is found wherever it stands in the list, in each form the content uses', async (t) => {
  const content = await contentWith(t, {
    'courses/rob-599.yaml': course({
      terms: ['Fall 2025 (as EECS 598)', 'winter  2027', 'Fall 2026'],
    }),
    // A course that is not marked is never pointed out, however long ago it was taught.
    'courses/long-ago.yaml': course({ code: 'CSE 555', terms: ['Spring 2013'], current: false }),
  });
  assert.deepEqual(lines(await find(content, '2027-04-30')), []);
  const after = await find(content, '2027-05-01');
  assert.deepEqual(lines(after), ['course-current courses/rob-599.yaml check']);
  assert.match(
    sentence(after, 'courses/rob-599.yaml'),
    /newest term, winter 2027, ended on 2027-04-30\.$/,
  );
});

test('a term the review cannot read is never called ended: a note says so', async (t) => {
  const unreadable = async (terms) => {
    const content = await contentWith(t, { 'courses/rob-599.yaml': course({ terms }) });
    return find(content, '2026-12-21');
  };

  const odd = await unreadable(['Autumn 2025']);
  assert.deepEqual(lines(odd), []);
  assert.deepEqual(odd.notes, [
    'ROB 599 "Perception for Embodied Agents" is marked as being taught now, but its term "Autumn 2025" cannot be read, so the review cannot tell whether the course has ended (courses/rob-599.yaml).',
  ]);

  // A readable term that has ended does not settle it while another cannot be read.
  const mixed = await unreadable(['Spring/Summer 2027', 'Fall 2025']);
  assert.deepEqual(lines(mixed), []);
  assert.match(mixed.notes[0], /its term "Spring\/Summer 2027" cannot be read/);

  // A readable term that is still running does.
  const running = await unreadable(['sometime soon', 'Winter 2027']);
  assert.deepEqual(lines(running), []);
  assert.deepEqual(running.notes, []);

  for (const term of ['Fall 26', 'Fall 2026 2027', 'Fall 2026 - Winter 2027', '2026', 'Fall']) {
    const result = await unreadable([term]);
    assert.deepEqual(lines(result), [], term);
    assert.equal(result.notes.length, 1, term);
  }
});

test('when no course is marked as being taught, a note says so and nothing is flagged', async (t) => {
  const content = await contentWith(t, { 'courses/rob-599.yaml': course({ current: false }) });
  const result = await find(content, '2028-01-01');
  assert.deepEqual(lines(result, 'course-current'), []);
  assert.ok(
    result.notes.includes(
      'No course is marked as being taught now, so the Teaching page leads with no course.',
    ),
  );
});

test('the term ends come from the settings', async (t) => {
  const content = await contentWith(t, {
    'courses/autumn.yaml': course({ code: 'ROB 101', title: 'A Course', terms: ['Autumn 2026'] }),
  });
  const result = await find(content, TODAY, {
    ...SETTINGS,
    termEnds: { ...SETTINGS.termEnds, Fall: '12-05', Autumn: '12-09' },
  });
  assert.deepEqual(lines(result), [
    'course-current courses/autumn.yaml check',
    'course-current courses/rob-599.yaml check',
  ]);
  assert.match(sentence(result, 'courses/autumn.yaml'), /Autumn 2026, ended on 2026-12-09\.$/);
  assert.match(sentence(result, 'courses/rob-599.yaml'), /Fall 2026, ended on 2026-12-05\.$/);
});

/* --- old-preprint --------------------------------------------------------------------------- */

test('a preprint is pointed out once it is more than twelve months old', async (t) => {
  const content = await contentWith(t, {
    'publications/a-twelve-months.yaml': paper({ title: 'Twelve', date: '2025-12' }),
    'publications/b-thirteen-months.yaml': paper({ title: 'Thirteen', date: '2025-11' }),
    // With only a year, the age is counted from the end of that year.
    'publications/c-last-year.yaml': paper({ title: 'Last Year' }),
    'publications/d-year-before.yaml': paper({ title: 'The Year Before', year: 2024 }),
    // A published paper is never a preprint that has waited too long.
    'publications/e-published.yaml': paper({ title: 'Published', year: 2024, type: 'conference' }),
  });
  const result = await find(content);
  assert.deepEqual(lines(result), [
    'old-preprint publications/b-thirteen-months.yaml check',
    'old-preprint publications/d-year-before.yaml check',
  ]);
  assert.equal(
    sentence(result, 'publications/b-thirteen-months.yaml'),
    '"Thirteen" has been a preprint for 13 months (since 2025-11); check whether it has since appeared at a venue.',
  );
  assert.equal(
    sentence(result, 'publications/d-year-before.yaml'),
    '"The Year Before" has been a preprint for at least 24 months (since 2024); check whether it has since appeared at a venue.',
  );
  assert.deepEqual(result.notes, []);

  // A month later the two that were exactly twelve months old are over the limit too.
  assert.deepEqual(lines(await find(content, '2027-01-01'), 'old-preprint'), [
    'old-preprint publications/a-twelve-months.yaml check',
    'old-preprint publications/c-last-year.yaml check',
    'old-preprint publications/b-thirteen-months.yaml check',
    'old-preprint publications/d-year-before.yaml check',
  ]);
});

test('a preprint older than thirty-six months is settled: counted in a note, not flagged', async (t) => {
  const content = await contentWith(t, {
    'publications/a-36-months.yaml': paper({ title: 'Thirty-Six', year: 2023, date: '2023-12' }),
    'publications/b-37-months.yaml': paper({ title: 'Thirty-Seven', year: 2023, date: '2023-11' }),
    // With only a year, the age is counted from the end of that year: 36 months, and 48.
    'publications/c-2023.yaml': paper({ title: 'Three Years Ago', year: 2023 }),
    'publications/d-2022.yaml': paper({ title: 'Four Years Ago', year: 2022 }),
    'publications/e-2014.yaml': paper({ title: 'Long Ago', year: 2014 }),
  });
  const result = await find(content);
  assert.deepEqual(lines(result), [
    'old-preprint publications/a-36-months.yaml check',
    'old-preprint publications/c-2023.yaml check',
  ]);
  assert.equal(result.counts['old-preprint'], 2);
  assert.deepEqual(result.notes, [
    '3 preprints are over 36 months old and are treated as settled, so they are not flagged.',
  ]);

  // A month later the two that were exactly thirty-six months old are settled too.
  const later = await find(content, '2027-01-01');
  assert.deepEqual(lines(later, 'old-preprint'), []);
  assert.deepEqual(later.notes, [
    '5 preprints are over 36 months old and are treated as settled, so they are not flagged.',
  ]);

  // The age at which a preprint is settled comes from the settings.
  const longer = await find(content, TODAY, { ...SETTINGS, preprintSettledMonths: 48 });
  assert.deepEqual(lines(longer), [
    'old-preprint publications/a-36-months.yaml check',
    'old-preprint publications/c-2023.yaml check',
    'old-preprint publications/b-37-months.yaml check',
    'old-preprint publications/d-2022.yaml check',
  ]);
  assert.deepEqual(longer.notes, [
    'One preprint is over 48 months old and is treated as settled, so it is not flagged.',
  ]);
});

test('the age from which a preprint is pointed out comes from the settings', async (t) => {
  // The clean content's one preprint is dated 2026-06: six months old on TODAY.
  const content = await contentWith(t);
  assert.deepEqual(lines(await find(content, TODAY, { ...SETTINGS, preprintMonths: 6 })), []);
  assert.deepEqual(lines(await find(content, TODAY, { ...SETTINGS, preprintMonths: 5 })), [
    'old-preprint publications/avery2026grounded.yaml check',
  ]);
});

test('old preprints are listed newest first, and only so many of them', async (t) => {
  const content = await contentWith(t, {
    'publications/w-2024-03.yaml': paper({ year: 2024, date: '2024-03' }),
    'publications/x-2024.yaml': paper({ year: 2024 }),
    'publications/y-2025-06.yaml': paper({ date: '2025-06' }),
    'publications/z-2025-10.yaml': paper({ date: '2025-10' }),
    // Settled, so it is neither listed nor counted among the ones the list has no room for.
    'publications/settled-2012.yaml': paper({ year: 2012 }),
  });
  const settled =
    'One preprint is over 36 months old and is treated as settled, so it is not flagged.';

  const two = await find(content, TODAY, { ...SETTINGS, maxPreprints: 2 });
  assert.deepEqual(lines(two), [
    'old-preprint publications/z-2025-10.yaml check',
    'old-preprint publications/y-2025-06.yaml check',
  ]);
  assert.equal(two.counts['old-preprint'], 2);
  assert.deepEqual(two.notes, [
    settled,
    '2 more preprints are between 12 and 36 months old and are not listed, because the list stops at 2; the oldest of them is from 2024-03.',
  ]);

  const three = await find(content, TODAY, { ...SETTINGS, maxPreprints: 3 });
  assert.equal(three.flags.length, 3);
  assert.deepEqual(three.notes, [
    settled,
    'One more preprint is between 12 and 36 months old and is not listed, because the list stops at 3; it is from 2024-03.',
  ]);

  const all = await find(content, TODAY, { ...SETTINGS, maxPreprints: 4 });
  assert.deepEqual(lines(all), [
    'old-preprint publications/z-2025-10.yaml check',
    'old-preprint publications/y-2025-06.yaml check',
    'old-preprint publications/x-2024.yaml check',
    'old-preprint publications/w-2024-03.yaml check',
  ]);
  assert.deepEqual(all.notes, [settled]);
});

/* --- featured ------------------------------------------------------------------------------- */

test('two featured items with the same number are both pointed out', async (t) => {
  // The clean content features a talk as number 1 and an essay as number 2.
  const content = await contentWith(t, {
    'media/second-talk.yaml': talk({ title: 'A Second Talk', featured: 2 }),
  });
  const result = await find(content);
  assert.deepEqual(lines(result), [
    'featured media/classroom-essay.yaml likely',
    'featured media/second-talk.yaml likely',
  ]);
  assert.equal(
    sentence(result, 'media/second-talk.yaml'),
    '"A Second Talk" shares the featured number 2 with "Teaching with AI in the Classroom"; each featured item needs its own number.',
  );

  const three = await contentWith(t, {
    'media/second-talk.yaml': talk({ title: 'A Second Talk', featured: 2 }),
    'media/third-talk.yaml': talk({ title: 'A Third Talk', featured: 2 }),
  });
  assert.match(
    sentence(await find(three), 'media/third-talk.yaml'),
    /shares the featured number 2 with 2 other items;/,
  );
});

test('a skipped featured number is pointed out on the item after the gap', async (t) => {
  const skipsOne = await find(
    await contentWith(t, { 'media/fourth.yaml': talk({ title: 'Fourth', featured: 4 }) }),
  );
  assert.deepEqual(lines(skipsOne), ['featured media/fourth.yaml check']);
  assert.equal(
    sentence(skipsOne, 'media/fourth.yaml'),
    '"Fourth" has the featured number 4, but no featured item has the number 3, so the numbering skips.',
  );

  const skipsTwo = await find(
    await contentWith(t, { 'media/fifth.yaml': talk({ title: 'Fifth', featured: 5 }) }),
  );
  assert.match(sentence(skipsTwo, 'media/fifth.yaml'), /no featured item has the numbers 3 to 4,/);

  // Numbers that do not begin at 1 skip it. Here the talk that was number 1 becomes number 3.
  const noFirst = await find(
    await contentWith(t, {
      'media/upskilling-talk.yaml': talk({ date: '2026-08-26', featured: 3 }),
    }),
  );
  assert.deepEqual(lines(noFirst), ['featured media/classroom-essay.yaml check']);
  assert.match(
    sentence(noFirst, 'media/classroom-essay.yaml'),
    /no featured item has the number 1,/,
  );

  // Numbers 1, 2, 3 skip nothing.
  const inOrder = await find(
    await contentWith(t, { 'media/third.yaml': talk({ title: 'Third', featured: 3 }) }),
  );
  assert.deepEqual(lines(inOrder), []);
});

test('featured items are pointed out when the newest of them is more than twelve months old', async (t) => {
  // The newest featured item in the clean content is the talk dated 2026-08-26.
  const content = await contentWith(t);
  assert.deepEqual(lines(await find(content, '2027-09-25'), 'featured'), []);
  const after = await find(content, '2027-09-26');
  assert.deepEqual(lines(after, 'featured'), ['featured media/upskilling-talk.yaml check']);
  assert.equal(
    sentence(after, 'media/upskilling-talk.yaml'),
    '"A Lecture on Upskilling with AI" is the newest featured item and is dated 2026-08-26, 13 months ago; the featured items may be due for something newer.',
  );

  // The limit comes from the settings. On TODAY the talk is three whole months old.
  assert.deepEqual(lines(await find(content, TODAY, { ...SETTINGS, featuredMonths: 3 })), []);
  assert.deepEqual(lines(await find(content, TODAY, { ...SETTINGS, featuredMonths: 2 })), [
    'featured media/upskilling-talk.yaml check',
  ]);

  // An item that is not featured does not make the featured ones any newer.
  const newer = await contentWith(t, { 'media/new-talk.yaml': talk({ date: '2027-09-01' }) });
  assert.deepEqual(lines(await find(newer, '2027-09-26'), 'featured'), [
    'featured media/upskilling-talk.yaml check',
  ]);
});

test('a featured item with no date leaves the age unjudged, and a note says so', async (t) => {
  const content = await contentWith(t, {
    'media/undated.yaml': talk({ title: 'Undated', date: undefined, featured: 3 }),
  });
  const result = await find(content, '2029-06-01');
  assert.deepEqual(lines(result, 'featured'), []);
  assert.ok(
    result.notes.includes(
      '"Undated" is featured but has no date the review can read, so the age of the featured items was not judged (media/undated.yaml).',
    ),
    result.notes.join('\n'),
  );
});

/* --- future-date ---------------------------------------------------------------------------- */

test('a paper, talk or article dated after today is pointed out', async (t) => {
  const content = await contentWith(t, {
    'publications/next-year.yaml': paper({ title: 'Next Year', year: 2027, type: 'conference' }),
    'publications/next-month.yaml': paper({ title: 'Next Month', year: 2027, date: '2027-01' }),
    'publications/this-month.yaml': paper({ title: 'This Month', year: 2026, date: '2026-12' }),
    'media/tomorrow.yaml': talk({ title: 'Tomorrow', date: '2026-12-11' }),
    'media/today.yaml': talk({ title: 'Today', date: '2026-12-10' }),
    // A bare year, written without quotes, is read by YAML as a number.
    'media/next-year.yaml': `${stringify(talk({ title: 'Some Time Next Year', date: undefined }))}date: 2027\n`,
    'media/this-year.yaml': `${stringify(talk({ title: 'Some Time This Year', date: undefined }))}date: 2026\n`,
  });
  const result = await find(content);
  assert.deepEqual(lines(result), [
    'future-date media/next-year.yaml check',
    'future-date media/tomorrow.yaml check',
    'future-date publications/next-month.yaml check',
    'future-date publications/next-year.yaml check',
  ]);
  assert.equal(
    sentence(result, 'media/tomorrow.yaml'),
    '"Tomorrow" is dated 2026-12-11, which is after today (2026-12-10); check that this is not a typing mistake.',
  );
  assert.match(sentence(result, 'media/next-year.yaml'), /is dated 2027, which is after today/);
  assert.match(sentence(result, 'publications/next-month.yaml'), /is dated 2027-01, which is/);
  assert.match(sentence(result, 'publications/next-year.yaml'), /has the year 2027, which is/);
});

/* --- person-twice --------------------------------------------------------------------------- */

test('one name twice in the same list of people is pointed out', async (t) => {
  const content = await contentWith(t, {
    // Riley Chen is a current Ph.D. student in the clean content; Morgan Diaz a Ph.D. graduate.
    'people/riley-chen-2.yaml': student({ name: 'riley  chen', role: 'undergrad' }),
    'people/morgan-diaz-again.yaml': student({ name: 'Morgan Díaz', status: 'alumni', year: 2021 }),
  });
  const result = await find(content);
  assert.deepEqual(lines(result), [
    'person-twice people/morgan-diaz-again.yaml check',
    'person-twice people/morgan-diaz.yaml check',
    'person-twice people/riley-chen-2.yaml check',
    'person-twice people/riley-chen.yaml check',
  ]);
  assert.equal(
    sentence(result, 'people/riley-chen.yaml'),
    'Riley Chen is listed more than once among the current members: in this entry and in people/riley-chen-2.yaml.',
  );
  assert.equal(
    sentence(result, 'people/morgan-diaz.yaml'),
    'Morgan Diaz is listed more than once among the Ph.D. graduates: in this entry and in people/morgan-diaz-again.yaml.',
  );
});

test('the same person under two roles, or back in the group, is listed twice on purpose', async (t) => {
  // The clean content already lists Morgan Diaz as a master's graduate and as a Ph.D. graduate.
  const content = await contentWith(t, {
    'people/morgan-diaz-now.yaml': student({ name: 'Morgan Diaz', role: 'postdoc' }),
  });
  assert.deepEqual(lines(await find(content)), []);
});

/* --- preprint-published --------------------------------------------------------------------- */

test('a preprint whose title is also listed as a published paper is likely overtaken', async (t) => {
  const content = await contentWith(t, {
    'publications/rivera2024seeing.yaml': paper({
      title: 'Seeing tasks through: a study.',
      year: 2024,
    }),
    'publications/rivera2025seeing.yaml': paper({
      title: 'Seeing Tasks Through: A Study',
      type: 'conference',
      venue: 'European Conference on Computer Vision',
      venueShort: 'ECCV',
    }),
    // A report of the same title is not a published paper. The clean content has this one.
    'publications/diaz2026early.yaml': paper({
      title: 'An Early Study of Video Structure',
      year: 2026,
    }),
  });
  const result = await find(content);
  // One flag for the entry, not a second one for its age.
  assert.deepEqual(lines(result), ['preprint-published publications/rivera2024seeing.yaml likely']);
  assert.equal(
    sentence(result, 'publications/rivera2024seeing.yaml'),
    '"Seeing tasks through: a study." is listed as a preprint and, under the same title, as a conference paper from 2025 (publications/rivera2025seeing.yaml); the preprint entry has probably been overtaken.',
  );

  // With this rule switched off, the entry is an old preprint like any other.
  const off = await find(content, TODAY, {
    ...SETTINGS,
    rules: { ...SETTINGS.rules, 'preprint-published': false },
  });
  assert.deepEqual(lines(off), ['old-preprint publications/rivera2024seeing.yaml check']);
});

/* --- The result as a whole ------------------------------------------------------------------ */

test('flags are listed likely first, then by rule, then by entry', async (t) => {
  const content = await contentWith(t, {
    'people/zoe-check.yaml': student({ name: 'Zoe Park', year: 2026 }),
    'people/abe-likely.yaml': student({ name: 'Abe Stone', year: 2025 }),
    'people/ann-likely.yaml': student({ name: 'Ann Reyes', year: 2024 }),
    'publications/old.yaml': paper({ title: 'Old', year: 2024 }),
    'publications/twin.yaml': paper({ title: 'Learning Video Structure Without Labels' }),
    'media/second-talk.yaml': talk({ title: 'A Second Talk', featured: 2 }),
    'media/tomorrow.yaml': talk({ title: 'Tomorrow', date: '2026-12-11' }),
  });
  const result = await find(content);
  assert.deepEqual(lines(result), [
    'student-year people/abe-likely.yaml likely',
    'student-year people/ann-likely.yaml likely',
    'featured media/classroom-essay.yaml likely',
    'featured media/second-talk.yaml likely',
    'preprint-published publications/twin.yaml likely',
    'student-year people/zoe-check.yaml check',
    'old-preprint publications/old.yaml check',
    'future-date media/tomorrow.yaml check',
  ]);
  assert.deepEqual(result.counts, {
    'student-year': 3,
    'course-current': 0,
    'old-preprint': 1,
    featured: 2,
    'future-date': 1,
    'person-twice': 0,
    'preprint-published': 1,
  });
  for (const flag of result.flags) {
    assert.deepEqual(Object.keys(flag), ['rule', 'entry', 'what', 'weight']);
  }
});

test('a rule switched off in the settings is not run, and a note says so', async (t) => {
  const content = await contentWith(t, {
    'people/sam-rivera.yaml': student({ year: 2025 }),
    'publications/old.yaml': paper({ year: 2024 }),
  });
  const one = await find(content, TODAY, {
    ...SETTINGS,
    rules: { ...SETTINGS.rules, 'student-year': false },
  });
  assert.deepEqual(lines(one), ['old-preprint publications/old.yaml check']);
  assert.ok(!('student-year' in one.counts));
  assert.deepEqual(one.notes, ['This check is switched off in the settings: student-year.']);

  const none = await find(content, TODAY, {
    ...SETTINGS,
    rules: Object.fromEntries(RULES.map((rule) => [rule, false])),
  });
  assert.deepEqual(none.flags, []);
  assert.deepEqual(none.counts, {});
  assert.deepEqual(none.notes, [
    `These checks are switched off in the settings: ${RULES.join(', ')}.`,
  ]);
});

test('an entry a person has already checked is not flagged again', async (t) => {
  const content = await contentWith(t, {
    'publications/a-2025-10.yaml': paper({ date: '2025-10' }),
    'publications/b-2025-06.yaml': paper({ date: '2025-06' }),
    'publications/c-2024-06.yaml': paper({ year: 2024, date: '2024-06' }),
  });
  const result = await find(content, TODAY, {
    ...SETTINGS,
    maxPreprints: 2,
    checked: { 'old-preprint': ['publications/a-2025-10.yaml'], 'student-year': 'not a list' },
  });
  // The checked entry does not take one of the two places on the list.
  assert.deepEqual(lines(result), [
    'old-preprint publications/b-2025-06.yaml check',
    'old-preprint publications/c-2024-06.yaml check',
  ]);
  assert.deepEqual(result.notes, [
    'One flag was left out because the settings list its entry as already checked by a person.',
  ]);
});

test('a setting of the wrong kind is replaced by the usual value, and a note says so', async (t) => {
  const content = await contentWith(t, {
    'people/sam-rivera.yaml': student({ year: 2026 }),
    'publications/thirteen.yaml': paper({ date: '2025-11' }),
  });
  const usual = await find(content, '2026-12-21');
  const result = await find(content, '2026-12-21', {
    graduationMonth: 13,
    termEnds: { Fall: 'December 20' },
    preprintMonths: 'twelve',
    preprintSettledMonths: '36',
    maxPreprints: 0,
    featuredMonths: 1.5,
    rules: 'all',
    checked: ['publications/thirteen.yaml'],
  });
  assert.deepEqual(result.flags, usual.flags);
  assert.equal(usual.flags.length, 3);
  assert.deepEqual(result.notes, [
    'The setting "termEnds" must give each term the day it ends, such as "Fall": "12-20", so the usual term ends were used.',
    'The setting "graduationMonth" must be a whole number from 1 to 12, so the usual value, 9, was used.',
    'The setting "preprintMonths" must be a whole number from 1 to 1200, so the usual value, 12, was used.',
    'The setting "preprintSettledMonths" must be a whole number from 1 to 1200, so the usual value, 36, was used.',
    'The setting "maxPreprints" must be a whole number from 1 to 1000, so the usual value, 15, was used.',
    'The setting "featuredMonths" must be a whole number from 1 to 1200, so the usual value, 12, was used.',
  ]);

  // The age at which a preprint is settled has to be the greater of its two ages.
  for (const crossed of [
    { preprintMonths: 36 },
    { preprintMonths: 40 },
    { preprintSettledMonths: 12 },
  ]) {
    const result = await find(content, '2026-12-21', crossed);
    assert.deepEqual(result.flags, usual.flags);
    assert.deepEqual(result.notes, [
      'The setting "preprintSettledMonths" must be more than "preprintMonths", so the usual values, 12 and 36, were used.',
    ]);
  }
});

/* --- Content that is missing, broken, or hostile ------------------------------------------- */

test('an empty site is read without trouble', async (t) => {
  const content = await contentWith(t);
  for (const folder of ['people', 'courses', 'publications', 'media']) {
    await rm(join(content, folder), { recursive: true });
    await mkdir(join(content, folder));
  }
  const result = await find(content);
  assert.deepEqual(result.flags, []);
  assert.deepEqual(result.notes, [
    'No course is marked as being taught now, so the Teaching page leads with no course.',
  ]);
});

test('a missing folder and a broken entry are noted, and the rest is still checked', async (t) => {
  const content = await contentWith(t, {
    'people/sam-rivera.yaml': student({ year: 2025 }),
    'people/broken.yaml': 'name: "unclosed\nrole: phd\n',
    'people/a-list.yaml': '- one\n- two\n',
    'publications/empty.yaml': '',
  });
  await rm(join(content, 'media'), { recursive: true });
  await rm(join(content, 'courses'), { recursive: true });
  const result = await find(content);
  assert.deepEqual(lines(result), ['student-year people/sam-rivera.yaml likely']);
  // Nothing is said about courses that could not be looked at.
  assert.deepEqual(result.notes, [
    '2 entries in people/ could not be read and were not checked: a-list.yaml, broken.yaml.',
    'The folder courses/ could not be read, so nothing in it was checked.',
    'One entry in publications/ could not be read and was not checked: empty.yaml.',
    'The folder media/ could not be read, so nothing in it was checked.',
  ]);

  const nowhere = await find(join(content, 'no-such-folder'));
  assert.deepEqual(nowhere.flags, []);
  assert.equal(nowhere.notes.length, 4);
});

test('values of the wrong kind are left alone, never guessed at', async (t) => {
  const content = await contentWith(t, {
    'people/text-year.yaml': student({ name: ['Sam', 'Rivera'], year: 'last year' }),
    'people/no-fields.yaml': '{}\n',
    'courses/text-terms.yaml': course({ current: 'yes', terms: 'Fall 2020' }),
    'publications/odd-dates.yaml': paper({
      title: { en: 'A Paper' },
      year: 'MMXX',
      date: '2020-13',
    }),
    'publications/no-year.yaml': paper({ year: undefined, date: '13 March 2020' }),
    'media/odd.yaml': talk({ title: 404, date: 'soon', featured: 'first' }),
    'media/half.yaml': talk({ date: '2026-02-30', featured: 1.5 }),
  });
  const result = await find(content);
  assert.deepEqual(result.flags, []);
  assert.deepEqual(result.notes, []);
});

test('an entry with no name or title is called by its file', async (t) => {
  const content = await contentWith(t, {
    'people/nameless.yaml': student({ name: undefined, year: 2025 }),
    'publications/untitled.yaml': paper({ title: undefined, year: 2024 }),
    'courses/rob-599.yaml': course({ code: undefined, title: undefined, terms: ['Fall 2025'] }),
  });
  const result = await find(content);
  assert.match(
    sentence(result, 'people/nameless.yaml'),
    /^The entry people\/nameless\.yaml is listed/,
  );
  assert.match(
    sentence(result, 'publications/untitled.yaml'),
    /^The entry publications\/untitled\.yaml has been/,
  );
  assert.match(
    sentence(result, 'courses/rob-599.yaml'),
    /^The entry courses\/rob-599\.yaml is marked/,
  );
});

test('markup and very long text in an entry do not reach the sentences', async (t) => {
  const markup = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const content = await contentWith(t, {
    'people/sam-rivera.yaml': student({
      name: `Sam <b>Rivera</b>${markup}\u202e\u0007 ${'x'.repeat(5000)}`,
      role: 'constructor',
      year: 2025,
    }),
    'publications/long.yaml': paper({
      title: `${markup}A long title ${'<'.repeat(60000)}`,
      year: 2024,
    }),
    'publications/lines.yaml': paper({ title: 'One line\nand another\tand\r\nmore', year: 2024 }),
    'courses/rob-599.yaml': course({
      code: `${markup}${'ROB '.repeat(500)}`,
      title: 'word '.repeat(2000),
      terms: [`Fall 2025 (${'as '.repeat(1000)})`, `${markup}Autumn ${' '.repeat(3000)}2025`],
    }),
    'media/second-talk.yaml': talk({ title: `${markup}${'A Talk '.repeat(900)}`, featured: 2 }),
  });
  const result = await find(content);
  assert.equal(result.flags.length, 5);
  assert.equal(result.notes.length, 1);
  for (const text of [...result.flags.map((flag) => flag.what), ...result.notes]) {
    assert.ok(text.length <= 300, `${text.length} characters: ${text}`);
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(text, /[<>\u0000-\u001f\u202e]|script|onerror/);
  }
  assert.equal(
    sentence(result, 'people/sam-rivera.yaml'),
    `Sam Rivera alert(2) ${'x'.repeat(37)}... is listed as a current member, but the year they expected to finish, 2025, has passed.`,
  );
  assert.match(
    sentence(result, 'publications/lines.yaml'),
    /^"One line and another and more" has been/,
  );
});

/* --- Today's date, the real content, and the command line ---------------------------------- */

test("today's date has to be a real date", async (t) => {
  const content = await contentWith(t);
  for (const today of ['yesterday', '2026-12', '2026-02-30', '', undefined]) {
    await assert.rejects(
      findStale({ content, today, sources: SETTINGS }),
      /Today's date must look like 2026-12-01/,
    );
  }
});

test('the real content is read without trouble, and every flag names a file that exists', async (t) => {
  const there = await access(REAL).then(
    () => true,
    () => false,
  );
  if (!there) return t.skip('The real content is not checked out here (see README, "Content").');
  const result = await find(REAL, new Date().toISOString().slice(0, 10));
  for (const flag of result.flags) await access(join(REAL, flag.entry));
});

test('the command line writes the result to a file', async (t) => {
  const content = await contentWith(t, { 'people/sam-rivera.yaml': student({ year: 2025 }) });
  const out = join(content, 'result', 'stale.json');
  const run = (args) =>
    new Promise((done) => {
      execFile(process.execPath, [SCRIPT, ...args], (error, stdout, stderr) =>
        done({ code: error ? error.code : 0, stdout, stderr }),
      );
    });

  const ran = await run(['--content', content, '--out', out, '--today', TODAY]);
  assert.equal(ran.code, 0, ran.stderr);
  assert.match(ran.stdout, /^Stale entries: 1 flagged, 1 of them likely out of date\./);
  assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), await find(content));

  const noOut = await run(['--content', content]);
  assert.equal(noOut.code, 2);
  assert.match(noOut.stderr, /^Usage: node scripts\/review\/stale\.mjs --content/);
});
