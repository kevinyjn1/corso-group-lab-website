/**
 * The admin page (src/pages/admin.astro): the lists it reads from GitHub, the buttons on a
 * draft, and the box that turns a request in plain words into GitHub's own form, filled in.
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

type State = 'loading' | 'list' | 'empty' | 'failed';

const JSON_FROM_GITHUB = { Accept: 'application/vnd.github+json' };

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
const isReview = (entry: Entry) => automated(entry) && entry.title.startsWith('Monthly review, ');

const day = (date: Date, timeZone?: string) =>
  date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone });

/** Asks GitHub for issues and pull requests of the repository. It answers without a sign-in. */
async function read(repo: string, query: string): Promise<Entry[]> {
  const response = await fetch(`https://api.github.com/repos/${repo}/issues?${query}`, {
    headers: JSON_FROM_GITHUB,
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const entries: unknown = await response.json();
  if (!Array.isArray(entries)) throw new Error('GitHub did not answer with a list');
  return entries.filter(
    (entry): entry is Entry =>
      Number.isInteger(entry?.number) &&
      typeof entry?.title === 'string' &&
      typeof entry?.created_at === 'string',
  );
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

/** When the person comes back from GitHub: what became of the drafts they went there for. */
function watch(root: HTMLElement, repo: string) {
  let asking = false;
  const check = async () => {
    if (asking || document.visibilityState !== 'visible') return;
    asking = true;
    for (const row of root.querySelectorAll<HTMLElement>('[data-admin-asked]')) {
      try {
        const response = await fetch(
          `https://api.github.com/repos/${repo}/pulls/${row.dataset.adminDraft}`,
          { headers: JSON_FROM_GITHUB },
        );
        const pull: unknown = response.ok ? await response.json() : undefined;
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
    asking = false;
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
}

function fill(root: HTMLElement, name: string, entries: Entry[], strangers: number, repo: string) {
  const list = root.querySelector<HTMLElement>(`[data-admin-list="${name}"]`);
  if (!list) return;
  const site = `https://github.com/${repo}`;
  const drafts = name === 'proposals';

  list.querySelector('ul')!.replaceChildren(
    ...entries.map((entry) => {
      const row = copyOf(root, drafts ? '[data-admin-draft-row]' : '[data-admin-row]');
      const link = row.querySelector('a')!;
      const when = row.querySelector('time')!;
      const opened = new Date(entry.created_at);
      link.textContent = entry.title;
      link.href = `${site}/${entry.pull_request ? 'pull' : 'issues'}/${entry.number}`;
      when.textContent = day(opened);
      when.dateTime = opened.toISOString();
      row.querySelector('[data-admin-note]')!.textContent = notes[name](entry);
      if (drafts) draft(root, row, entry, repo);
      return row;
    }),
  );
  show(list, entries.length > 0 ? 'list' : 'empty');

  const others = list.querySelector<HTMLElement>(':scope > [data-admin-others]');
  if (others) {
    others.hidden = strangers === 0;
    others.querySelector('[data-admin-count]')!.textContent =
      strangers === 1 ? '1 more was' : `${strangers} more were`;
  }
}

/** The lists of what is open, and the line on the last monthly review. */
async function lists(root: HTMLElement, repo: string) {
  const site = `https://github.com/${repo}`;
  const all = [...root.querySelectorAll<HTMLElement>('[data-admin-list]')];
  for (const list of all) show(list, 'loading');

  try {
    const open = await read(repo, 'state=open&per_page=100');
    const kinds: Record<string, (entry: Entry) => boolean> = {
      proposals: (entry) => Boolean(entry.pull_request),
      requests: (entry) => !entry.pull_request && isRequest(entry),
      notes: (entry) => !entry.pull_request && !isRequest(entry),
    };
    for (const [name, belongs] of Object.entries(kinds)) {
      const entries = open.filter(belongs);
      const shown = entries.filter(ours);
      fill(root, name, shown, entries.length - shown.length, repo);
    }
  } catch {
    for (const list of all) show(list, 'failed');
    return;
  }

  // The last monthly review, whether its report is still open or not. Without it the page still
  // says everything else, so a failure here is not shown.
  const line = root.querySelector<HTMLElement>('[data-admin-last]');
  if (!line) return;
  const last = (await read(repo, 'state=all&per_page=50').catch(() => [])).find(isReview);
  if (!last) return;
  const when = line.querySelector('time')!;
  const link = line.querySelector('a')!;
  const opened = new Date(last.created_at);
  when.textContent = day(opened);
  when.dateTime = opened.toISOString();
  link.textContent = last.title;
  link.href = `${site}/${last.pull_request ? 'pull' : 'issues'}/${last.number}`;
  line.hidden = false;
}

/** When the review runs next: the first of a month at 09:17 UTC, as its workflow is set. */
function nextReview(root: HTMLElement) {
  const line = root.querySelector<HTMLElement>('[data-admin-next]');
  if (!line) return;
  const now = new Date();
  const first = (months: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1, 9, 17));
  const next = first(0) > now ? first(0) : first(1);
  const when = line.querySelector('time')!;
  when.textContent = day(next, 'UTC');
  when.dateTime = next.toISOString();
  line.hidden = false;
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
  void lists(root, root.dataset.repo);
}
