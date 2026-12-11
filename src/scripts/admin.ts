/**
 * The admin page (src/pages/admin.astro): the lists it reads from GitHub, what it says about the
 * monthly review, the buttons on a draft, and the box that turns a request in plain words into
 * GitHub's own form, filled in.
 *
 * The page can change nothing. It asks GitHub for the public record of the content repository,
 * which anyone may read without signing in, and shows it. Approving and declining happen on
 * GitHub, under the person's own account: the buttons here open the draft there. What is read
 * is treated as text from a stranger: it is only ever set as text, never as markup, and every
 * link is built here from the repository's name and a number.
 */
import './draw/index';

/** An issue or a pull request, as GitHub's public record gives it. */
interface Entry {
  number: number;
  title: string;
  created_at: string;
  body?: string | null;
  comments?: number;
  pull_request?: unknown;
  labels?: { name?: string }[];
  user?: { login?: string; type?: string } | null;
  author_association?: string;
}

/** One run of the monthly review, as GitHub's public record of its workflow gives it. */
interface Run {
  id: number;
  /** "completed" once it has ended. Anything else is a run that waits or is under way. */
  status: string;
  /** How it ended: "success", "failure", "cancelled", "skipped" and others. */
  conclusion?: string | null;
  created_at: string;
  run_started_at?: string | null;
  updated_at?: string | null;
  /** The name its workflow gave it: a rehearsal's begins with "Rehearsal". */
  display_title?: string | null;
}

type State = 'loading' | 'list' | 'empty' | 'failed';

const JSON_FROM_GITHUB = { Accept: 'application/vnd.github+json' };

/** How many of the newest issues and pull requests are asked for, open or not. */
const RECORD = 50;

/**
 * Whether an entry was opened by the website's own workflows or by someone who was added to
 * the repository. Anyone on GitHub can open an issue or a pull request on a public repository;
 * what a stranger opened is counted here and not shown.
 */
const GROUP = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const automated = (entry: Entry) =>
  entry.user?.type === 'Bot' && entry.user.login === 'github-actions[bot]';
const ours = (entry: Entry) => automated(entry) || GROUP.has(entry.author_association ?? '');

const isRequest = (entry: Entry) => (entry.labels ?? []).some((label) => label.name === 'request');

/** How the review's workflow titles what it opens (scripts/review/propose.mjs). */
const REVIEW = 'Monthly review, ';
const REHEARSAL = 'Rehearsal of the monthly review';
const isReview = (entry: Entry) => automated(entry) && entry.title.startsWith(REVIEW);
const isReport = (entry: Entry) =>
  automated(entry) && (entry.title.startsWith(REVIEW) || entry.title.startsWith(REHEARSAL));

const day = (date: Date, timeZone?: string) =>
  date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone });
/** An hour and a minute in the reader's own time: "2:14 PM". */
const clock = (date: Date) =>
  date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function setTime(element: HTMLTimeElement, date: Date, words: (date: Date) => string) {
  element.textContent = words(date);
  element.dateTime = date.toISOString();
}

/**
 * GitHub's "no" to a question. A visitor who has not signed in gets a set number of answers an
 * hour (60), counted for the whole network they are on. When those are used up, `limit` says so,
 * and when GitHub answers again.
 */
class Refused extends Error {
  readonly limit?: { questions: number; until?: Date };

  constructor(response: Response) {
    super(`GitHub answered ${response.status}`);
    const used =
      (response.status === 403 || response.status === 429) &&
      response.headers.get('x-ratelimit-remaining') === '0';
    if (!used) return;
    const questions = Number(response.headers.get('x-ratelimit-limit'));
    const until = new Date(Number(response.headers.get('x-ratelimit-reset')) * 1000);
    this.limit = {
      questions: Number.isInteger(questions) && questions > 0 ? questions : 60,
      until: until.getTime() > 0 ? until : undefined,
    };
  }
}

/**
 * Asks GitHub about the repository. It answers without a sign-in. GitHub lets a browser keep an
 * answer for a minute and hand it back unasked. This page says when it read what it shows, and
 * is asked again on purpose, so its questions go past what the browser kept.
 */
