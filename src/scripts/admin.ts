/**
 * The admin page (src/pages/admin.astro): the lists it reads from GitHub, and the box that
 * turns a request in plain words into GitHub's own form, filled in.
 *
 * The page can change nothing. It asks GitHub for the public record of the content repository,
 * which anyone may read without signing in, and shows it. What it reads is treated as text
 * from a stranger: it is only ever set as text, never as markup, and every link is built here
 * from the repository's name and a number.
 */
import './draw/index';

/** An issue or a pull request, as GitHub's public record gives it. */
interface Entry {
  number: number;
  title: string;
  created_at: string;
  comments?: number;
  pull_request?: unknown;
  labels?: { name?: string }[];
  user?: { login?: string; type?: string } | null;
  author_association?: string;
}

type State = 'loading' | 'list' | 'empty' | 'failed';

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
    headers: { Accept: 'application/vnd.github+json' },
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
  for (const part of list.querySelectorAll<HTMLElement>('[data-when]')) {
    part.hidden = !part.dataset.when!.split(' ').includes(state);
  }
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

function fill(root: HTMLElement, name: string, entries: Entry[], strangers: number, site: string) {
  const list = root.querySelector<HTMLElement>(`[data-admin-list="${name}"]`);
  const row = root.querySelector<HTMLTemplateElement>('template[data-admin-row]');
  if (!list || !row) return;

  const rows = list.querySelector('ul')!;
  rows.replaceChildren(
    ...entries.map((entry) => {
      const item = row.content.cloneNode(true) as DocumentFragment;
      const link = item.querySelector('a')!;
      const when = item.querySelector('time')!;
      const opened = new Date(entry.created_at);
      link.textContent = entry.title;
      link.href = `${site}/${entry.pull_request ? 'pull' : 'issues'}/${entry.number}`;
      when.textContent = day(opened);
      when.dateTime = opened.toISOString();
      item.querySelector('[data-admin-note]')!.textContent = notes[name](entry);
      return item;
    }),
  );
  show(list, entries.length > 0 ? 'list' : 'empty');

  const others = list.querySelector<HTMLElement>('[data-admin-others]');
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
      fill(root, name, shown, entries.length - shown.length, site);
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
  void lists(root, root.dataset.repo);
}
