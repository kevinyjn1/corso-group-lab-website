# Corso Group website

Website for the Corso Group (COG) at the University of Michigan, led by Prof. Jason J. Corso.
It is a redesign of [web.eecs.umich.edu/~jjcorso](https://web.eecs.umich.edu/~jjcorso/).

Built with [Astro](https://astro.build). The output is plain static HTML, CSS, and a small amount
of JavaScript, so it can be hosted anywhere - including a university web directory.

## Quick start

Requires Node.js 22.23 or newer.

```bash
npm install
npm run dev
```

| Command            | What it does                                                    |
| ------------------ | --------------------------------------------------------------- |
| `npm run dev`      | Start the dev server with live reload                           |
| `npm run build`    | Build the static site into `dist/`                              |
| `npm run preview`  | Serve the built site locally                                    |
| `npm run check`    | Type-check the code and validate all content against its schema |
| `npm run format`   | Format everything with Prettier                                 |
| `npm test`         | Build the site and run the end-to-end tests (Playwright)        |
| `npm run verify`   | Formatting, type and content checks, build, and tests in one go |
| `npm run content`  | Fetch the live content into `content/`                          |
| `npm run dev:live` | Start the dev server on the live content                        |
| `npm run publish`  | Publish the site now (needs the GitHub CLI, signed in)          |

The first test run needs a browser: `npx playwright install chromium`.

## Content

The site's code is here. Its content (every paper, person, talk, release, and research area) is
in a second repository,
[corso-group-lab-website-content](https://github.com/kevinyjn1/corso-group-lab-website-content),
where people who are not programmers change it: by asking in plain words, or by editing an
entry's file in the browser. **That repository's README is the guide to changing and to managing
the site.** This section is for whoever works on the code.

### Where the site reads content from

Each entry is one small YAML file named by its id, in a folder per kind:

| Folder          | One file per                       |
| --------------- | ---------------------------------- |
| `publications/` | paper                              |
| `people/`       | person, current or alumni          |
| `media/`        | talk, podcast, article, or essay   |
| `resources/`    | dataset or software release        |
| `areas/`        | research area (a fixed set of six) |

The site builds from the folder named in `CONTENT_DIR`. Without it, it builds from
[`sample-content/`](sample-content/): a frozen copy of the content, kept here so that the code can
be built and tested on its own and so that the tests of the design have fixed words to test
against. To work with the live content instead, run `npm run content` once (it clones the content
repository into `content/`, which Git ignores here) and then `npm run dev:live`.

Text and other parts of the pages that are not lists are still in the code, mostly in
`src/lib/` (`site.ts`, `thesis.ts`, `vigil.ts`) and in the pages themselves.

### The rules an entry must meet

[`src/content.config.ts`](src/content.config.ts) says what each kind of entry holds. A build that
finds a wrong value stops and names the entry and the field. The rules read what a form writes (a
box left empty is "not given"), and refuse a value of the wrong kind, a field they do not know, and
any link that is not an `http` or `https` address.

When a rule changes, three things change together: the rule here, the form in the content
repository's `.pages.yml`, and the sample content. The CI job "Verify (live content)" builds the
live content with the new code and fails if they no longer fit, and the code is not released
until it passes.

Pictures are still part of the code. A portrait is an image in `src/assets/people/` named after
the person's file (`yayuan-li.jpg` for `people/yayuan-li.yaml`); people without one are shown by
their initials. A YouTube video's thumbnail is an image in `src/assets/media/` named after its
`youtubeId`.

The home page names some of the venues the group publishes at; the build stops if a venue it
names has fewer than five papers on the list.

## Security

The site is static: no server, no logins, no forms, no cookies, no outside scripts. What can go
wrong is that its content or its code is changed by someone who should not, so that is what the
setup guards.

- **No outside service can write to either repository.** Content is changed only by people who
  were added to the content repository, and by its own workflows, whose drafts a person approves.
- **Content is untrusted until checked.** Before a publish,
  [`scripts/content-gate.mjs`](scripts/content-gate.mjs) copies from the content repository only
  what it recognizes (the five folders, plain `.yaml` files with simple names, one entry each, of a
  sane size, with no links to other places and no YAML tricks) and never runs anything it reads.
  Then the rules above check every field, and
  [`tests/publish.spec.ts`](tests/publish.spec.ts) tests every page of the build.
- **Only the site's own code runs in a visitor's browser.** Every page carries a content
  security policy (`security.csp` in [`astro.config.mjs`](astro.config.mjs)): scripts and style
  sheets must be the site's own, each inline one by its hash; the only outside frame is the video
  player; forms and plugins are refused. So text or a link slipped into the content cannot run
  code.
- **Publishing happens in one place.** The content repository's workflow builds with the code at
  this repository's `release` branch, which CI moves only to a commit that has passed every
  check, and it publishes only from that repository's `main` branch.
- **The live site is read, not trusted.** A publish fetches the earlier files it keeps online
  (see [Publishing](#publishing)) from the live site. It takes only files with plain names in the
  folder of fingerprinted files, and nothing the live site answers can stop a publish.
- **The admin page holds nothing.** [`/admin/`](#the-admin-page) shows GitHub's public record of
  the content repository and can change nothing: it has no password, no key and no server.
  Approving and declining happen on GitHub under the person's own account; the page's buttons
  only open the draft there. It is the one page allowed to contact another site
  (`connect-src https://api.github.com`, added for that page alone). What it reads, a draft's
  files included, is parsed as data and shown as plain text. Its links to GitHub are built from
  the repository's name, a number and a file's name; the one other link it makes, to the source
  the automation gives for an entry, is made only for an `http` or `https` address and is shown
  under that address's host. What a stranger opened there is counted and not shown.
- **No key is stored.** The monthly review and the plain-words requests (below) ask an AI model.
  The one job that sends the request signs in through GitHub: GitHub vouches that the run is the
  content repository's `main` branch, and the Claude API, which was told once to trust exactly
  that, returns a pass that lasts ten minutes
  ([`ask.mjs`](scripts/review/ask.mjs)). That job runs this repository's tested code, reads no
  content but what the gate let through, and has no right to change either repository. Nothing,
  in either repository, is a secret.

`npm run test:content` runs the tests of the gate, of the rules, and of the monthly review: what
each lets through and what each stops.

## The monthly review

Entries reach the site when someone adds them (see "Requests in plain words" below). The monthly
review is the net under that: on the first of each month it looks for what the site is missing
or has let go out of date, and proposes the changes. A person approves them. It never publishes.

It is the content repository's
[Monthly review workflow](https://github.com/kevinyjn1/corso-group-lab-website-content/actions/workflows/monthly-review.yml),
running the code in [`scripts/review/`](scripts/review/) in three steps:

1. **Look** ([`find.mjs`](scripts/review/find.mjs)). Four plain scripts, with no AI in them:
   - [`papers.mjs`](scripts/review/papers.mjs) looks for papers of the last nine months that
     list Prof. Corso as an author. It asks OpenAlex for the works under its id for him, and
     arXiv for the papers of anyone with his family name, and keeps those that print his name in
     one of three accepted spellings. It reports the ones the site does not list, and the site's
     preprints that have since been published somewhere. For a paper in a proceedings volume it
     asks Crossref for the book's title, because the indexes name only the book series.
   - [`media.mjs`](scripts/review/media.mjs) reads a list of feeds (his essays, the channels
     and news pages of his units and company) for new talks and articles about the group. It
     reads each site's `robots.txt` first and leaves alone any feed the site asks robots not to
     read, which today includes YouTube's channel feeds: see below.
   - [`links.mjs`](scripts/review/links.mjs) asks each web address that an entry gives as a
     value of its own whether it still answers. It does not ask an address written inside a
     sentence, an address inside a private network, or the four hosts named in
     [`links.json`](scripts/review/sources/links.json), which turn every robot away: LinkedIn
     under two names, Medium, and one blog.
   - [`stale.mjs`](scripts/review/stale.mjs) reads the entries and the date for six signs of
     age: a current member whose expected year of finishing has passed, or has come and it is
     September or later; a preprint between one and three years old, which may have been
     published since; featured talks whose numbers tie or skip, or whose newest is over a year
     old; a paper or talk dated after today; one name twice in the same list of people; and a
     preprint whose title the site also lists as a published paper. An entry that a person has looked at and found right can be named in
     [`stale.json`](scripts/review/sources/stale.json), and is then not pointed out again.

   One that fails does not stop the others; the proposal says which check did not run.

2. **Draft** ([`draft.mjs`](scripts/review/draft.mjs)). For the new papers and items, an AI
   model is asked the questions that need judgment, in one request
   ([`ask.mjs`](scripts/review/ask.mjs), instructions in
   [`guide.md`](scripts/review/guide.md)): which research areas a paper belongs to, which of the
   venues the site already names it appeared at, whether an item is really about the group, and
   one sentence on what a talk is about. The model is given no tools, so it cannot open a page,
   read a file, or run anything, and text planted in a feed can do no more than spoil an answer.
   Every fact in a draft entry (title, authors, date, links, where it appeared) is copied from
   the source by the script, never taken from the model. A venue the site already names is
   written as the site writes it. Any other is written in its source's own words: the model
   may leave words of that name out, such as the year, and can add or change none, and the
   proposal says under the entry that the name is the source's. When the source names no venue,
   no entry is drafted and the paper is left for a person.
3. **Propose** ([`propose.mjs`](scripts/review/propose.mjs)). The drafts go through the content
   gate and the content rules, the same two checks every publish runs, and what passes is opened
   as a pull request on the content repository. It lists each entry with its source and the
   model's reason, then the links that no longer work, the entries that may be out of date, and
   what could not be checked. Merging it publishes the entries; closing it does nothing. A month
   with nothing to add but something to fix opens an issue; a month with neither opens nothing.

What each script watches is a setting, not code, in
[`scripts/review/sources/`](scripts/review/sources/): the feeds; OpenAlex's id for the professor,
the search arXiv is given, and the three spellings of his name; the hosts the link check does
not ask; and the ages that count as stale.

- `npm run review` runs the first step here, against `content/`, and writes what it finds to
  `.review/findings.json`. It asks no model and changes nothing.
- The model is named in [`ask.mjs`](scripts/review/ask.mjs). Models are retired after a few
  years; when this one is, the proposal says the model could not be asked and why, and that
  line (or the repository variable `REVIEW_MODEL`) is what to change.
- The sign-in to the model (see "No key is stored" above) needs two IDs,
  `ANTHROPIC_FEDERATION_RULE_ID` and `ANTHROPIC_ORGANIZATION_ID`. The workflow passes four, from
  the content repository's variables: those two, and `ANTHROPIC_SERVICE_ACCOUNT_ID` and
  `ANTHROPIC_WORKSPACE_ID`, which are sent along when they are set. Without the first two the
  review still runs and lists what it found, with no entries drafted.
- Anyone with write access to the content repository can start a run by hand: **Actions**,
  **Monthly review**, **Run workflow**.
- A rehearsal tests all of it against the real indexes and the real model on a day when nothing
  new has been published: run the workflow by hand with **Rehearsal** ticked
  ([`rehearse.mjs`](scripts/review/rehearse.mjs)). It hides the four newest papers that have an
  arXiv or DOI link from the review's own copy of the content and reports, as an issue, whether
  the review found them again and how its drafts differ from the entries a person wrote. It
  proposes nothing.

### What it can miss

The review knows only its sources. It is a net, not a replacement for adding things when they
happen. It does not find a paper by a member of the group that does not list Prof. Corso as an
author; a paper the indexes have not caught up with, or one that reaches an index more than nine
months after its date; a paper that prints his name in a spelling other than the three accepted
ones; or a talk on a channel that is not among the feeds. Videos are the largest gap: YouTube
asks robots not to read its channel feeds, so the review does not, and reading them the
permitted way, through the YouTube Data API with a key of the group's, is not built yet. Until it
is, talks on YouTube are added by hand. The review also keeps no record of what was declined: a
paper left out of one month's proposal is found again each month, until it is more than nine
months old.

## Requests in plain words

The everyday way to change the site's content needs no file and no form. Someone with write
access to the content repository opens an issue there from "Ask for a change to the website" and
writes what should change ("add this paper: <its arXiv link>", "Jane graduated in May and is now
at ..."). The content repository's
[Request workflow](https://github.com/kevinyjn1/corso-group-lab-website-content/actions/workflows/request.yml)
answers with a pull request, running [`request.mjs`](scripts/review/request.mjs):

1. **Look up.** The script finds the arXiv ids and DOIs in the request and fetches their public
   records (arXiv, Crossref). No AI.
2. **Draft.** The model is asked twice, with no tools ([`ask.mjs`](scripts/review/ask.mjs),
   instructions in [`request-guide.md`](scripts/review/request-guide.md)): first which existing
   entries the request is about, then for the whole entries after the change, in a fixed form.
   It is told to use only what the request and the records say, to keep every line the request
   does not mention, and to ask rather than guess.
3. **Apply.** Nothing in the answer is trusted. A change is kept only if it is one whole entry
   in one of the five folders with a simple name, and the content still passes the gate and the
   rules with it. The rest is dropped with the reason. What is kept is opened as a pull request
   that lists each change, what was dropped, and the model's questions; with nothing to keep,
   the reasons are posted on the issue.

A request is drafted only when the person asking has write access to the content repository, so
a stranger's issue cannot make the model work. Design, page text and pictures are not content:
they are changed here, in the code.

## The admin page

`/admin/` ([src/pages/admin.astro](src/pages/admin.astro)) is the one place to see what the two
workflows above have drafted. It is not in the menu, no page links to it, and search engines are
asked not to list it. It shows:

- **The monthly review**: when the last one ran and what it came to (a link to its report, or to
  its run on GitHub when it could not finish), when the next one runs, and a line while one is
  running. **Run the review now** opens the review's workflow on GitHub, where a person with
  write access presses Run workflow. Under it the page says what the review looks for and what
  it can miss; how far back it looks is read from
  [`scripts/review/sources/`](scripts/review/sources/) when the site is built.
- **Waiting for approval**: the open pull requests of the content repository, each with three
  buttons. **Preview** opens, under the draft, what it would change: new entries drawn the way
  their page will show them, a changed entry field by field (now, and after approval) with both
  versions drawn (one drawing, and a line saying so, when the change does not show in the entry
  itself), the AI model's reason for each, the review's line about a venue the site has not
  named before, and a link to the entry's file in the draft.
  **Approve** and **Decline** open the draft on GitHub at its "Merge pull request" and "Close
  pull request" buttons; when the person comes back, the page says what became of it.
- **Ask for a change**: a box for a request in plain words. Its link opens GitHub's own request
  form with the words filled in; the request is sent when the person confirms there.
- **Requests in progress** and **Notes to read**: the open requests, and the other open issues
  (a review with nothing to add, a note that a publish failed).

The lists are read in the visitor's browser from GitHub's public record
([src/scripts/admin.ts](src/scripts/admin.ts)), so they are current whenever the page is opened
and nothing about them is built into the site. **Check again** reads everything anew without
closing an open preview, and the page says when it last read GitHub. While a review is running
the page looks at it once a minute, 15 times at most, and reads everything again when it ends.
A preview
([src/scripts/preview.ts](src/scripts/preview.ts)) asks GitHub for the draft's files when it is
opened, and once more for each entry the draft changes.

A draft is not built yet, so a preview draws its entries in the browser, with the markup and
under the styles of the page each kind is shown on: a paper as its row of the Publications page,
a person as their card or row of the People page, and so on for talks and press, code and data,
and research areas. Each kind has three small pieces that are kept together:

- what the entry says on its page, worked out in one file of `src/lib/` that the page's
  component and the drawing both use (`pub-row.ts`, `people.ts`, `areas.ts`);
- a drawer in [src/scripts/draw/kinds/](src/scripts/draw/kinds/), which writes that component's
  markup in the browser;
- a part in [src/components/drawings/](src/components/drawings/), which puts the component on
  the admin page once, inside a `<template>`, so that its styles are there.

One test per kind (`tests/drawing-*.spec.ts`) draws every entry of the sample content and compares
it with what its page shows: the markup, the text, and the place of every element. A page whose
design changes fails that test until its drawing is changed with it. An entry that its page could
not show (a paper without a title, say) is not drawn and is listed field by field instead.

GitHub answers a visitor who is not signed in 60 times an hour, counted for the whole network
they are on. The page asks three times each time it is opened or checked again (what is open,
the newest of everything, and the review's runs), and once a minute while a review is running.
Past the limit it says so, with the time GitHub answers again, and keeps what it already shows;
a page opened past the limit, or without scripts, points to the same lists on GitHub.

The page is not locked, and says so under its title: everything on it is already public on
GitHub, and only an account that was added to the content repository can ask, approve, decline
or start a review. A page with its own sign-in would need a server; this site has none.

The repository it reads is named once, in [src/lib/site.ts](src/lib/site.ts). A build can name
another with `CONTENT_REPOSITORY=owner/name`.

## Structure

```
src/
  content.config.ts   The rules every entry of the content must meet
  lib/                Site config and content helpers
  layouts/Base.astro  Page shell: head, fonts, header, footer
  components/         Header, footer, publication row, figures, clips, charts
  pages/              One file per page
  scripts/            Browser code: clips, the home page's film, folded sections, the publication filter, the admin page
    draw/             Entries drawn in the browser as their pages show them, for the admin page's preview
  styles/global.css   Design tokens and shared styles
sample-content/       A frozen copy of the content, for building and testing the code
scripts/              The content gate, and the tests of the gate and of the rules
  keep-files.mjs      Keeps the files of earlier publishes online, run by every publish
  review/             The monthly review and the requests in plain words
  film/cut.mjs        Cuts the home page's film from the clips in src/assets/clips
tests/
  publish.spec.ts     The checks every publish must pass, whatever the content says
  site.spec.ts        The tests of the design, written against the sample content
  kept-files.spec.ts  A page a browser kept from before a publish is still drawn with its styles
  admin.spec.ts       The admin page, with GitHub's answers given by the tests
  drawing-*.spec.ts   Each kind of entry, drawn in the browser, against its page
```

## The home page, and the thesis

The home page is a brief introduction to the group, about five screens long on a laptop:

1. the group's aim, in the title of Prof. Corso's 2026 talk "Physically-Grounded Agentic
   Upskilling", with what each word means and a photograph of the system at work;
2. who is in the group;
3. its six research areas, each a card with part of a real figure;
4. VIGIL, its project in the field;
5. its four newest papers; and how to join.

It carried much more until November 2026: the whole argument with its results, the history, the
four surgical results, a media section, and a list of releases. The feedback was that the home
page read like the Research page and was overwhelming. So the argument now opens the Research
page, where its depth belongs, and Media and Code & data are reached from the menu. A test holds
the home page to this order and to a short length. When something new seems to belong on the
home page, it most likely belongs on its own page with a link.

The thesis itself, AI that guides a person through a physical task and makes them better at it,
is laid out on the Research page:

- **The words** are in `src/lib/thesis.ts`: the definition, what each word means, the talk's
  three claims, and the arc from the kitchen to the clinic. The talk's slides are not public, so
  the site quotes only its title, its three claims, and its closing idea, and links every result
  to its published paper.
- **The first screen of the home page** is the heading on two lines, the paragraph that defines
  the aim with its two buttons, the film beside them, and a row with what each word of the aim
  means. Everything on it is visible without scrolling on a laptop at 100%: a test holds this
  at laptop sizes from 1280 by 593 up, and holds the heading to 44 pixels or less.
- **Two real results** carry the first two claims: a real example from the AAAI 2023 paper on
  hazy oracles (its Figure 4, cut into three panels), and a clip of the group's own video of
  the CVPR 2026 results on mistake attribution (`src/components/Thesis.astro`). The two claims
  share one grid, so the same part of each (words, title, picture, caption, text, papers) sits
  on the same line and the two pictures are one height. The third claim is the VIGIL band.
- **The arc** from the kitchen to the clinic is three columns: two of dated steps and one with
  the group's own footage of MILLY catching a skipped step. The last step, the rural clinic,
  closes them as one line. On a small laptop there are two columns, with the last step under
  the clip.
- **No holes.** On every page, blocks that sit side by side end together: the owner asked in
  November 2026 for white space that has a purpose. Tests measure each pair of columns at five
  laptop widths. The means, in the order to reach for them:
  - give two neighbors the same parts on one grid, so the parts line up (the two claims of the
    thesis; each part of "How it works" on the VIGIL page, with its two pictures at one size);
  - let the shorter side take up the height that is left: a photograph that grows (the hero), a
    list whose rows share it out (`MediaLead.astro`, the links under the portrait on the People
    page), a box or a set of rules that runs to the foot of its neighbor (the quotation and the
    three reasons on the VIGIL page);
  - show beside a picture only as much of a list as the picture is tall, and run the rest under
    both (`MediaLead.astro`);
  - run a block with no neighbor of its size across the page (the honors on the People page, the
    four services on the VIGIL page, each group of members);
  - put any grid of cards on `.fill-rows` (`src/styles/global.css`): three to a row, and when
    the count leaves one or two over, the last rows hold two wider cards each, so no cell stays
    empty.
- **Private working material** is kept out of this repository by `.gitignore`: slide decks and
  an Obsidian vault of project notes (`vault/`).

## VIGIL

VIGIL has a band on the home page and the Research page, an entry in the navigation, and its own
page at `/vigil/`.

- **The facts** are in `src/lib/vigil.ts`: the award, how it works, who it is for, what it
  guides, the timeline, and the team. The project's line ("Specialist-level care, anywhere it's
  needed."), the "not a replacement, a teammate" section, and the sentence on the first eighteen
  months follow the team's own one-page overview of July 2026; numbers from it are written as
  sentences, never as a row of figures. The page states these facts plainly: it has no footnote
  numbers and no list of sources. It keeps three ordinary links in its text (the award, the
  article a quotation is from, and the post a picture is from), listed as `LINKS` in that file.
  When something changes, change it there, with its date.
- **Videos and press** are ordinary entries in the content's `media/` folder marked `project: vigil`, so
  they appear on the Media page and on the VIGIL page.
- **Related papers** are the publication ids listed under `papers` in `src/lib/vigil.ts`.
- **Footage** of the system is shown in "How it works" and in the band on the home page. In
  "How it works" each of the first three parts has its name and its text across the top and two
  pictures of one size under them; the fourth, running without a network, has nothing to film
  yet and is stated in words. The clips are in `src/assets/clips/`, silent, 9 to 12
  seconds each and about 1 MB or less. Four of the five VIGIL clips are cut from the two videos
  of the November 2025 demonstrations that Prof. Corso published on YouTube; the page shows both
  videos in full under the clips (the two `vigil-demo-...` entries in `media/`). They are
  placed with `src/components/Clip.astro`, which plays a clip only while it is on screen, lets it
  be paused, and keeps it still for visitors who ask for reduced motion. To add one, cut it with
  `ffmpeg -ss <start> -to <end> -i <source> -an -vf scale=1280:-2,fps=24 -c:v libx264 -crf 27
-preset slow -pix_fmt yuv420p -movflags +faststart <name>.mp4`, save one frame of it as the
  poster in `src/assets/clips/posters/`, and describe what it shows in the `alt` text.
- **Photographs of ARPA-H's 2026 site visit** (`src/assets/vigil/site-visit-*.jpg`) are the
  College of Engineering's, by Gabi Iriarte, from its public post about the visit. They are
  shown three across at one size, and the credit is under them.
- **Demo day posters** are in `src/lib/vigil-posters.ts`: what each team showed, in this site's
  words, with a link to the paper where one has been published. Some of that work is not yet
  published, so have each team confirm its entry before the site is made public. The section
  opens as a short list (each part, its team, and the result its poster states); its "Show
  more" button opens the descriptions, the names, and the research shown alongside.
- **Photos** of the system in use are in `src/assets/vigil/`. The two from the group's mock clinic
  are full-resolution photographs from Prof. Corso's talk. The three of the November 2025
  demonstration are cut from a collage he posted, about 1,000 pixels wide: replace them with the
  original files when you have them.
- **Before the site is made public**, confirm with the group that the people who appear in the
  photographs and clips agree to it, and who should be credited for the photographs.

## Design notes

- **A plain university look.** The site is meant to look like a well-kept department site that
  a person built. The page is white, text is nearly black, headings and links are Michigan blue,
  and maize is a small accent: the line under the current menu item and the one main button.
  Blue fields are the VIGIL band and the footer. Lines are 1 pixel. There are no textures,
  gradients, or shadows, and there is one theme. The tokens are at the top of
  `src/styles/global.css`. An earlier design (cream paper, condensed capital headlines, small
  labels over every section, monospace details, arrows on links, sections that faded in) was
  recognized on sight as made by an AI model, and was replaced in December 2026.
- **Headings name what follows.** A page's title is the menu's name for it ("People",
  "Publications"). A section's heading is a plain name ("Research areas", "Current members"), in
  sentence case, with no final period, no highlighted word, and no label above it. A page title
  is 40 pixels on a desktop, a section heading 28, a sub-heading 21.
- **Links and buttons.** A link is underlined and says where it goes; there are no arrows. A
  button is a plain rectangle with 4-pixel corners. What used to be chips are sentences or plain
  lists.
- **Logo** (`src/components/Logo.astro`) - a vector redraw of the gear-and-eye mark on the
  group's GitHub organization, measured from the original so it is sharp at any size. It does
  not move.
- **Link previews.** A link to any page, shared in a chat, in mail or on a social site, shows
  one picture: the group's mark on its Michigan blue, 1200 by 630 pixels
  (`src/lib/link-preview.ts`). It is drawn from the logo's own shapes when the site is built
  (`src/pages/link-preview.png.ts`), so it cannot drift from the logo, and every page names it
  by its whole address (`src/layouts/Base.astro`). The mark is in the middle at the size it has
  on its square tile, so a preview that cuts the picture to a square shows the tile whole.
- **Nothing that poses as data.** The home page has no rows of big statistics, no scrolling strip
  of venues, no numbers that count up, no frame counter on a figure, no coordinates in the
  footer. A fact worth stating is stated once, in a sentence, where it belongs. A video's summary
  says what it is about, not how long it runs.
- **Details.** Four rules, each with a test behind it. Do not say twice what the page already
  shows right there. A pattern has no exceptions: every row of a timeline is a date, every title
  of a list is in one case. A link opens the thing its words name: a post is linked as the post,
  never as a profile. And no running
  totals: a count of things that keep growing ("48 items in all") is left out unless the number
  is the point.
- **The home page** opens with the heading and the aim on the left and one film of
  the group's own footage on the right, six tenths of the column wide and 16 by 9, playing
  without sound and looping (`src/components/HomeFilm.astro`; the page sets its width, in
  `src/pages/index.astro`). The film starts level with the capitals of the heading, and the
  buttons end level with the foot of the film. On a short screen the film is narrower, so that
  the whole opening still fits the first screen, but never shorter than the text beside it. In
  a window too narrow for that, the film stands at the middle of the text's height. On a
  tablet or a phone the opening is read down the page, film first, as wide as the column.
  VIGIL comes first, then other research: MILLY catching a skipped step, and mistake detection.
  Nothing is written over the film and nothing is under it. One button on its lower right
  corner holds it still, the same button as on a clip, and smaller on a phone so that it stays
  off the words in the footage. The description for people who cannot see the film names its
  three parts and the paper. The film is cut from the
  clips in `src/assets/clips/` by `scripts/film/cut.mjs`, which lists every shot: to change the
  film, change that list and run `node scripts/film/cut.mjs` (it needs ffmpeg). It writes the
  film, a smaller copy for narrow screens, and the film's first frame into `src/assets/film/`.
  For visitors who ask for reduced motion or to save data, only the first frame is fetched
  until they press Play (`src/scripts/home-film.ts`). The heading is Prof.
  Corso's own name for the group's work, "human-AI teams, digital and physical", and the
  paragraph says what the group is for on the physical side.
- **The thesis** opens the Research page: to guide a person, an AI has to understand the task,
  understand the human, and fill the gap between them. The page's lead uses the words of
  Prof. Corso's Toyota Professorship lecture.
- **Real, never drawn.** The site shows the group's work with photographs, clips of its own
  footage, and figures cut from its papers. It has no drawn or animated illustrations: the owner
  had the dot-matrix animations removed in November 2026 because they were hard to understand
  and did not look professional. A test checks that no page draws on a canvas.
- **Figures from the papers** are in `src/lib/paper-figures.ts`: the image, the figure's number
  in its paper, a description for people who cannot see it, and a caption that says only what
  the paper says. `src/components/PaperFigure.astro` shows one on a white sheet, names the
  figure and the paper, links to the paper, and opens the figure at full size. To add one, cut it
  from the paper's PDF at print resolution (`pdftoppm -r 400 -f <page> -l <page> -x <x> -y <y>
-W <w> -H <h> -png`), leave its caption out, and save it in `src/assets/papers/` under the
  paper's id.
- **Research areas** (`src/lib/area-visuals.ts`). Each of the six areas has two pictures: a
  lead, which is a figure from a paper or a clip, and a second figure. Five of them have a card
  on the home page that shows part of one figure. On the Research page every area is set on the
  same grid: its name and text in the left column, its two pictures in the right one, both the
  full width of that column, each with its caption under it. No picture stands taller than
  30rem, so a pair stays near the height of the text. Tests hold the grid: equal picture
  widths, captions as wide as their pictures, and columns that end within 200 pixels of each
  other on a laptop.
- **In the operating room** (`src/lib/operating-room.ts`) - two decades of work on surgery and
  the heart, as four papers show it: a beating heart tracked in stereo video (2004), the tools of
  a surgical robot (2017), a surgeon's hands (2023), and a heart ultrasound (2026). Pictures of
  open surgery are left out on purpose.
- **One typeface.** Open Sans, which Michigan Engineering's brand guidance names for the web,
  in three weights and one italic, served from the site itself (the `fonts` block of
  `astro.config.mjs`). Body text is 18 pixels on a 1.6 line. Nothing is set in capitals,
  in a second typeface, or in monospace.
- **What every picture has to pass.** One message a visitor can get at first glance, said in
  plain words in its caption. Labels avoid jargon ("camera", not "RGB-D"). A clip that moves for
  more than a few seconds can be paused.
- **Spaces around links** are tidied by `src/middleware.ts` on every page. The formatter breaks
  long lines inside links, and in HTML those breaks are spaces: a space at the end of a link is
  underlined with it, and a space before a full stop shows as a gap. A test checks for both.
- **Nothing moves by itself except real footage.** There are no reveals on scroll, no page-load
  animation, and no pointer effects. Clips play muted, can be paused, and stay still for
  visitors who ask their system for reduced motion. Every page is fully readable without
  JavaScript.

## Publishing

The site is published by the content repository's
[Publish workflow](https://github.com/kevinyjn1/corso-group-lab-website-content/actions/workflows/publish.yml),
to GitHub Pages:

https://kevinyjn1.github.io/corso-group-lab-website-content/

It runs when the content changes, once a night, and when asked to. A change to the code reaches
the site like this:

1. Push to `main` here. CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs every
   check, at a domain root and under a sub-path, against the sample content and against the live
   content.
2. If all pass, CI moves the `release` branch to that commit. If any fail, `release` stays where
   it was and the site goes on being published with the last good code.
3. The site is rebuilt with the new code on the next publish. `npm run publish` starts one now.

A page names its style sheets, pictures and clips by a fingerprint of their contents, so a
changed file has a new name, and a publish replaces the whole site. A browser may still show a
page it kept from before the publish (GitHub Pages lets it keep one for ten minutes), and that
page asks for its files by their old names. So after the build, every publish runs
[`scripts/keep-files.mjs`](scripts/keep-files.mjs): it fetches from the live site the files the
new build no longer has and puts them in the build, and it writes `kept-files.json`, the record
the next publish reads. A file stays online for 30 days after a publish replaces it.

That deployment is a preview. It is built with `SITE_NOINDEX=true`, which adds a
`<meta name="robots" content="noindex">` tag so search engines do not list it. Delete that setting
from the Publish workflow once the group wants the site to be found.

The address this repository's own GitHub Pages used to serve the site at now holds a page that
sends visitors on ([.github/old-address/](.github/old-address/)).

To host the site somewhere else, `npm run build` writes it to `dist/`. Two environment variables
describe where it will live:

```bash
# At a domain root (the default)
SITE_URL=https://example.edu npm run build

# Under a sub-path, such as a personal web directory
SITE_URL=https://web.eecs.umich.edu BASE_PATH=/~jjcorso/ npm run build
```

Upload the contents of `dist/` to the host. CI runs the end-to-end tests against both layouts;
`npm run test:subpath` does the sub-path run locally.

## Where the content came from

The publication list, alumni, and honors were compiled from the previous website and from
Prof. Corso's public curriculum vitae (April 2025). Papers from 2025 onward, their venues, and the
citation figures were checked against his Google Scholar profile and arXiv in November 2026. Alumni
positions are as stated in that CV, which is the newest public source for them. Current members
were taken from the group's own member list in November 2026. Before launch, the group should
review the research descriptions and anything dated.