async function get(repo: string, path: string): Promise<unknown> {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    headers: JSON_FROM_GITHUB,
    cache: 'no-store',
  });
  if (!response.ok) throw new Refused(response);
  return response.json();
}

/** The issues and pull requests of the repository, newest first. */
async function read(repo: string, query: string): Promise<Entry[]> {
  const entries = await get(repo, `issues?${query}`);
  if (!Array.isArray(entries)) throw new Error('GitHub did not answer with a list');
  return entries.filter(
    (entry): entry is Entry =>
      Number.isInteger(entry?.number) &&
      typeof entry?.title === 'string' &&
      typeof entry?.created_at === 'string' &&
      !Number.isNaN(Date.parse(entry.created_at)),
  );
}

/** When a run began. */
const began = (run: Run) => Date.parse(run.run_started_at ?? run.created_at);

/** The newest runs of the monthly review, newest first. */
async function readRuns(repo: string): Promise<Run[]> {
  const answer = await get(repo, 'actions/workflows/monthly-review.yml/runs?per_page=10');
  const runs = (answer as { workflow_runs?: unknown } | null)?.workflow_runs;
  if (!Array.isArray(runs)) throw new Error('GitHub did not answer with the runs');
  return runs
    .filter(
      (run): run is Run =>
        Number.isSafeInteger(run?.id) &&
        typeof run?.status === 'string' &&
        typeof run?.created_at === 'string' &&
        !Number.isNaN(began(run)),
    )
    .sort((a, b) => began(b) - began(a));
}

/*
 * The monthly review: the run under way, and the last one that ran to its end.
 */

/** What is known of the review's runs. */
interface Review {
  running?: { run: Run; rehearsal: boolean };
  last?: {
    run: Run;
    /** The pull request or the issue the run opened. A month with nothing to say opens none. */
    report?: Entry;
    /** Whether the record that was read reaches back to the run, so that no report means none. */
    reached: boolean;
  };
}

/**
 * The report a run opened. Neither names the other, so it is the report the automation opened
 * while the run was under way, or within two minutes of its end.
 */
function reportOf(run: Run, record: Entry[]) {
  const from = began(run);
  const ended = Date.parse(run.updated_at ?? '');
  const to = (Number.isNaN(ended) ? from : ended) + 2 * 60_000;
  return record.find((entry) => {
    const opened = Date.parse(entry.created_at);
    return isReport(entry) && opened >= from && opened <= to;
  });
}

/** A rehearsal tests the review and proposes nothing. Its run, or its report, is named as one. */
const isRehearsal = (run: Run, report?: Entry) =>
  (run.display_title ?? '').startsWith('Rehearsal') || Boolean(report?.title.startsWith(REHEARSAL));

/**
 * @param runs The newest runs, newest first.
 * @param record The newest issues and pull requests. Without them a rehearsal cannot be told
 *   from a review, so nothing is said about the last review.
 * @param reaches How far back that record goes.
 */
function reviewOf(runs: Run[], record: Entry[] | undefined, reaches: number): Review {
  const review: Review = {};
  const running = runs.find((run) => run.status !== 'completed');
  if (running) review.running = { run: running, rehearsal: isRehearsal(running) };
  for (const run of record ? runs : []) {
    // A run that was skipped did nothing: its account may not start a review.
    if (run.status !== 'completed' || run.conclusion === 'skipped') continue;
    const report = reportOf(run, record!);
    if (isRehearsal(run, report)) continue;
    review.last = { run, report, reached: reaches <= began(run) };
    break;
  }
  return review;
}

/** What a report's title says after it names the month: "Nothing to add, 7 things to look at". */
function foundIn(title: string) {
  const at = title.indexOf(': ');
  const words = (at < 0 ? '' : title.slice(at + 2)).trim() || title;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Shows the parts of a list that belong to its state, and no others. */
function show(list: HTMLElement, state: State) {
  list.dataset.state = state;
  for (const part of list.querySelectorAll<HTMLElement>(':scope > [data-when]')) {
    part.hidden = !part.dataset.when!.split(' ').includes(state);
  }
}

/** A copy of one of the page's <template>s, so that the page's styles reach what is made. */
function copyOf(root: ParentNode, selector: string) {
  const made = root.querySelector<HTMLTemplateElement>(`template${selector}`)!;
  return document.importNode(made.content, true).firstElementChild as HTMLElement;
}

/** What stands under a row's title. */
const notes: Record<string, (entry: Entry) => string> = {
  proposals(entry) {
    const request = /^Request #(\d+):/.exec(entry.title);
    if (request) return `Drafted from request ${request[1]}.`;
    if (isReview(entry)) return 'Drafted by the monthly review.';
    return automated(entry)
      ? "Drafted by the website's automation."
      : `Opened by ${entry.user?.login ?? 'someone in the group'}.`;
  },
  requests(entry) {
    const replies = entry.comments ?? 0;
    const said =
      replies === 0 ? 'No reply yet.' : replies === 1 ? '1 reply.' : `${replies} replies.`;
    return `Asked by ${entry.user?.login ?? 'someone in the group'}. ${said}`;
  },
  notes(entry) {
    return automated(entry)
      ? "From the website's automation."
      : `From ${entry.user?.login ?? 'someone in the group'}.`;
  },
};

/*
 * A draft's buttons.
 *
 * Preview opens, under the draft, what it would change (./preview.ts, loaded when first asked
 * for). Approve and Decline open the draft on GitHub, at the foot of its page, where its
 * "Merge pull request" and "Close pull request" buttons are: GitHub asks for the sign-in and
 * for the confirmation. When the person comes back, the page asks GitHub what became of it.
 */

const STEPS = {
  approve: 'Press Merge pull request there, then Confirm merge.',
  decline: 'Press Close pull request there.',
};

function draft(root: HTMLElement, row: HTMLElement, entry: Entry, repo: string) {
  const onGitHub = `https://github.com/${repo}/pull/${entry.number}`;
  row.dataset.adminDraft = String(entry.number);

  const button = row.querySelector<HTMLButtonElement>('[data-admin-preview]')!;
  const panel = row.querySelector<HTMLElement>('[data-admin-panel]')!;
  const named = (words: string) => `${words}: ${entry.title}`;
  button.setAttribute('aria-label', named('Preview'));
  panel.id = `preview-of-${entry.number}`;
  button.setAttribute('aria-controls', panel.id);
  let filled = false;
  button.addEventListener('click', async () => {
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Hide preview' : 'Preview';
    button.setAttribute('aria-label', named(open ? 'Hide preview' : 'Preview'));
    panel.hidden = !open;
    if (!open || filled) return;
    filled = true;
    panel.replaceChildren(copyOf(root, '[data-panel="loading"]'));
    try {
      const { preview } = await import('./preview');
      await preview(panel, root, { repo, number: entry.number, body: entry.body ?? '' });
    } catch {
      // Asked again the next time the preview is opened.
      filled = false;
      const failed = copyOf(root, '[data-panel="failed"]');
      failed.querySelector('a')!.href = `${onGitHub}/files`;
      panel.replaceChildren(failed);
    }
  });

  const next = row.querySelector<HTMLElement>('[data-admin-step]')!;
  for (const [name, step] of Object.entries(STEPS)) {
    const link = row.querySelector<HTMLAnchorElement>(`[data-admin-${name}]`)!;
    link.href = `${onGitHub}#issuecomment-new`;
    link.setAttribute('aria-label', named(name === 'approve' ? 'Approve' : 'Decline'));
    link.addEventListener('click', () => {
      next.textContent = `GitHub opened in a new tab. ${step} This page shows the result when you come back.`;
      next.hidden = false;
      row.dataset.adminAsked = '';
    });
  }
}

/** Puts rows in a list in their order. A row that is already in its place is not touched. */
function place(list: HTMLElement, rows: HTMLElement[]) {
  for (const row of [...list.children]) {
    if (!rows.includes(row as HTMLElement)) row.remove();
  }
  rows.forEach((row, at) => {
    if (list.children[at] !== row) list.insertBefore(row, list.children[at] ?? null);
  });
}

/** When the review runs next: the first of a month at 09:17 UTC, as its workflow is set. */
function nextReview(root: HTMLElement) {
  const line = root.querySelector<HTMLElement>('[data-admin-next]');
  if (!line) return;
  const now = new Date();
  const first = (months: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1, 9, 17));
  setTime(line.querySelector('time')!, first(0) > now ? first(0) : first(1), (date) =>
    day(date, 'UTC'),
  );
  line.hidden = false;
}

/** How long the page waits between two looks at a review that is under way, and how often. */
const MINUTE = 60_000;
const LOOKS = 15;

/**
 * Everything the page reads from GitHub: the lists of what is open, and the monthly review.
 *
 * It is read when the page opens and again when the person asks ("Check again"). A second
 * reading changes only what changed: a draft that is still open keeps its row, so an open
 * preview stays open, and a draft the person went to GitHub for stays to say what became of it.
 */
function watch(root: HTMLElement, repo: string) {
  const site = `https://github.com/${repo}`;
  const part = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const lists = [...root.querySelectorAll<HTMLElement>('[data-admin-list]')];
  const button = part<HTMLButtonElement>('[data-admin-refresh]');
  const stamp = part('[data-admin-read]');
  const runStep = part('[data-admin-run-step]');
  /** What the last review came to: words, or a link to its report with a period after it. */
  const outcome = part('[data-admin-outcome]');
  const report = outcome.querySelector('a')!;
  const address = (entry: Entry) =>
    `${site}/${entry.pull_request ? 'pull' : 'issues'}/${entry.number}`;

  /** The rows each list shows, by the number of what they show. */
  const made = new Map<string, Map<number, HTMLElement>>();
  /** A whole reading is under way. */
  let reading = false;
  /** The reading that is the newest. An answer to an older question is not shown over it. */
  let turn = 0;
  /** The lists have been read once, so the page shows something. */
  let shown = false;

  function rowOf(name: string, entry: Entry) {
    const drafts = name === 'proposals';
    const row = copyOf(root, drafts ? '[data-admin-draft-row]' : '[data-admin-row]');
    if (drafts) draft(root, row, entry, repo);
    return row;
  }

  /** Fills a list. Returns whether a draft the person went to GitHub for is no longer open. */
  function fill(name: string, entries: Entry[], strangers: number) {
    const list = root.querySelector<HTMLElement>(`[data-admin-list="${name}"]`);
    if (!list) return false;
    const rows = list.querySelector('ul')!;
    const had = made.get(name) ?? new Map<number, HTMLElement>();
    const have = new Map<number, HTMLElement>();

    const ordered = entries.map((entry) => {
      // A draft that was declined and opened again is a draft to settle again.
      const kept = had.get(entry.number);
      const row = kept && !('adminSettled' in kept.dataset) ? kept : rowOf(name, entry);
      const link = row.querySelector('a')!;
      link.textContent = entry.title;
      link.href = address(entry);
      setTime(row.querySelector('time')!, new Date(entry.created_at), day);
      row.querySelector('[data-admin-note]')!.textContent = notes[name](entry);
      have.set(entry.number, row);
      return row;
    });

    // A draft the person went to GitHub for stays where it was, to say what became of it.
    const before = [...rows.children];
    let gone = false;
    for (const [number, row] of had) {
      if (have.has(number)) continue;
      const unsettled = 'adminAsked' in row.dataset;
      if (!unsettled && !('adminSettled' in row.dataset)) continue;
      ordered.splice(Math.min(before.indexOf(row), ordered.length), 0, row);
      have.set(number, row);
      gone ||= unsettled;
    }

    made.set(name, have);
    place(rows, ordered);
    show(list, ordered.length > 0 ? 'list' : 'empty');

    const others = list.querySelector<HTMLElement>(':scope > [data-admin-others]');
    if (others) {
      others.hidden = strangers === 0;
      others.querySelector('[data-admin-count]')!.textContent =
        strangers === 1 ? '1 more was' : `${strangers} more were`;
    }
    return gone;
  }

  /** What became of the drafts the person went to GitHub for. */
  let settling = false;
  async function settle() {
    if (settling || document.visibilityState !== 'visible') return;
    settling = true;
    for (const row of root.querySelectorAll<HTMLElement>('[data-admin-asked]')) {
      try {
        const pull = await get(repo, `pulls/${row.dataset.adminDraft}`);
        const { state, merged } = (pull ?? {}) as { state?: unknown; merged?: unknown };
        if (state !== 'closed') continue;
        delete row.dataset.adminAsked;
        row.dataset.adminSettled = merged === true ? 'approved' : 'declined';
        row.querySelector<HTMLElement>('[data-admin-actions]')!.hidden = true;
        row.querySelector<HTMLElement>('[data-admin-step]')!.textContent =
          merged === true
            ? 'Approved on GitHub. The website publishes it within about three minutes.'
            : 'Declined on GitHub. Nothing was published.';
      } catch {
        // Still to be asked the next time the person comes back.
      }
    }
    settling = false;
  }

  /*
   * The monthly review.
   */

  function showRunning(running: Review['running']) {
    const line = part('[data-admin-running]');
    line.hidden = !running;
    if (!running) return;
    line.querySelector('[data-admin-kind]')!.textContent = running.rehearsal
      ? 'A rehearsal of the review'
      : 'A review';
    setTime(line.querySelector('time')!, new Date(began(running.run)), clock);
  }

  /** Without a review to show, neither line is: an old one is never left standing. */
  function showReview(review: Review) {
    showRunning(review.running);
    const line = part('[data-admin-last]');
    line.hidden = !review.last;
    if (!review.last) return;
    const { run, reached } = review.last;
    setTime(line.querySelector('time')!, new Date(began(run)), day);
    if (run.conclusion !== 'success') {
      report.textContent = 'It could not finish';
      report.href = `${site}/actions/runs/${run.id}`;
      outcome.replaceChildren(report, '.');
    } else if (review.last.report) {
      const found = foundIn(review.last.report.title);
      report.textContent = found;
      report.href = address(review.last.report);
      outcome.replaceChildren(report, /[.!?]$/.test(found) ? '' : '.');
    } else {
      // Only said when the record that was read would hold the report, had there been one.
      outcome.replaceChildren(reached ? 'It found nothing to add and nothing to look at.' : '');
    }
  }

  /*
   * A review that is under way, or that the person went to GitHub to start, is looked at again
   * once a minute while the page is in view, and whenever the person comes back to the page.
   * When it has ended, everything is read again, so that what it drafted is listed.
   */

  /** The newest run that was read, and whether a run was under way then. */
  let newest: number | undefined;
  let underWay = false;
  /** "Run the review now" was pressed, with the newest run known then, if any was known. */
  let asked: { known: boolean; newest?: number } | undefined;
  let runsKnown = false;
  let looks = 0;
  let timer: number | undefined;
  let looking = false;

  function follow(runs: Run[]) {
    const first = runs[0]?.id;
    if (asked && !asked.known) asked = { known: true, newest: first };
    else if (asked && first !== asked.newest) started();
    const now = runs.some((run) => run.status !== 'completed');
    if (now && !underWay) looks = 0;
    newest = first;
    underWay = now;
    runsKnown = true;
    if (underWay || asked) wait();
    else window.clearTimeout(timer);
  }

  /** The review the person went to start has started, or the page has stopped waiting for it. */
  function started() {
    asked = undefined;
    runStep.hidden = true;
  }

  function wait() {
    window.clearTimeout(timer);
    if (looks >= LOOKS) {
      if (!underWay) started();
      return;
    }
    timer = window.setTimeout(async () => {
      if (document.visibilityState === 'visible') {
        looks += 1;
        await look();
      }
      if (underWay || asked) wait();
    }, MINUTE);
  }

  async function look() {
    if (reading || looking) return;
    looking = true;
    const mine = turn;
    const runs = await readRuns(repo).catch(() => undefined);
    looking = false;
    // Not answered: the next look asks again. Or a whole reading began meanwhile, and shows more.
    if (!runs || mine !== turn) return;
    const running = runs.find((run) => run.status !== 'completed');
    if (!running && (underWay || runs[0]?.id !== newest)) return readAll();
    if (running) showRunning({ run: running, rehearsal: isRehearsal(running) });
    follow(runs);
  }

  /*
   * A whole reading.
   */

  async function readAll() {
    if (reading) return;
    reading = true;
    turn += 1;
    button.disabled = true;
    stamp.textContent = 'Asking GitHub.';
    if (!shown) for (const list of lists) show(list, 'loading');
    try {
      const [open, all, runs] = await Promise.allSettled([
        read(repo, 'state=open&per_page=100'),
        read(repo, `state=all&per_page=${RECORD}`),
        readRuns(repo),
      ]);
      const answered = <T>(answer: PromiseSettledResult<T>) =>
        answer.status === 'fulfilled' ? answer.value : undefined;

      const entries = answered(open);
      if (entries) {
        const kinds: Record<string, (entry: Entry) => boolean> = {
          proposals: (entry) => Boolean(entry.pull_request),
          requests: (entry) => !entry.pull_request && isRequest(entry),
          notes: (entry) => !entry.pull_request && !isRequest(entry),
        };
        let gone = false;
        for (const [name, belongs] of Object.entries(kinds)) {
          const kind = entries.filter(belongs);
          const listed = kind.filter(ours);
          if (fill(name, listed, kind.length - listed.length)) gone = true;
        }
        shown = true;
        if (gone) void settle();
      } else if (!shown) {
        for (const list of lists) show(list, 'failed');
      }

      const newestRuns = answered(runs);
      if (newestRuns) {
        // A run's report is looked for among what is open and among the newest of everything.
        const everything = answered(all);
        const whole = !everything || everything.length < RECORD;
        showReview(
          reviewOf(
            newestRuns,
            everything && [...(entries ?? []), ...everything],
            whole ? -Infinity : Date.parse(everything.at(-1)!.created_at),
          ),
        );
        follow(newestRuns);
      } else if (entries) {
        // The lists were read and the runs were not: what an earlier reading said of the review
        // is not left standing beside them as if it were as new.
        showReview({});
      }

      const limit = [open, all, runs]
        .map((answer) =>
          answer.status === 'rejected' && answer.reason instanceof Refused
            ? answer.reason.limit
            : undefined,
        )
        .find(Boolean);
      if (limit) {
        const again = limit.until ? `at ${clock(limit.until)}` : 'within the hour';
        stamp.textContent = `GitHub answers ${limit.questions} questions an hour from one network, and this one has used them. It answers again ${again}.`;
      } else if (!entries) {
        stamp.textContent = shown
          ? 'GitHub did not answer. What is shown may be out of date.'
          : 'GitHub did not answer.';
      } else {
        stamp.textContent = `Read from GitHub at ${clock(new Date())}.`;
      }
    } finally {
      button.disabled = false;
      reading = false;
    }
  }

  button.addEventListener('click', () => void readAll());

  part('[data-admin-run]').addEventListener('click', () => {
    runStep.textContent =
      'GitHub opened in a new tab. Press Run workflow there, then the green Run workflow button. This page shows the review once it starts.';
    runStep.hidden = false;
    asked = { known: runsKnown, newest };
    looks = 0;
    wait();
  });

  // When the person comes back from GitHub.
  const back = () => {
    if (document.visibilityState !== 'visible') return;
    void settle();
    if (underWay || asked) void look();
  };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);

  void readAll();
}

/** A request's title: its first line, cut at a word if it runs long, without its last period. */
function titleOf(text: string) {
  const line = text.split('\n')[0].trim().replace(/\.$/, '');
  if (line.length <= 70) return line;
  const cut = line.slice(0, 70);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).trimEnd()}...`;
}

/** Keeps the link to GitHub's form filled in with what is written in the box. */
function ask(root: HTMLElement) {
  const box = root.querySelector<HTMLTextAreaElement>('[data-admin-text]');
  const link = root.querySelector<HTMLAnchorElement>('[data-admin-send]');
  if (!box || !link) return;
  const form = link.href;
  const fillIn = () => {
    const text = box.value.trim();
    const url = new URL(form);
    if (text) {
      url.searchParams.set('title', titleOf(text));
      url.searchParams.set('body', text);
    }
    link.href = url.href;
  };
  box.addEventListener('input', fillIn);
  fillIn();
}

const root = document.querySelector<HTMLElement>('[data-admin]');
if (root?.dataset.repo) {
  ask(root);
  nextReview(root);
  watch(root, root.dataset.repo);
}
