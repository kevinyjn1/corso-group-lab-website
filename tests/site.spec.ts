import { expect, test, type Page } from '@playwright/test';
import { at } from './base-path';
import { colors, pageNames, pages, unfold } from './helpers';

/**
 * The site as designed, tested against the sample content (sample-content/): what each page
 * says and shows, how it is laid out, and the house rules of its wording and its look. These run
 * when the code changes. The checks that every publish of new content must pass are in
 * publish.spec.ts.
 *
 * The look is the plain one of a university site: a white page, one typeface, headings in
 * sentence case that name what follows, underlined links, square pictures with their captions
 * under them, one theme, and nothing that moves but real footage. The rules are written out in
 * vault/Website/Website - design rules.md, under "The plain look".
 */

for (const path of pages) {
  test(`${path} has one title, the page's plain name, that fits, and keeps the house style`, async ({
    page,
  }) => {
    await page.goto(at(path));
    await unfold(page);
    await page.evaluate(() => document.fonts.ready);

    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page).toHaveTitle(/Corso Group/);

    // The title is the page's plain name, the one the menu gives it. The home page is not in the
    // menu: its title is what the group works on.
    const names = await page.evaluate(() => {
      const plain = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const title = document.querySelector('h1')!.cloneNode(true) as HTMLElement;
      // Words written for screen readers alone are not part of what is shown.
      for (const unseen of title.querySelectorAll('.sr-only')) unseen.remove();
      return {
        title: plain(title),
        inMenu: plain(document.querySelector('nav[aria-label="Primary"] a[aria-current="page"]')),
      };
    });
    expect(names.title).toBe(pageNames[path]);
    expect(names.inMenu).toBe(path === '/' ? '' : pageNames[path]);

    // The title fits: no word of it runs past the edge of its own box.
    const spill = await page
      .locator('h1')
      .evaluate((title) => title.scrollWidth - title.clientWidth);
    expect(spill, 'title overflow').toBeLessThanOrEqual(1);

    // House style: plain dashes only.
    expect(await page.locator('body').innerText()).not.toContain('—');
  });
}

/** An address the site has no page for. The page shown there keeps the look of the rest. */
const wrongAddress = '/no-such-page/';

for (const path of [...pages, wrongAddress]) {
  test(`${path} keeps the plain look: one typeface, a white page, plain headings, underlined links, and no ornament`, async ({
    page,
    isMobile,
  }) => {
    await page.goto(at(path));
    await unfold(page);
    await page.evaluate(() => document.fonts.ready);

    const look = await page.evaluate(() => {
      const name = (el: Element, part = '') => {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
        const classes = el.getAttribute('class')?.trim().replace(/\s+/g, '.');
        return `<${el.localName}${classes ? `.${classes}` : ''}>${part} "${text}"`;
      };
      const plain = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      const drawn = (el: Element) => el.checkVisibility({ visibilityProperty: true });
      const hasOwnText = (el: Element) =>
        [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim());
      const everything = [...document.querySelectorAll('body *')].filter(
        (el) => !['script', 'style', 'source', 'template'].includes(el.localName),
      );
      /** An element, and the two pseudo-elements it may draw. */
      const parts = (el: Element) =>
        [
          { part: '', style: getComputedStyle(el) },
          ...['::before', '::after']
            .map((part) => ({ part, style: getComputedStyle(el, part) }))
            .filter(({ style }) => style.content !== 'none' && style.content !== 'normal'),
        ] as const;

      // --- Headings ---------------------------------------------------------------------------
      const headings: string[] = [];
      const labels: string[] = [];
      for (const heading of document.querySelectorAll('h1, h2, h3, h4')) {
        const text = plain(heading);
        const flaws: string[] = [];
        if (!text) flaws.push('is empty');
        if (text.endsWith('.')) flaws.push('ends with a period');
        // A name that is an acronym (VIGIL, LIBSVX) is one word. Two words or more, all in
        // capitals, is a heading set in capitals.
        const words = text.split(' ').filter((word) => /\p{L}/u.test(word));
        if (words.length > 1 && text === text.toUpperCase()) flaws.push('is all capitals');
        for (const el of [heading, ...heading.querySelectorAll('*')]) {
          const style = getComputedStyle(el);
          if (style.textTransform !== 'none') flaws.push(`text-transform ${style.textTransform}`);
          if (parseFloat(style.letterSpacing) > 0) flaws.push(`spacing ${style.letterSpacing}`);
          if (style.fontVariantCaps !== 'normal') flaws.push(`caps ${style.fontVariantCaps}`);
          if (style.fontStyle !== 'normal') flaws.push(`style ${style.fontStyle}`);
          // No word of a heading stands in a box of color.
          if (style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none') {
            flaws.push(`highlighted <${el.localName}>`);
          }
        }
        if (flaws.length) headings.push(`${name(heading)}: ${flaws.join(', ')}`);

        // No small label stands over a title or a section's heading.
        const before = heading.previousElementSibling;
        if (
          /^h[12]$/.test(heading.localName) &&
          before &&
          ['p', 'span', 'small', 'div'].includes(before.localName) &&
          !before.children.length &&
          plain(before).length > 0 &&
          plain(before).length <= 60 &&
          !/[.?!:]$/.test(plain(before)) &&
          parseFloat(getComputedStyle(before).fontSize) <
            parseFloat(getComputedStyle(heading).fontSize)
        ) {
          labels.push(`${name(before)} over ${name(heading)}`);
        }
      }

      // --- Type -------------------------------------------------------------------------------
      const family = getComputedStyle(document.body).fontFamily;
      const otherFaces: string[] = [];
      const shouting: string[] = [];
      const sizes: { size: number; what: string }[] = [];
      for (const el of everything) {
        const control = ['input', 'select', 'textarea', 'button'].includes(el.localName);
        if (!hasOwnText(el) && !control) continue;
        for (const { part, style } of parts(el)) {
          if (style.fontFamily !== family)
            otherFaces.push(`${name(el, part)}: ${style.fontFamily}`);
          // Nothing is set in capitals, or with its letters spaced out, anywhere.
          if (style.textTransform === 'uppercase' || parseFloat(style.letterSpacing) > 0) {
            shouting.push(`${name(el, part)}: ${style.textTransform}, ${style.letterSpacing}`);
          }
        }
        if (drawn(el))
          sizes.push({ size: parseFloat(getComputedStyle(el).fontSize), what: name(el) });
      }
      const loaded = [...document.fonts]
        .filter((face) => face.status === 'loaded')
        .map((face) => face.family.replace(/["']/g, ''));

      // --- Links ------------------------------------------------------------------------------
      // An arrow, a chevron, or a triangle that points: in the text, or added by the style sheet.
      const arrow = /[←-⇿➔-➿⤀-⥿⬀-⬑⮕›»▶▸►]|->|=>/;
      const plainLinks: string[] = [];
      const arrows: string[] = [];
      for (const link of document.querySelectorAll('a, button, summary')) {
        for (const { part, style } of parts(link)) {
          if (arrow.test(part ? style.content : (link.textContent ?? '')))
            arrows.push(name(link, part));
        }
        if (link.querySelector('svg:not(.logo), .arrow') && link.localName === 'a') {
          arrows.push(`${name(link)} carries an icon`);
        }
        // Every link in the text is underlined. The menu at the top and the buttons are the
        // only links that are not, and neither sits in running text.
        if (
          link.localName === 'a' &&
          link.closest('main, footer') &&
          !link.classList.contains('btn') &&
          plain(link) &&
          drawn(link) &&
          !getComputedStyle(link).textDecorationLine.includes('underline')
        ) {
          plainLinks.push(name(link));
        }
      }

      // --- Ornament ---------------------------------------------------------------------------
      const ornament: string[] = [];
      const rounded: string[] = [];
      const framed: string[] = [];
      for (const el of everything) {
        if (!el.closest('.site-header, main, footer')) continue;
        for (const { part, style } of parts(el)) {
          if (style.boxShadow !== 'none')
            ornament.push(`${name(el, part)}: shadow ${style.boxShadow}`);
          if (style.textShadow !== 'none') ornament.push(`${name(el, part)}: text shadow`);
          // A gradient, a texture, or a picture set behind something: none of them.
          if (style.backgroundImage !== 'none') {
            ornament.push(`${name(el, part)}: background ${style.backgroundImage.slice(0, 60)}`);
          }
          if (style.filter !== 'none' || style.backdropFilter !== 'none') {
            ornament.push(`${name(el, part)}: filter`);
          }
          // Buttons and fields have 4px corners. A dot is round. Everything else is square.
          const radius = Math.max(
            ...[
              style.borderTopLeftRadius,
              style.borderTopRightRadius,
              style.borderBottomLeftRadius,
              style.borderBottomRightRadius,
            ].map((corner) => parseFloat(corner)),
          );
          if (radius > 4 && !el.classList.contains('dot'))
            rounded.push(`${name(el, part)}: ${radius}px`);
        }
        // A picture has square corners and, at most, a 1px line around it.
        if (el.matches('img, video, picture, iframe, figure, figure *')) {
          const style = getComputedStyle(el);
          const picture = el.matches('img, video, picture, iframe, figure');
          if (picture && parseFloat(style.borderTopLeftRadius) > 0)
            rounded.push(`${name(el)}: picture`);
          const border = Math.max(
            ...[
              style.borderTopWidth,
              style.borderRightWidth,
              style.borderBottomWidth,
              style.borderLeftWidth,
            ].map((width) => parseFloat(width)),
          );
          if (border > 1 || style.outlineStyle !== 'none') framed.push(`${name(el)}: ${border}px`);
        }
      }

      // --- Motion -----------------------------------------------------------------------------
      let keyframes = 0;
      const count = (rules: CSSRuleList) => {
        for (const rule of rules) {
          if (rule instanceof CSSKeyframesRule) keyframes += 1;
          else if ('cssRules' in rule) count(rule.cssRules as CSSRuleList);
        }
      };
      for (const sheet of document.styleSheets) count(sheet.cssRules);
      const moving = everything
        .filter((el) => {
          const style = getComputedStyle(el);
          return (
            style.animationName !== 'none' ||
            style.opacity !== '1' ||
            style.transitionDuration.split(', ').some((time) => parseFloat(time) > 0)
          );
        })
        .map((el) => name(el));

      const title = document.querySelector('h1')!;
      const body = getComputedStyle(document.body);
      const byLevel = (selector: string) =>
        [...document.querySelectorAll(selector)].filter(drawn).map((el) => ({
          size: parseFloat(getComputedStyle(el).fontSize),
          weight: Number(getComputedStyle(el).fontWeight),
        }));
      return {
        headings,
        labels,
        family,
        otherFaces,
        shouting,
        loaded,
        plainLinks,
        arrows,
        ornament,
        rounded,
        framed,
        keyframes,
        animations: document.getAnimations().length,
        moving,
        // What the old look was built from. None of it is in the page.
        leftovers: [
          '[data-reveal]',
          '[data-spotlight]',
          '[data-logo]',
          '[data-theme]',
          '[data-theme-toggle]',
          '.icon-btn',
          '.brand-mark',
          '#mobile-menu',
          'nav[aria-label="Mobile"]',
          '.site-header .progress',
          '.site-header .actions',
          '.ticks',
          '.kicker',
          '.eyebrow',
          '.section-head .label',
          '.page-head .label',
          '.arrow',
          'main canvas',
          'marquee',
        ].filter((selector) => document.querySelector(selector)),
        page: {
          scheme: getComputedStyle(document.documentElement).colorScheme,
          ground: body.backgroundColor,
          picture: body.backgroundImage,
          main: getComputedStyle(document.querySelector('main')!).backgroundColor,
          text: body.color,
          size: parseFloat(body.fontSize),
        },
        largest: sizes.sort((a, b) => b.size - a.size)[0],
        title: { size: parseFloat(getComputedStyle(title).fontSize), what: name(title) },
        h1: byLevel('main h1'),
        h2: byLevel('main h2'),
        h3: byLevel('main h3'),
        h4: byLevel('main h4'),
        lead: byLevel('.lead'),
      };
    });

    // Headings: sentence case, no final period, no capitals, no spaced letters, no highlighted
    // word, and no small label over them.
    expect(look.headings, 'headings').toEqual([]);
    expect(look.labels, 'labels over headings').toEqual([]);

    // One typeface, Open Sans, for every piece of text and every field and button. It has
    // loaded, so the page is drawn in it, and no other face has.
    expect(look.family).toMatch(/^"?Open Sans/);
    expect(look.family, 'no monospace and no serif in the stack').not.toMatch(
      /mono|courier|consolas|menlo|georgia|times|(?<!sans-)serif|archivo/i,
    );
    expect(look.otherFaces, 'text in another typeface').toEqual([]);
    expect(look.shouting, 'text in capitals or with spaced letters').toEqual([]);
    expect(look.loaded.length, 'Open Sans has loaded').toBeGreaterThan(0);
    for (const face of look.loaded) expect(face).toMatch(/^Open Sans/);
    expect(look.loaded.some((face) => !face.includes('fallback'))).toBe(true);

    // A white page, with text that is nearly black, in one light theme.
    expect(look.page).toEqual({
      scheme: 'light',
      ground: colors.white,
      picture: 'none',
      main: colors.none,
      text: colors.text,
      size: 18,
    });

    // Links are underlined and say where they go: no arrows, no icons.
    expect(look.plainLinks, 'links that are not underlined').toEqual([]);
    expect(look.arrows, 'arrows on links and buttons').toEqual([]);

    // No shadows, no gradients, no textures, no filters. Square pictures in, at most, a 1px line.
    expect(look.ornament, 'shadows, gradients and textures').toEqual([]);
    expect(look.rounded, 'rounded corners').toEqual([]);
    expect(look.framed, 'thick frames').toEqual([]);

    // Nothing moves by itself, fades, or waits to be shown. (Footage is video, not animation.)
    expect(look.keyframes, 'keyframes in the style sheets').toBe(0);
    expect(look.animations, 'running animations').toBe(0);
    expect(look.moving, 'animated, faded, or in transition').toEqual([]);
    expect(look.leftovers, 'parts of the old look').toEqual([]);

    // Calm sizes: the page's title is the largest text on it, and it is no larger than 44px.
    expect(look.title.size, look.title.what).toBeLessThanOrEqual(44);
    expect(look.largest.size, look.largest.what).toBeLessThanOrEqual(look.title.size);
    const sizes = (level: { size: number }[]) => level.map(({ size }) => size);
    const weights = (level: { weight: number }[]) => level.map(({ weight }) => weight);
    // Each level of heading is smaller than the one above it, and none is smaller than 15px.
    // (The page for a wrong address has a title and no sections.)
    if (path !== wrongAddress) expect(look.h2.length, 'section headings').toBeGreaterThan(0);
    const smallestSection = Math.min(look.title.size, ...sizes(look.h2));
    for (const size of sizes(look.h2)) {
      expect(size, 'a section heading is smaller than the title').toBeLessThan(look.title.size);
    }
    for (const size of [...sizes(look.h3), ...sizes(look.h4)]) {
      expect(size, 'a sub-heading is smaller than a section heading').toBeLessThan(smallestSection);
      expect(size).toBeGreaterThanOrEqual(15);
    }
    // The title and the section headings are bold, and no heading is lighter than semibold.
    for (const weight of [...weights(look.h1), ...weights(look.h2)]) expect(weight).toBe(700);
    for (const weight of [...weights(look.h3), ...weights(look.h4)]) {
      expect(weight).toBeGreaterThanOrEqual(600);
    }
    // A page's opening paragraph is 20px. The home page's, on a laptop, is beside the film, and
    // is set at the size of the page's ordinary text.
    const leadSize = path === '/' && !isMobile ? 18 : 20;
    for (const size of sizes(look.lead)) expect(size, 'the lead paragraph').toBe(leadSize);
    if (!isMobile) {
      // On a desktop: 40px for the title, 28px for a section, 21px at most below that.
      expect(look.title.size).toBe(40);
      for (const size of sizes(look.h2)) expect(size, 'a section heading').toBe(28);
      for (const size of [...sizes(look.h3), ...sizes(look.h4)]) {
        expect(size, 'a sub-heading').toBeLessThanOrEqual(21);
      }
    }
  });
}

test.describe('publications', () => {
  test('search narrows the list and can be cleared', async ({ page }) => {
    await page.goto(at('/publications/'));
    const visible = page.locator('[data-pub]:visible');
    const total = await page.locator('[data-pub]').count();
    await expect(visible).toHaveCount(total);

    await page.getByRole('searchbox').fill('captioning');
    await expect(page.locator('[data-filter-status]')).toContainText(`of ${total} publications`);
    expect(await visible.count()).toBeLessThan(total);
    expect(await visible.count()).toBeGreaterThan(0);
    await expect(page).toHaveURL(/q=captioning/);

    await page.getByRole('searchbox').fill('no paper has this title zzz');
    await expect(visible).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(visible).toHaveCount(total);
  });

  test('a research area in the URL pre-filters the list', async ({ page }) => {
    await page.goto(at('/publications/?topic=health'));
    const health = page.locator('[data-filter-topic="health"]');
    await expect(health).toHaveAttribute('aria-pressed', 'true');
    const topics = await page
      .locator('[data-pub]:visible')
      .evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.topics ?? ''));
    expect(topics.length).toBeGreaterThan(0);
    expect(topics.every((value) => value.split(' ').includes('health'))).toBe(true);

    // Pressing the active area again returns to the full list.
    await health.click();
    await expect(page.locator('[data-filter-topic=""]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page).not.toHaveURL(/topic=/);
  });

  test('type filter and year chart work together', async ({ page }) => {
    await page.goto(at('/publications/'));
    await page.getByRole('combobox').selectOption('journal');
    const types = await page
      .locator('[data-pub]:visible')
      .evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.type));
    expect(new Set(types)).toEqual(new Set(['journal']));

    // Jumping to a year from the chart clears filters so the year is present.
    await page.locator('[data-year-link]').first().click();
    await expect(page.getByRole('combobox')).toHaveValue('');
    await expect(page).toHaveURL(/#year-\d{4}$/);
  });
});

test.describe('the operating room on the Research page', () => {
  test('surgery and the heart are shown by four real figures, oldest first, each with its paper', async ({
    page,
  }) => {
    await page.goto(at('/research/'));
    await unfold(page);
    const room = page.locator('#operating-room');
    await expect(room.getByRole('heading', { level: 2 })).toHaveText(
      'Surgery and the heart, since 2004',
    );
    // A plain section of the white page, not a band of color.
    await expect(room).toHaveCSS('background-color', colors.none);
    await expect(room).not.toHaveClass(/band--/);
    const results = page.locator('#operating-room .result');
    await expect(results).toHaveCount(4);
    const years = (await results.locator('.result-year').allInnerTexts()).map(Number);
    expect(years).toEqual([...years].sort((a, b) => a - b));
    expect(years[0]).toBe(2004);

    const shapes = new Set<string>();
    for (const result of await results.all()) {
      await result.scrollIntoViewIfNeeded();
      const image = result.locator('img');
      await expect(image).toHaveAttribute('alt', /\S.{60,}/);
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(200);
      // The whole figure is in view inside its sheet: nothing is cropped to make it fit.
      await expect(image).toHaveCSS('object-fit', 'contain');
      // The figure sits on white inside a 1px line, as it was printed.
      const frame = result.locator('.result-sheet');
      await expect(frame).toHaveCSS('border', `1px solid ${colors.line}`);
      await expect(frame).toHaveCSS('background-color', colors.white);
      const sheet = (await frame.boundingBox())!;
      shapes.add((sheet.width / sheet.height).toFixed(1));
      await expect(result.locator('.result-name')).not.toBeEmpty();
      await expect(result.locator('.result-what')).toHaveText(/\S.{60,}\.$/);
      // It names the figure and the paper it is from, and links to the paper.
      const source = result.locator('.result-source a');
      await expect(source).toHaveText(/^(From )?Figure \d+ of .+ (19|20)\d\d/);
      await expect(source).toHaveAttribute('href', /^https:\/\//);
    }
    // Every sheet is the same shape.
    expect([...shapes]).toHaveLength(1);
  });

  test('the four results end together, and sit four across on a laptop', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'On a phone the results are one column.');
    for (const width of [1000, 1280, 1372, 1440]) {
      await page.setViewportSize({ width, height: 872 });
      await page.goto(at('/research/'));
      await unfold(page);
      await page.evaluate(() => document.fonts.ready);
      const ends = await page.locator('#operating-room .result').evaluateAll((results) => {
        const boxes = results.map((result) => result.getBoundingClientRect());
        const spread = (values: number[]) => Math.round(Math.max(...values) - Math.min(...values));
        const part = (selector: string) =>
          spread(
            results.map((result) => result.querySelector(selector)!.getBoundingClientRect().top),
          );
        return {
          tops: spread(boxes.map((box) => box.top)),
          bottoms: spread(boxes.map((box) => box.bottom)),
          // The same part of each result sits on the same line.
          names: part('.result-name'),
          texts: part('.result-what'),
          sources: part('.result-source'),
        };
      });
      expect(ends, `at ${width}`).toEqual({ tops: 0, bottoms: 0, names: 0, texts: 0, sources: 0 });
    }
  });
});

test('nothing waits to be revealed: every page is drawn in full before any scrolling, with motion reduced or not', async ({
  page,
}) => {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion });
    for (const path of pages) {
      await page.goto(at(path));
      await unfold(page);
      // The foot of the page is as ready as its head, with nothing scrolled yet.
      const waiting = await page.evaluate(() => {
        const name = (el: Element) =>
          `<${el.localName}.${el.getAttribute('class') ?? ''}> ${(el.textContent ?? '').trim().slice(0, 30)}`;
        const marked = [
          ...document.querySelectorAll('[data-reveal], [data-animate], [data-aos], .is-visible'),
        ].map(name);
        const faint = [...document.querySelectorAll('body *')]
          .filter((el) => {
            const style = getComputedStyle(el);
            return (
              (style.opacity !== '' && style.opacity !== '1') ||
              (style.transform !== '' && style.transform !== 'none' && !el.matches('.tip'))
            );
          })
          .map(name);
        // Every section, heading, paragraph, row, and picture in the page takes its place.
        const absent = [
          ...document.querySelectorAll(
            'main section, main h1, main h2, main h3, main h4, main p, main li, main figure, main img',
          ),
        ]
          .filter((el) => !el.closest('[hidden]'))
          .filter((el) => !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
          .map(name);
        return { marked, faint, absent };
      });
      expect(waiting, `${path}, motion: ${reducedMotion}`).toEqual({
        marked: [],
        faint: [],
        absent: [],
      });
    }
  }
});

test.describe('with JavaScript disabled, the menu', () => {
  test.use({ javaScriptEnabled: false });

  test('is a plain list at every width, since no button could open it', async ({ page }) => {
    for (const width of [360, 390, 768, 1056, 1372]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(at('/'));
      const links = page.locator('#site-nav a');
      expect(await links.count(), `at ${width}`).toBe(menu.length);
      for (const link of await links.all()) await expect(link, `at ${width}`).toBeVisible();
      await expect(page.locator('[data-menu-toggle]'), `at ${width}`).toBeHidden();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `at ${width}`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false });

  for (const path of pages) {
    test(`${path} shows every section, with nothing left hidden for a script to reveal`, async ({
      page,
    }) => {
      await page.goto(at(path));
      await expect(page.locator('h1')).toBeVisible();
      await expect(page.locator('[data-reveal]')).toHaveCount(0);

      const shown = await page.evaluate(() => {
        const name = (el: Element) =>
          `<${el.localName}.${el.getAttribute('class') ?? ''}> ${(el.textContent ?? '').trim().slice(0, 30)}`;
        const seen = (el: Element) =>
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        // What a script shows on request stays out of the page: the note for an empty search,
        // and the button that pauses the clips, which has nothing to pause.
        const onRequest = (el: Element) => el.closest('[hidden]') !== null;
        const sections = [...document.querySelectorAll('main > *, main section')];
        const content = [
          ...document.querySelectorAll(
            'main h1, main h2, main h3, main h4, main p, main li, main dt, main dd, main figure, main img, main a, footer a',
          ),
        ].filter((el) => !onRequest(el));
        return {
          sections: sections.length,
          empty: sections
            .filter((el) => !seen(el) || el.getBoundingClientRect().height < 20)
            .map(name),
          hidden: content.filter((el) => !seen(el)).map(name),
          faint: [...document.querySelectorAll('main *')]
            .filter(
              (el) => getComputedStyle(el).opacity !== '1' && getComputedStyle(el).opacity !== '',
            )
            .map(name),
          // A clip that cannot play shows its still instead: a poster, or the picture under it.
          blankClips: [...document.querySelectorAll('main video')]
            .filter((video) => {
              const under = video.parentElement!.querySelector('img');
              return !video.getAttribute('poster') && !(under && seen(under));
            })
            .map(name),
          // Every page of the site can still be reached from this one.
          reachable: [...document.querySelectorAll<HTMLAnchorElement>('a[href]')]
            .filter(seen)
            .map((link) => new URL(link.href).pathname),
        };
      });
      expect(shown.sections).toBeGreaterThan(0);
      expect(shown.empty, 'sections with nothing in them').toEqual([]);
      expect(shown.hidden, 'content that is not shown').toEqual([]);
      expect(shown.faint, 'content that is faded').toEqual([]);
      expect(shown.blankClips, 'clips with no still').toEqual([]);
      for (const other of pages) expect(shown.reachable, `a link to ${other}`).toContain(at(other));
    });
  }
});

test('no page draws its figures: every picture of the work is a photograph, a clip, or a figure from a paper', async ({
  page,
}) => {
  for (const path of ['/', '/research/', '/vigil/']) {
    await page.goto(at(path));
    await unfold(page);
    await expect(
      page.locator('canvas, [data-figure], [data-hero-scene], [data-console]'),
    ).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(/illustration|not footage/i);
    // No figure is numbered by the site itself. A number belongs to the paper a figure is from.
    await expect(page.locator('main')).not.toContainText(/\bFig\. \d/);
  }
});

test('every page title fits on the narrowest phones', async ({ page, isMobile }) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  // 320 is the narrowest phone in use, and 390 the commonest: both are narrower than the Pixel
  // the other tests run on.
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of pages) {
      await page.goto(at(path));
      await unfold(page);
      await page.evaluate(() => document.fonts.ready);
      const spill = await page.evaluate(() => {
        const title = document.querySelector('h1')!;
        return {
          title: title.scrollWidth - title.clientWidth,
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(spill.title, `${path} title at ${width}px`).toBeLessThanOrEqual(1);
      expect(spill.page, `${path} page at ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});

test('buttons are plain rectangles: maize for the one main action of a section, a blue outline for the rest', async ({
  page,
}) => {
  let seen = 0;
  for (const path of pages) {
    await page.goto(at(path));
    await unfold(page);
    const buttons = await page.locator('a.btn, button.btn').evaluateAll((all) =>
      all
        .filter((button) => button.checkVisibility())
        .map((button) => {
          const style = getComputedStyle(button);
          // The ground the button stands on: the nearest thing behind it with a color of its own.
          let field = 'rgb(255, 255, 255)';
          for (let el = button.parentElement; el; el = el.parentElement) {
            const ground = getComputedStyle(el).backgroundColor;
            if (ground !== 'rgba(0, 0, 0, 0)') {
              field = ground;
              break;
            }
          }
          const section = button.closest('section, header, article');
          return {
            text: (button.textContent ?? '').replace(/\s+/g, ' ').trim(),
            primary: button.classList.contains('btn--primary'),
            mainActions: section ? section.querySelectorAll('.btn--primary').length : 0,
            ground: style.backgroundColor,
            ink: style.color,
            field,
            border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
            corners: style.borderRadius,
            underline: style.textDecorationLine,
            shadow: style.boxShadow,
            picture: style.backgroundImage,
            transform: style.textTransform,
            children: button.children.length,
          };
        }),
    );
    seen += buttons.length;
    for (const button of buttons) {
      const where = `${path} "${button.text}"`;
      expect(button.corners, where).toBe('4px');
      expect(button.border, where).toMatch(/^1px solid /);
      expect(button.underline, where).toBe('none');
      expect(button.shadow, where).toBe('none');
      expect(button.picture, where).toBe('none');
      expect(button.transform, where).toBe('none');
      // Words alone, in sentence case: no arrow, no icon.
      expect(button.children, where).toBe(0);
      expect(button.text, where).toMatch(/^[A-Z][a-z]+( [A-Za-z.]+)*$/);
      if (button.primary) {
        expect(button.ground, where).toBe(colors.maize);
        expect(button.ink, where).toBe(colors.blue);
        expect(button.mainActions, `${where}: one main action in its section`).toBe(1);
      } else {
        expect(button.ground, where).toBe(colors.white);
        expect(button.ink, where).toBe(colors.blue);
        expect(button.border, where).toBe(`1px solid ${colors.blue}`);
      }
      // It stands out from the field it sits on, and its words from it.
      const edge = button.border.replace('1px solid ', '');
      expect(button.ground === button.field && edge === button.field, where).toBe(false);
      expect(button.ink, where).not.toBe(button.ground);
    }
  }
  // The home page and the VIGIL page each have one at least.
  expect(seen).toBeGreaterThanOrEqual(5);
});

test('color fields are flat: no band has a texture, a gradient, or a picture behind it, and the blue bands are the VIGIL band and the footer', async ({
  page,
}) => {
  for (const path of pages) {
    await page.goto(at(path));
    await unfold(page);
    const fields = await page.evaluate(() => {
      const name = (el: Element) => `<${el.localName}.${el.getAttribute('class') ?? ''}>`;
      const width = document.documentElement.clientWidth;
      const bands = [
        ...document.querySelectorAll(
          'body, .site-header, main, main > *, main section, .page-head, [class*="band"], footer',
        ),
      ];
      return {
        pictured: bands
          .filter((band) =>
            [null, '::before', '::after'].some(
              (part) => getComputedStyle(band, part).backgroundImage !== 'none',
            ),
          )
          .map(name),
        // Every field of color that runs the width of the page.
        colored: [...document.querySelectorAll('body, body *')]
          .filter((el) => el.getBoundingClientRect().width >= width)
          .map((el) => ({ el: name(el), color: getComputedStyle(el).backgroundColor }))
          .filter(({ color }) => color !== 'rgba(0, 0, 0, 0)' && color !== 'rgb(255, 255, 255)'),
      };
    });
    expect(fields.pictured, path).toEqual([]);
    const blue = fields.colored.filter(({ color }) => color === colors.blue).map(({ el }) => el);
    const withBand = path === '/' || path === '/research/';
    expect(blue, path).toEqual([
      ...(withBand ? ['<section.vigil band--blue>'] : []),
      '<footer.site-footer band--blue>',
    ]);
    // Any other band is the quiet gray. There is no maize band, and no dark one.
    for (const { el, color } of fields.colored) {
      expect([colors.blue, colors.quiet], `${path} ${el}`).toContain(color);
    }
    await expect(page.locator('.band--maize')).toHaveCount(0);
  }
});

test('there is one theme: no toggle on any page, and the page stays white when the system asks for dark', async ({
  page,
}) => {
  /** The ground and the ink of everything on the page, in order. */
  const palette = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('html, body, body *')]
        .map((el) => {
          const style = getComputedStyle(el);
          return `${style.backgroundColor} ${style.color} ${style.borderTopColor}`;
        })
        .join('\n'),
    );
  // A visitor who chose the dark theme on the site as it was still has that choice stored.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('theme', 'dark');
    } catch {
      // A page with no storage has no choice to keep.
    }
  });
  for (const path of pages) {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(at(path));
    await unfold(page);
    const light = await palette();

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(at(path));
    await unfold(page);
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(
      true,
    );
    const html = page.locator('html');
    await expect(html).toHaveCSS('color-scheme', 'light');
    await expect(html).not.toHaveAttribute('data-theme');
    await expect(html).not.toHaveClass(/dark|theme/);
    await expect(page.locator('body')).toHaveCSS('background-color', colors.white);
    await expect(page.locator('body')).toHaveCSS('color', colors.text);
    // Every color on the page is the one it has in the light.
    expect(await palette(), path).toBe(light);

    // Nothing switches the theme, and no style sheet has rules for a dark one.
    await expect(page.locator('[data-theme-toggle], [data-theme], .theme-toggle')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: /(switch|toggle|change).*(theme|mode)|^(dark|light)\b/i }),
    ).toHaveCount(0);
    const darkRules = await page.evaluate(() => {
      let found = 0;
      const count = (rules: CSSRuleList) => {
        for (const rule of rules) {
          if (rule instanceof CSSMediaRule && /prefers-color-scheme/.test(rule.conditionText)) {
            found += 1;
          }
          if ('cssRules' in rule) count(rule.cssRules as CSSRuleList);
        }
      };
      for (const sheet of document.styleSheets) count(sheet.cssRules);
      return found + document.querySelectorAll('[media*="prefers-color-scheme"]').length;
    });
    expect(darkRules, path).toBe(0);
  }
});

const menu = [
  ['Research', '/research/'],
  ['VIGIL', '/vigil/'],
  ['Publications', '/publications/'],
  ['People', '/people/'],
  ['Code & Data', '/resources/'],
  ['Media', '/media/'],
  ['Join', '/join/'],
];

test('navigation reaches every page', async ({ page, isMobile }) => {
  await page.goto(at('/'));
  // One menu, in the header, the same on every page.
  const nav = page.locator('nav[aria-label="Primary"]');
  await expect(page.locator('.site-header nav')).toHaveCount(1);
  const labels = await nav.locator('a').allTextContents();
  expect(labels.map((label) => label.trim())).toEqual(menu.map(([label]) => label));
  for (const [label, path] of menu) {
    const button = page.getByRole('button', { name: 'Menu', exact: true });
    if (isMobile) {
      // On a phone the menu is closed until the Menu button opens it.
      await expect(nav).toBeHidden();
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    } else {
      await expect(button).toBeHidden();
    }
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await nav.getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator('h1')).toBeVisible();
    // The menu marks the page it is on, and no other.
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    expect((await nav.locator('[aria-current="page"]').textContent())?.trim()).toBe(label);
  }
});

test('mobile menu closes with Escape', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The menu button only exists on small screens.');
  await page.goto(at('/'));
  const button = page.getByRole('button', { name: 'Menu', exact: true });
  const nav = page.locator('nav[aria-label="Primary"]');
  await expect(button).toHaveAttribute('aria-controls', 'site-nav');
  await expect(nav).toHaveAttribute('id', 'site-nav');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(nav).toBeVisible();
  // The open menu is a plain list under the bar: it pushes the page down and covers nothing.
  const open = await page.evaluate(() => {
    const menu = document.querySelector('#site-nav')!.getBoundingClientRect();
    const main = document.querySelector('main')!.getBoundingClientRect();
    return {
      links: document.querySelectorAll('#site-nav a').length,
      clear: main.top >= menu.bottom,
    };
  });
  expect(open).toEqual({ links: menu.length, clear: true });
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  // The button closes it too.
  await button.click();
  await expect(nav).toBeVisible();
  await button.click();
  await expect(nav).toBeHidden();
});

test('portraits load, and people without a photo fall back to initials', async ({ page }) => {
  await page.goto(at('/people/'));
  const photo = page.getByRole('img', { name: 'Portrait of Jason J. Corso' });
  await expect(photo).toBeVisible();
  expect(
    await photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
  ).toBeGreaterThan(0);
  await expect(page.locator('.members .initials').first()).toBeVisible();
});

test('current members are grouped, and nobody is listed twice', async ({ page }) => {
  await page.goto(at('/people/'));
  // The page is headed by its principal investigator, then the current members in groups, then
  // the alumni.
  await expect(page.locator('main h2')).toHaveText(['Jason J. Corso', 'Current members', 'Alumni']);
  await expect(page.locator('.pi h2 + p')).toHaveText('Principal investigator');
  const members = page.locator('main section', {
    has: page.getByRole('heading', { level: 2, name: 'Current members' }),
  });
  await expect(members.locator('h3').first()).toHaveText('Ph.D. students');
  // A person's name is a heading under the heading of their group.
  const students = await page.locator('.members .member:not(.member--open) h4').allInnerTexts();
  expect(students.length).toBeGreaterThan(0);

  const groups = page.locator('.groups > div');
  expect(await groups.count()).toBeGreaterThan(0);
  const names = [...students];
  for (const group of await groups.all()) {
    await expect(group.getByRole('heading', { level: 3 })).toBeVisible();
    const listed = await group.locator('li > span:first-child').allInnerTexts();
    expect(listed.length).toBeGreaterThan(0);
    names.push(...listed);
  }
  expect(new Set(names).size).toBe(names.length);

  // The home page names the same students.
  await page.goto(at('/'));
  await expect(page.locator('.roster > div').nth(1).locator('dd')).toHaveText(students);
});

test("a shared link shows the group's mark: every page names one picture for link previews", async ({
  page,
}) => {
  // Every page names the same picture, by its whole address on the site, with its size and a
  // description of it.
  const named = new Set<string>();
  for (const path of pages) {
    await page.goto(at(path));
    const meta = (property: string) =>
      page.locator(`meta[property="${property}"]`).getAttribute('content');
    const image = await meta('og:image');
    expect(image, path).toMatch(/^https:\/\/[^/]+\//);
    expect(new URL(image!).pathname, path).toBe(at('/link-preview.png'));
    // It is on the site the page says it is on.
    expect(new URL(image!).origin, path).toBe(new URL((await meta('og:url'))!).origin);
    named.add(image!);
    expect(await meta('og:image:type'), path).toBe('image/png');
    expect(await meta('og:image:width'), path).toBe('1200');
    expect(await meta('og:image:height'), path).toBe('630');
    expect(await meta('og:image:alt'), path).toMatch(/^The Corso Group's mark: .{20,}\.$/);
  }
  expect(named.size).toBe(1);

  // The picture is there: a PNG of the size the pages say, light enough to fetch for a preview.
  const response = await page.request.get(new URL(at('/link-preview.png'), page.url()).href);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');
  const bytes = await response.body();
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
  expect(bytes.byteLength).toBeLessThan(100_000);

  // It is the mark on its Michigan blue and nothing else: maize and blue are its only colors,
  // the mark is in the middle, and it keeps inside the square a preview may cut the picture to.
  const seen = await page.evaluate(async (src) => {
    const picture = new Image();
    picture.src = src;
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const pen = canvas.getContext('2d')!;
    pen.drawImage(picture, 0, 0);
    const { data, width, height } = pen.getImageData(0, 0, canvas.width, canvas.height);
    const color = (x: number, y: number) => {
      const at = (y * width + x) * 4;
      return `rgb(${data[at]}, ${data[at + 1]}, ${data[at + 2]})`;
    };
    let maize = 0;
    let blue = 0;
    let left = width;
    let right = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const at = (y * width + x) * 4;
        if (data[at] === 255 && data[at + 1] === 203 && data[at + 2] === 5) {
          maize += 1;
          left = Math.min(left, x);
          right = Math.max(right, x);
        } else if (data[at] === 0 && data[at + 1] === 39 && data[at + 2] === 76) {
          blue += 1;
        }
      }
    }
    return {
      corners: [
        color(0, 0),
        color(width - 1, 0),
        color(0, height - 1),
        color(width - 1, height - 1),
      ],
      // A tooth of the gear points straight up, and the ring of the iris is around the middle.
      tooth: color(width / 2, 83),
      iris: color(width / 2, height / 2 - 35),
      middle: color(width / 2, height / 2),
      // How much of the picture is one of the two colors (the rest is the soft edge between).
      flat: (maize + blue) / (width * height),
      maize: maize / (width * height),
      // The mark is centered, and inside the middle square.
      offCenter: Math.abs(left + right - (width - 1)),
      inSquare: left >= (width - height) / 2 && right <= (width + height) / 2,
    };
  }, at('/link-preview.png'));
  expect(seen.corners).toEqual(Array(4).fill(colors.blue));
  expect(seen).toMatchObject({
    tooth: colors.maize,
    iris: colors.maize,
    middle: colors.blue,
    inSquare: true,
  });
  expect(seen.flat).toBeGreaterThan(0.97);
  expect(seen.maize).toBeGreaterThan(0.15);
  expect(seen.maize).toBeLessThan(0.4);
  expect(seen.offCenter).toBeLessThanOrEqual(2);
});

test('the mark is a still picture: it does not follow the pointer or turn with the page', async ({
  page,
  isMobile,
}) => {
  await page.goto(at('/'));
  const logo = page.locator('.site-header svg.logo');
  await expect(logo).toBeVisible();
  await expect(page.locator('[data-logo]')).toHaveCount(0);
  // The mark as drawn: its markup, where each of its parts sits, and what the page's root carries.
  const drawing = () =>
    page.evaluate(() => {
      const mark = document.querySelector('.site-header svg.logo')!;
      const root = document.documentElement;
      return JSON.stringify({
        markup: mark.outerHTML,
        parts: [mark, ...mark.querySelectorAll('*')].map((part) => {
          const box = part.getBoundingClientRect();
          const style = getComputedStyle(part);
          return [box.x, box.y, box.width, box.height, style.transform, style.animationName];
        }),
        root: root.getAttribute('style'),
        turn: getComputedStyle(root).getPropertyValue('--cog-turn'),
        look: getComputedStyle(mark).getPropertyValue('--look-x'),
        moving: document.getAnimations().length,
      });
    });
  const still = await drawing();
  expect(JSON.parse(still)).toMatchObject({ root: null, turn: '', look: '', moving: 0 });
  // It is a drawing and nothing else: no script is tied to it, and nothing in it is animated.
  await expect(logo.locator('animate, animateTransform, animateMotion, set')).toHaveCount(0);

  if (!isMobile) {
    await page.mouse.move(900, 500);
    await page.mouse.move(0, 30, { steps: 5 });
    await logo.hover();
    expect(await drawing()).toBe(still);
  }
  // The header scrolls away with the page: scrolled back to, the mark is as it was.
  await page.mouse.wheel(0, 1300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect(await drawing()).toBe(still);
});

test('every research area is set on one grid: its text in one column, its two real pictures in the other', async ({
  page,
  isMobile,
}) => {
  await page.goto(at('/research/'));
  await unfold(page);
  const areas = page.locator('section.area');
  await expect(areas).toHaveCount(6);
  const leads = new Set<string>();
  for (const area of await areas.all()) {
    const id = (await area.getAttribute('id'))!;
    const lead = area.locator('.area-lead');
    await lead.scrollIntoViewIfNeeded();
    // The lead is one thing: a figure from a paper, or a clip of the group's footage.
    const figure = lead.locator('[data-paper-figure]');
    const clip = lead.locator('[data-clip]');
    expect((await figure.count()) + (await clip.count()), id).toBe(1);
    if (await clip.count()) {
      leads.add(`clip:${await clip.locator('source').getAttribute('src')}`);
      await expect(clip.locator('figcaption .clip-source')).toHaveText(/(19|20)\d\d$/);
      await expect(clip.locator('figcaption a.clip-source')).toHaveAttribute('href', /^https:\/\//);
    } else {
      leads.add(`figure:${await figure.getAttribute('data-paper-figure')}`);
    }
    // The second figure is from a different paper than the lead.
    const second = area.locator('.area-second [data-paper-figure]');
    await expect(second).toHaveCount(1);
    expect(leads.has(`figure:${await second.getAttribute('data-paper-figure')}`), id).toBe(false);

    // Both pictures are framed at the same width, one under the other, and each caption runs
    // the full width of its picture: none is squeezed into a narrow block beside it.
    const frames = await area
      .locator('.area-figures .sheet, .area-figures .clip-frame')
      .evaluateAll((els) =>
        els.map((el) => {
          const box = el.getBoundingClientRect();
          return { left: Math.round(box.left), width: Math.round(box.width), top: box.top };
        }),
      );
    expect(frames, id).toHaveLength(2);
    expect(Math.abs(frames[0].width - frames[1].width), id).toBeLessThanOrEqual(1);
    expect(Math.abs(frames[0].left - frames[1].left), id).toBeLessThanOrEqual(1);
    expect(frames[0].top, id).toBeLessThan(frames[1].top);
    const captions = await area
      .locator('.area-figures figcaption')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
    for (const width of captions)
      expect(Math.abs(width - frames[0].width), id).toBeLessThanOrEqual(1);
    // No picture stands taller than the cap, so a pair stays near the height of the text.
    const tallest = await area
      .locator('.area-figures .sheet img, .area-figures video')
      .evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().height)));
    expect(tallest, id).toBeLessThanOrEqual(481);

    const text = (await area.locator('.area-body').boundingBox())!;
    const head = (await area.locator('.area-head').boundingBox())!;
    if (isMobile) {
      // One column: the name, the pictures, then the text.
      expect(head.y, id).toBeLessThan(frames[0].top + (await page.evaluate(() => window.scrollY)));
      expect(Math.abs(text.x - frames[0].left), id).toBeLessThanOrEqual(1);
    } else {
      // Two columns: name and text on the left, pictures on the right, starting level.
      expect(text.x + text.width, id).toBeLessThanOrEqual(frames[0].left);
      expect(Math.abs(head.x - text.x), id).toBeLessThanOrEqual(1);
      expect(text.width, id).toBeGreaterThanOrEqual(380);
    }
  }
  expect(leads.size).toBe(6);
});

test('on a laptop, the text and the pictures of a research area end near each other', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'On a phone the area is one column.');
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(at('/research/'));
    await unfold(page);
    await page.evaluate(() => document.fonts.ready);
    // A picture's size comes from its proportions, so nothing has to load to measure the page.
    const gaps = await page.locator('section.area').evaluateAll((areas) =>
      areas.map((area) => {
        const textEnd = area.querySelector('.area-body')!.lastElementChild!.getBoundingClientRect();
        const figureEnd = Math.max(
          ...[...area.querySelectorAll('.area-figures figcaption')].map(
            (caption) => caption.getBoundingClientRect().bottom,
          ),
        );
        return { id: area.id, gap: Math.round(textEnd.bottom - figureEnd) };
      }),
    );
    for (const { id, gap } of gaps) {
      expect(Math.abs(gap), `${id} at ${width}: ${gap}px`).toBeLessThanOrEqual(200);
    }
  }
});

test('each research card on the home page shows part of a real figure, and says which', async ({
  page,
}) => {
  await page.goto(at('/'));
  // All six areas, three across: no row is left with an empty place.
  const cards = page.locator('.areas .area');
  await expect(cards).toHaveCount(6);
  const sources = new Set<string>();
  const shapes = new Set<string>();
  for (const card of await cards.all()) {
    await card.scrollIntoViewIfNeeded();
    const image = card.locator('.area-figure img');
    await expect(image).toHaveAttribute('alt', /\S.{60,}/);
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(300);
    await expect(image).toHaveCSS('object-fit', 'contain');
    const frame = (await card.locator('.area-figure').boundingBox())!;
    shapes.add((frame.width / frame.height).toFixed(1));
    // The source is plain text, the figure, who, where, and when: the card's links are its
    // title and its papers.
    const source = card.locator('.area-source');
    await expect(source).toHaveText(/^From Figure \d+ of .+, .+ (19|20)\d\d$/);
    await expect(source.locator('a')).toHaveCount(0);
    sources.add(await source.innerText());
  }
  expect(sources.size).toBe(6);
  expect([...shapes]).toHaveLength(1);
});

/** A clip of the group's footage: silent, looping, described, and held still on request. */
async function expectClip(clip: import('@playwright/test').Locator, tag = 'Footage') {
  const video = clip.locator('video');
  await expect(video).toHaveAttribute('aria-label', /\S.{40,}/);
  await expect(video).toHaveAttribute('poster', /\S+/);
  await expect(video).toHaveJSProperty('muted', true);
  await expect(video).toHaveJSProperty('loop', true);
  await expect(video).toHaveAttribute('playsinline', '');
  await expect(video).toHaveAttribute('preload', 'none');
  await expect(video.locator('source')).toHaveAttribute('src', /\.mp4$/);
  await expect(clip.locator('.clip-tag')).toContainText(tag);
  await expect(clip.locator('figcaption')).not.toBeEmpty();
}

test('clips of the system play while on screen and can be held still', async ({ page }) => {
  await page.goto(at('/research/'));
  await unfold(page);
  const clip = page.locator('section.vigil [data-clip]');
  await expectClip(clip);
  const video = clip.locator('video');
  const toggle = clip.locator('[data-clip-toggle]');
  // Nothing is fetched or played before the clip is on screen.
  await expect(clip).toHaveAttribute('data-playing', 'false');
  await expect(toggle).toHaveAccessibleName('Play the clip');

  // The clip itself is on the site.
  const src = await video.locator('source').evaluate((el: HTMLSourceElement) => el.src);
  const response = await page.request.get(src);
  expect(response.status()).toBe(200);
  const bytes = await response.body();
  // An MP4 file, whatever the server calls it, and small enough to load on a phone.
  expect(bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
  expect(bytes.byteLength).toBeLessThan(1_600_000);

  const canPlay = await video.evaluate(
    (el: HTMLVideoElement) => el.canPlayType('video/mp4; codecs="avc1.640028"') !== '',
  );
  test.skip(!canPlay, 'This browser build cannot decode H.264, so there is nothing to play.');

  await clip.scrollIntoViewIfNeeded();
  await expect(clip).toHaveAttribute('data-playing', 'true');
  await expect(toggle).toHaveAccessibleName('Pause the clip');
  await expect(video).toHaveJSProperty('paused', false);
  await toggle.click();
  await expect(clip).toHaveAttribute('data-playing', 'false');
  // The button says what pressing it will do. Its name is all that changes: it is not a switch
  // that is "pressed".
  await expect(toggle).toHaveAccessibleName('Play the clip');
  await expect(toggle).not.toHaveAttribute('aria-pressed');
  await expect(video).toHaveJSProperty('paused', true);
  // Held means held: the picture does not move on, and scrolling away and back does not start
  // it again.
  const heldAt = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
  await page.locator('footer').scrollIntoViewIfNeeded();
  await clip.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await expect(clip).toHaveAttribute('data-playing', 'false');
  expect(await video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(heldAt);
  await toggle.click();
  await expect(clip).toHaveAttribute('data-playing', 'true');
  await expect(toggle).toHaveAccessibleName('Pause the clip');
});

test('clips stay still for visitors who ask for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(at('/vigil/'));
  const clip = page.locator('#how [data-clip]').first();
  await clip.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await expect(clip).toHaveAttribute('data-playing', 'false');
  await expect(clip.locator('[data-clip-toggle]')).toHaveAccessibleName('Play the clip');
});

test('VIGIL is introduced on the home page and leads to its own page', async ({ page }) => {
  // On the Research page the band shows the team's own footage of the system, not a drawing of it.
  await page.goto(at('/research/'));
  await unfold(page);
  const onResearch = page.locator('section.vigil');
  await expect(onResearch.locator('canvas')).toHaveCount(0);
  await expectClip(onResearch.locator('[data-clip]'));
  await expect(onResearch.locator('[data-clip] figcaption a')).toHaveAttribute(
    'href',
    /\/vigil\/#how$/,
  );

  await page.goto(at('/'));
  const band = page.locator('section.vigil');
  // The band is headed by the project's name alone, with its full name under it.
  await expect(band.getByRole('heading')).toHaveCount(1);
  await expect(band.getByRole('heading', { level: 2 })).toHaveText('VIGIL');
  await expect(band).toHaveAccessibleName('VIGIL');
  await expect(band).toContainText(
    'Vectors of Intelligent Guidance in Long-Reach Rural Healthcare',
  );
  // That clip already plays in the film at the top of the home page, so here the band shows a
  // photograph of the system at work: described, loaded, and captioned under the picture.
  await expect(band.locator('canvas, [data-clip], video')).toHaveCount(0);
  const photo = band.locator('figure.vigil-photo');
  await photo.scrollIntoViewIfNeeded();
  await expect(photo.locator('img')).toHaveAttribute('alt', /\S.{80,}/);
  await expect
    .poll(() => photo.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(300);
  await expect(photo.locator('figcaption')).toHaveText(/^\s*A guided heart exam\./);
  await expect(photo.locator('figcaption')).toContainText('VIGIL');
  await expect(photo.locator('figcaption a')).toHaveAttribute('href', /\/vigil\/#how$/);
  const under = await photo.evaluate((figure) => {
    const picture = figure.querySelector('img')!.getBoundingClientRect();
    const caption = figure.querySelector('figcaption')!.getBoundingClientRect();
    return {
      below: caption.top >= picture.bottom,
      left: Math.round(caption.left - picture.left),
      width: Math.round(caption.width - picture.width),
    };
  });
  expect(under).toEqual({ below: true, left: 0, width: 0 });
  // The film's still is not shown a second time further down the page.
  const film = await page
    .locator('[data-home-film] img')
    .evaluateAll((stills) => stills.map((still) => (still as HTMLImageElement).alt));
  expect(film).toHaveLength(1);
  expect(film).not.toContain(await photo.locator('img').getAttribute('alt'));

  // Two links, each named for where it goes.
  await expect(band.locator('.vigil-links a')).toHaveText([
    'The VIGIL project page',
    'Watch the walkthrough',
  ]);
  await band.getByRole('link', { name: 'The VIGIL project page' }).click();
  await expect(page).toHaveURL(/\/vigil\/$/);
  await expect(page.locator('h1')).toContainText('VIGIL');
  await expect(page.locator('h1')).toContainText('Long-Reach Rural Healthcare');

  // The project is named for what it is and who funds it. The site does not rank its own work.
  for (const path of ['/', '/research/', '/vigil/']) {
    await page.goto(at(path));
    await unfold(page);
    await expect(page.locator('body')).not.toContainText(/flagship/i);
    expect(await page.locator('meta[name="description"]').getAttribute('content')).not.toMatch(
      /flagship/i,
    );
  }
});

test('the VIGIL page states its facts plainly: no footnote numbers, and every link goes somewhere exact', async ({
  page,
}) => {
  await page.goto(at('/vigil/'));
  // The page has no numbered references and no list of sources.
  await expect(page.locator('.cite, sup, #sources, [href^="#source-"]')).toHaveCount(0);

  // No outside link is a stand-in for the thing it names: a post is linked as the post itself.
  const outside = await page
    .locator('main a[href^="http"]')
    .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
  expect(outside.length).toBeGreaterThan(10);
  for (const url of outside) {
    expect(url, url).not.toMatch(/recent-activity|\/feed\/?$|[?&](utm_|rcm=|trk=)/);
    if (url.includes('linkedin.com')) expect(url, url).toMatch(/linkedin\.com\/posts\/[\w-]+\/$/);
  }

  // The few links kept in the text: the award, the quoted article, and the post with the picture.
  await expect(page.locator('.plate-note a')).toHaveAttribute('href', /arpa-h\.gov\/.+awards/);
  await expect(page.locator('.quote figcaption a')).toHaveAttribute(
    'href',
    /news\.engin\.umich\.edu/,
  );
  await expect(page.locator('.team-wall figcaption a')).toHaveAttribute(
    'href',
    /linkedin\.com\/posts\/jason-corso_the-team-the-team/,
  );

  // Every row of the timeline is a date, and what is still ahead is said after it.
  const whens = await page.locator('.timeline .when').allInnerTexts();
  expect(whens.length).toBeGreaterThanOrEqual(5);
  for (const when of whens) expect(when).toMatch(/^[A-Z][a-z]+ 20\d\d$/);
  await expect(page.locator('.ahead')).toContainText('Still ahead');
});

test('the VIGIL page says who it is for, and gives its numbers in sentences', async ({ page }) => {
  await page.goto(at('/vigil/'));
  // The team's own line leads the summary, under the name as ARPA-H lists it.
  await expect(page.locator('.page-head .lead strong')).toHaveText(
    "Specialist-level care, anywhere it's needed.",
  );
  await expect(page.locator('.page-head h1')).toContainText('Long-Reach Rural Healthcare');
  await expect(page.locator('.page-head .vigil-name')).toHaveText(
    'Vectors of Intelligent Guidance in Long-Reach Rural Healthcare',
  );
  // The first button names the section it goes to.
  await expect(page.locator('.page-head .cta a')).toHaveText([
    'How it works',
    'Watch the walkthrough',
  ]);
  await expect(page.locator('.page-head .btn--primary')).toHaveAttribute('href', '#how');

  // Every section is headed by a plain name for what is in it, in this order.
  await expect(page.locator('main h2')).toHaveText([
    'In the room',
    'ARPA-H site visit, 2026',
    'How it works',
    'Why it matters',
    'Who it is for',
    'The interface',
    'What it guides',
    'Progress',
    'Watch and read',
    'Demo day, summer 2026',
    'Team',
    "The group's papers on the same problems",
  ]);
  // The four parts of the system are numbered in the order they work.
  await expect(page.locator('#how .part h3')).toHaveText([
    '1. Sense',
    '2. Understand',
    '3. Guide',
    '4. Run anywhere',
  ]);

  // Not a replacement: the person it works beside, described once, and who gains from it.
  const who = page.locator('#who');
  await expect(who.locator('h2')).toHaveText('Who it is for');
  await expect(who.locator('.who-text')).toContainText('It does not replace them.');
  await expect(who.locator('.who-text')).toContainText('VIGIL is a human-AI team');
  await expect(who.locator('.benefits .service-name')).toHaveText([
    'Rural veterans and patients',
    'Healthcare workers',
    'The health system',
  ]);
  for (const gain of await who.locator('.benefit-gain').allInnerTexts()) {
    expect(gain, gain).toMatch(/^[A-Z].+\.$/);
  }
  const text = await page.locator('main').innerText();
  expect(text.match(/works beside is a generalist/g)).toHaveLength(1);

  // The first eighteen months are a sentence under the heading, not a row of big figures.
  const progress = page.locator('section.progress');
  await expect(progress.locator('.section-head p').last()).toContainText(
    'more than a million ultrasound frames',
  );
  await expect(progress.locator('dl, .figures')).toHaveCount(0);
});

test('the VIGIL page names the care delivery platform: a row of the award, and the paragraph on the program', async ({
  page,
}) => {
  await page.goto(at('/vigil/'));
  // The facts beside the summary, in this order: what the program builds comes after the program.
  await expect(page.locator('.plate dt')).toHaveText([
    'Funder',
    'Program',
    'Platform',
    'Award',
    'Principal investigator',
    'Led from',
  ]);
  const value = (name: string) =>
    page
      .locator('.plate > div')
      .filter({ has: page.getByText(name, { exact: true }) })
      .locator('dd');
  // The platform by the name ARPA-H gives it, with the team's short name, and VIGIL's part: the
  // guidance, not the vehicle.
  await expect(value('Platform')).toHaveText(
    "Care delivery platform (CDP), the vehicle VIGIL's guidance is built for",
  );
  // "Technical Area 5" is never broken before its number.
  expect(await value('Program').evaluate((dd) => dd.textContent)).toContain('Technical Area 5,');
  // The platform's row is the group's own line, so the note names what ARPA-H lists: the award.
  await expect(page.locator('.plate-note')).toHaveText('The award, as listed by ARPA-H');

  // Why it matters: the program builds the platform, and VIGIL builds the guidance that runs in it.
  const program = page.locator('.why-side > p');
  await expect(program).toContainText(
    'a care delivery platform (CDP), a vehicle that carries hospital-level care to where people live',
  );
  await expect(program.locator('strong')).toHaveText(
    'VIGIL is one of two teams building the fifth: intelligent task guidance,',
  );
  await expect(program).toContainText('the software that runs in the platform');
  // The platform is named with its short name in those two places, and nowhere else.
  const text = await page.locator('main').innerText();
  expect(text.match(/care delivery platform \(CDP\)/gi)).toHaveLength(2);
  // The vehicle is the program's. Nowhere does the page say the group builds it.
  expect(text).not.toMatch(
    /(VIGIL|the group|the team|we) (builds?|is building|are building|built) (the|a) (vehicle|platform|mobile clinic|care delivery platform)/i,
  );
});

test('on a laptop, the VIGIL page leaves no word alone on a line beside the award, and "Why it matters" ends as one block', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'On a phone every block is one column.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [1000, 1100, 1280, 1372, 1440]) {
    await page.setViewportSize({ width, height: 872 });
    await page.goto(at('/vigil/'));
    await page.evaluate(() => document.fonts.ready);
    const seen = await page.evaluate(() => {
      // The words of a block, line by line as they are drawn.
      const lines = (el: Element) => {
        const found: { top: number; words: string[] }[] = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const word of (node as Text).data.matchAll(/[^ \t\n\r]+/g)) {
            const range = document.createRange();
            range.setStart(node, word.index);
            range.setEnd(node, word.index + word[0].length);
            const top = range.getBoundingClientRect().top;
            let line = found.find((l) => Math.abs(l.top - top) < 6);
            if (!line) found.push((line = { top, words: [] }));
            line.words.push(word[0]);
          }
        }
        return found.map((l) => l.words.join(' '));
      };
      const blocks = [
        ...document.querySelectorAll('.plate dd, .page-head .lead, .why .prose > p, .why-side > p'),
      ].map(lines);
      return {
        alone: blocks
          .filter((block) => block.length > 1 && !block.at(-1)!.includes(' '))
          .map((block) => block.join(' / ')),
        area: blocks.flat().filter((line) => /Technical Area$/.test(line)),
        ends: Math.abs(
          document.querySelector('.why .prose')!.lastElementChild!.getBoundingClientRect().bottom -
            document.querySelector('.why .quote')!.getBoundingClientRect().bottom,
        ),
        wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    // No value of the award, and no paragraph beside one, ends on a line of one word.
    expect(seen.alone, `a word alone on a line at ${width}`).toEqual([]);
    expect(seen.area, `"Technical Area" parted from its number at ${width}`).toEqual([]);
    // Whichever column of "Why it matters" is shorter, its block takes the height that is left.
    expect(seen.ends, `"Why it matters" at ${width}: ${seen.ends}px`).toBeLessThanOrEqual(1);
    expect(seen.wide, `the page scrolls sideways at ${width}`).toBeLessThanOrEqual(0);
  }
});

test('the VIGIL page has the talk, the coverage, and the papers', async ({ page }) => {
  const requested: string[] = [];
  await page.route(/youtube/, (route) => {
    requested.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>player</title>' });
  });
  await page.goto(at('/vigil/'));
  const watch = page.locator('#watch');
  await watch.scrollIntoViewIfNeeded();
  // Three items beside the talk, and the older ones under both.
  await expect(watch.locator('.record-list > li')).toHaveCount(3);
  expect(await watch.locator('.rows > li').count()).toBeGreaterThanOrEqual(6);
  expect(requested).toEqual([]);
  await watch.getByRole('button', { name: /^Play video: VIGIL/ }).click();
  await expect(watch.locator('iframe')).toHaveAttribute('src', /\/embed\/G77AdX2qapg\?/);

  await expect(page.locator('.papers .rows > li')).toHaveCount(3);
  await expect(page.locator('.team .subteam')).toHaveCount(3);
});

test('the VIGIL page links the published demonstrations in full and shows the team', async ({
  page,
  request,
}) => {
  const requested: string[] = [];
  await page.route(/youtube/, (route) => {
    requested.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>player</title>' });
  });
  await page.goto(at('/vigil/'));

  // The two videos the clips are cut from, each with its own thumbnail and a link to the source.
  const demos = page.locator('#how .demos .video');
  await expect(demos).toHaveCount(2);
  for (const [i, id] of ['7-FjCJlS3gU', 'qL46iG-To-I'].entries()) {
    const demo = demos.nth(i);
    await demo.scrollIntoViewIfNeeded();
    await expect(demo.locator('[data-video]')).toHaveAttribute('data-video', id);
    await expect(demo.locator('.h3 a')).toHaveAttribute('href', new RegExp(`watch\\?v=${id}$`));
    await expect(demo.locator('.summary')).toHaveText(/\S.{60,}/);
    const thumb = demo.locator('img');
    await expect
      .poll(() => thumb.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  }
  // The note under the clips says where they come from.
  const note = page.locator('#how .note--all').first();
  await expect(note).toContainText('cut from the two videos');
  // They are shown once: the list of coverage further down does not repeat them.
  await expect(
    page.locator('#watch a[href*="7-FjCJlS3gU"], #watch a[href*="qL46iG-To-I"]'),
  ).toHaveCount(0);
  expect(requested).toEqual([]);
  await demos
    .nth(1)
    .getByRole('button', { name: /^Play video/ })
    .click();
  await expect(demos.nth(1).locator('iframe')).toHaveAttribute('src', /\/embed\/qL46iG-To-I\?/);

  // The picture of the team: described, loaded, sharp enough to read, and it opens at full size.
  const wall = page.locator('.team-wall');
  await wall.scrollIntoViewIfNeeded();
  const picture = wall.locator('img');
  await expect(picture).toHaveAttribute('alt', /\S.{80,}/);
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  // The file the browser chose has enough pixels for the size it is drawn at.
  const drawn = await picture.evaluate(async (img: HTMLImageElement) => {
    const file = new Image();
    file.src = img.currentSrc;
    await file.decode();
    const box = img.getBoundingClientRect();
    return {
      needed: box.width * window.devicePixelRatio,
      pixels: file.naturalWidth,
      ratio: file.naturalWidth / file.naturalHeight,
      box: box.width / box.height,
    };
  });
  expect(drawn.pixels).toBeGreaterThanOrEqual(Math.min(drawn.needed, 2000) * 0.95);
  expect(Math.abs(drawn.ratio - drawn.box)).toBeLessThan(0.02);
  await expect(wall.locator('figcaption')).toContainText('ten institutions');
  const full = await wall.locator('> a').getAttribute('href');
  const response = await request.get(new URL(full!, page.url()).href);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toMatch(/^image\//);
});

test('the VIGIL page shows the system at work: photos, footage, and the demo day', async ({
  page,
}) => {
  await page.goto(at('/vigil/'));

  // A photograph from the group's mock clinic and three of the demonstration, each described.
  const photos = page.locator('#in-the-room .photo img');
  await expect(photos).toHaveCount(4);
  for (const photo of await photos.all()) {
    await photo.scrollIntoViewIfNeeded();
    await expect(photo).toHaveAttribute('alt', /\S{4,}/);
    await expect
      .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  }

  // The parts of the system that can be filmed are shown in the team's own footage or
  // photographs, two pictures each. The last, running with no network, is stated in words.
  const parts = page.locator('#how .part');
  await expect(parts).toHaveCount(4);
  for (const [i, part] of (await parts.all()).entries()) {
    await expect(part.locator('.h3')).not.toBeEmpty();
    await expect(part.locator('.step-body')).not.toBeEmpty();
    await expect(part.locator('[data-clip], .photo')).toHaveCount(i < 3 ? 2 : 0);
  }
  const clips = page.locator('#how [data-clip]');
  await expect(clips).toHaveCount(5);
  for (const clip of await clips.all()) await expectClip(clip);
  const still = page.locator('#how .part .photo img');
  await still.scrollIntoViewIfNeeded();
  await expect
    .poll(() => still.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // The two exams are shown start to finish by the team's own videos, and nothing is drawn.
  await expect(page.locator('#how .demos .video')).toHaveCount(2);
  await expect(page.locator('#how canvas')).toHaveCount(0);
  await expect(page.locator('#how')).not.toContainText(/illustration/i);

  // What each team showed, and the research shown alongside: who, what, and the people.
  const posters = page.locator('#demo-day .posters:not(.related) > .poster');
  expect(await posters.count()).toBeGreaterThanOrEqual(8);
  const related = page.locator('#demo-day .related > .poster');
  expect(await related.count()).toBeGreaterThanOrEqual(5);
  for (const poster of [...(await posters.all()), ...(await related.all())]) {
    await expect(poster.locator('.poster-team')).not.toBeEmpty();
    await expect(poster.locator('.poster-what')).not.toBeEmpty();
    await expect(poster.locator('.poster-people')).not.toBeEmpty();
  }
  for (const link of await related.locator('h4 a').all()) {
    await expect(link).toHaveAttribute('href', /^https:\/\/arxiv\.org\/abs\//);
  }
});

test('the VIGIL page shows the annual site visit in six photographs of one shape', async ({
  page,
  isMobile,
}) => {
  await page.goto(at('/vigil/'));
  const visit = page.locator('#site-visit');
  await expect(visit.locator('.section-head')).toContainText('site visit');
  const photos = visit.locator('.visit-photos .photo');
  await expect(photos).toHaveCount(6);
  const shapes = new Set<string>();
  for (const photo of await photos.all()) {
    await photo.scrollIntoViewIfNeeded();
    const image = photo.locator('img');
    await expect(image).toHaveAttribute('alt', /\S.{60,}/);
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(300);
    const box = (await image.boundingBox())!;
    shapes.add(`${Math.round(box.width)}x${Math.round(box.height)}`);
    // Each caption opens with what the photograph is of, then says what it shows.
    await expect(photo.locator('figcaption strong')).toHaveText(/\.\s*$/);
    await expect(photo.locator('figcaption')).toHaveText(/\S.{50,}[."]\s*$/);
  }
  // Every photograph is the same size, so the grid has no ragged rows.
  expect([...shapes]).toHaveLength(1);
  await expect(visit.locator('.photo-credit')).toHaveText(
    'Photos: Gabi Iriarte, Michigan Engineering.',
  );

  // In the block of photographs above it, the two columns end on one line.
  if (!isMobile) {
    const ends = await page.locator('#in-the-room .photos > .photo').evaluateAll((figures) =>
      figures.map((figure) => ({
        left: Math.round(figure.getBoundingClientRect().left),
        bottom: Math.round(figure.getBoundingClientRect().bottom),
      })),
    );
    const columns = new Map<number, number>();
    for (const { left, bottom } of ends)
      columns.set(left, Math.max(columns.get(left) ?? 0, bottom));
    const bottoms = [...columns.values()];
    expect(bottoms).toHaveLength(2);
    expect(Math.abs(bottoms[0] - bottoms[1])).toBeLessThanOrEqual(2);
  }
});

test('the home page is a brief introduction: its footage, what the group is for, who is in it, and what it works on', async ({
  page,
}) => {
  await page.goto(at('/'));
  // The page opens, directly under the menu, with what the group is for, as an ordinary heading
  // and paragraph, beside a film of its work, and then what the words of its aim mean: the
  // title, the text, the film, the words. (On a laptop the title and the text are the left
  // side and the film the right. On a phone the film comes first.)
  const opening = await page.evaluate(() => {
    const first = document.querySelector('main > section')!;
    return {
      section: first.className,
      parts: [...first.querySelector('.container > .opening')!.children]
        .map((part) => part.localName)
        .filter((part) => part !== 'script' && part !== 'style'),
      paragraph: first.querySelector('h1 + div p:first-child')?.className,
    };
  });
  expect(opening).toEqual({
    section: 'hero',
    parts: ['h1', 'div', 'figure', 'dl'],
    paragraph: 'lead',
  });

  // The headline is what the group works on, in Prof. Corso's own words for it ("human AI
  // teams, both digital and physical"), with no period after it and no word of it picked out.
  const headline = page.locator('h1');
  await expect(headline).toHaveText('Human-AI teams, digital and physical');
  expect(await headline.evaluate((h1) => h1.children.length)).toBe(0);
  // The paragraph names the group, then its aim on the physical side, physically grounded
  // agentic upskilling, and defines it. Each word of that aim is explained under it.
  const lead = page.locator('.hero .lead');
  await expect(lead).toHaveText(
    /^\s*The Corso Group at the University of Michigan puts a person and an AI on one team/,
  );
  await expect(lead).toContainText('in the digital world and in the physical one');
  await expect(lead).toContainText(
    'physically grounded agentic upskilling: AI that guides a person through a physical task',
  );
  await expect(page.locator('.hero .words div')).toHaveCount(3);
  await expect(page.locator('.hero .words dt')).toHaveText([
    'Physically grounded',
    'Agentic',
    'Upskilling',
  ]);
  for (const meaning of await page.locator('.hero .words dd').allInnerTexts()) {
    expect(meaning, meaning).toMatch(/^[A-Z].+\.$/);
  }

  // Then, in this order and nothing more, each under its plain name: the people, the six
  // research areas, the project in the field, the newest papers, and how to join.
  const sections = await page
    .locator('main > section')
    .evaluateAll((all) =>
      all.map((section) => (section.querySelector('h1, h2')?.textContent ?? '').trim()),
    );
  expect(sections).toEqual([
    'Human-AI teams, digital and physical',
    'People',
    'Research areas',
    'VIGIL',
    'Recent publications',
    'Join the group',
  ]);
  // A section's link to the rest says where it goes, and sits on the line of its heading.
  const more = page.locator('main .section-head > a.more');
  await expect(more).toHaveText(['All people', 'All research', 'All publications']);
  for (const [i, path] of ['/people/', '/research/', '/publications/'].entries()) {
    await expect(more.nth(i)).toHaveAttribute('href', at(path));
  }
  await expect(page.locator('.people-text')).toContainText('The group is led by');
  await expect(page.locator('.people-text .alumni')).toHaveText(
    /^Alumni have worked at .+, and .+\.$/,
  );
  await expect(page.locator('.areas > li')).toHaveCount(6);
  await expect(page.locator('main .rows > li')).toHaveCount(4);

  // The argument and its results are not here. They open the Research page, which the first
  // button leads to.
  await expect(page.locator('#thesis, #operating-room, .claim, .arc')).toHaveCount(0);
  await expect(page.locator('.hero .cta a')).toHaveText(['The thesis', 'See it at work']);
  await expect(page.locator('.hero .btn--primary')).toHaveAttribute('href', /\/research\/#thesis$/);
  await expect(page.locator('.hero .cta a').nth(1)).toHaveAttribute('href', /\/vigil\/$/);
  // The VIGIL band is headed by the project's name alone: no label over it, and no number.
  await expect(page.locator('section.vigil .kicker, section.vigil .label')).toHaveCount(0);

  // The page is short: about five screens on a laptop, where it used to be more than ten.
  if ((page.viewportSize()?.width ?? 0) >= 1000) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(height).toBeLessThan(6500);
  }
});

test.describe("the film in the home page's opening", () => {
  /** What the film is doing. */
  const film = (page: import('@playwright/test').Page) =>
    page.locator('[data-home-film] video').evaluate((el) => {
      const video = el as HTMLVideoElement;
      return {
        large: video.dataset.src ?? '',
        small: video.dataset.srcSmall ?? '',
        loaded: video.getAttribute('src') ?? '',
        paused: video.paused,
        time: video.currentTime,
        frames: video.videoWidth > 0,
      };
    });
  const canPlayH264 = (page: import('@playwright/test').Page) =>
    page.evaluate(
      () => document.createElement('video').canPlayType('video/mp4; codecs="avc1.640028"') !== '',
    );
  /** Every request for a video file that the page makes. */
  const watchClips = (page: import('@playwright/test').Page) => {
    const fetched: string[] = [];
    page.on('request', (request) => {
      if (/\.mp4(\?|$)/.test(request.url())) fetched.push(request.url());
    });
    return fetched;
  };

  test('one real film in the opening, over its own first frame', async ({ page, isMobile }) => {
    // A screen tall enough for the film at its full width: see the first-screen test below.
    if (!isMobile) await page.setViewportSize({ width: 1372, height: 900 });
    await page.goto(at('/'));
    await page.evaluate(() => document.fonts.ready);
    const figure = page.locator('figure[data-home-film]');
    await expect(figure).toHaveCount(1);
    // One film, and no other moving picture in the page's opening.
    await expect(page.locator('.hero video')).toHaveCount(1);
    await expect(page.locator('.hero canvas, .hero iframe')).toHaveCount(0);

    const frame = figure.locator('[data-home-film-frame]');
    const shape = await frame.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const container = el.closest('.container')!;
      const inner = container.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(container).paddingLeft);
      return {
        // 16 by 9, the shape of the clips it is cut from.
        shape: (box.width / box.height).toFixed(2),
        // On a phone it runs the full width of the page's one column. On a laptop it is the
        // right side of the opening, six tenths of the column wide, and ends at its edge.
        left: Math.abs(Math.round(box.left - (inner.left + pad))),
        right: Math.abs(Math.round(inner.right - pad - box.right)),
        share: box.width / (inner.width - 2 * pad),
        // It is the first thing under the menu: on a laptop, beside the title.
        underMenu: Math.round(
          box.top - document.querySelector('.site-header')!.getBoundingClientRect().bottom,
        ),
        besideTitle: document.querySelector('h1')!.getBoundingClientRect().right <= box.left,
      };
    });
    expect(shape).toMatchObject({ shape: '1.78', right: 0 });
    expect(shape.underMenu).toBeGreaterThanOrEqual(0);
    expect(shape.underMenu).toBeLessThanOrEqual(32);
    if (isMobile) {
      expect(shape.left).toBe(0);
      expect(shape.besideTitle).toBe(false);
    } else {
      expect(shape.share).toBeCloseTo(0.6, 2);
      expect(shape.besideTitle).toBe(true);
    }

    // The frame holds a still, described for people who cannot see it, with the film over it,
    // and the one button that holds the film still. The still is the film's first frame and
    // its shape, so none of it is cut off. The film is silent, loops, and is not announced a
    // second time.
    expect(await frame.evaluate((el) => [...el.children].map((child) => child.localName))).toEqual([
      'img',
      'video',
      'button',
    ]);
    const still = frame.locator('img');
    await expect(still).toHaveAttribute('alt', /\S.{300,}/);
    await expect(still).toHaveCSS('object-fit', 'cover');
    await expect
      .poll(() => still.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    // (A browser rounds the size of a picture chosen for a dense screen, hence "close to".)
    expect(
      await still.evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight),
    ).toBeCloseTo(16 / 9, 1);
    const video = frame.locator('video');
    await expect(video).toHaveJSProperty('muted', true);
    await expect(video).toHaveJSProperty('loop', true);
    await expect(video).toHaveJSProperty('controls', false);
    await expect(video).toHaveAttribute('playsinline', '');
    await expect(video).toHaveAttribute('preload', 'none');
    await expect(video).toHaveAttribute('aria-hidden', 'true');
    await expect(video).toHaveAttribute('tabindex', '-1');

    // Both copies of the film are on the site: MP4 files that can start playing before they
    // have arrived in full, and light enough for a first screen.
    const copies: [string, number][] = [
      ['data-src', 5_000_000],
      ['data-src-small', 2_200_000],
    ];
    const files = new Set<string>();
    for (const [name, limit] of copies) {
      await expect(video).toHaveAttribute(name, /\.mp4$/);
      const file = (await video.getAttribute(name))!;
      files.add(file);
      const response = await page.request.get(new URL(file, page.url()).href);
      expect(response.status(), file).toBe(200);
      const bytes = await response.body();
      expect(bytes.subarray(4, 8).toString('latin1'), file).toBe('ftyp');
      expect(bytes.indexOf('moov'), `${file}: the index comes before the pictures`).toBeLessThan(
        bytes.indexOf('mdat'),
      );
      expect(bytes.byteLength, file).toBeLessThan(limit);
    }
    expect(files.size).toBe(2);

    // Some of the footage has a white ground. The film stands on the white page inside a 1px
    // line.
    const line = await frame.evaluate((el) => {
      const style = getComputedStyle(el, '::after');
      return `${style.borderTopWidth} ${style.borderTopStyle}`;
    });
    expect(line).toBe('1px solid');
  });

  test('nothing is written over the film and nothing is under it: one small button on its corner, and a description that names its parts', async ({
    page,
    isMobile,
  }) => {
    await page.goto(at('/'));
    await page.evaluate(() => document.fonts.ready);
    const figure = page.locator('figure[data-home-film]');
    const button = figure.locator('[data-home-film-toggle]');
    await expect(button).toBeVisible();
    const over = await figure.evaluate((el) => {
      const frame = el.querySelector('[data-home-film-frame]')!;
      const control = frame.querySelector('[data-home-film-toggle]')!;
      const area = frame.getBoundingClientRect();
      const name = (node: Element) =>
        `<${node.localName}.${node.getAttribute('class') ?? ''}> ${(node.textContent ?? '').trim().slice(0, 30)}`;
      // Anything on the page with words of its own, or a control, that lies over the film,
      // other than its one button.
      const written = [...document.querySelectorAll('body *')]
        .filter(
          (node) =>
            node.matches('button, a, input, select, svg') ||
            [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent!.trim()),
        )
        .filter((node) => !control.contains(node))
        .filter((node) => {
          const box = node.getBoundingClientRect();
          return (
            box.width > 0 &&
            box.height > 0 &&
            box.left < area.right &&
            box.right > area.left &&
            box.top < area.bottom &&
            box.bottom > area.top
          );
        })
        .map(name);
      // What a visitor's pointer meets on the film: at its middle and near three of its
      // corners, the film or its still, and nothing laid over it. In the fourth corner, the
      // lower right one, it meets the button.
      const covered: string[] = [];
      for (const [x, y] of [
        [0.5, 0.5],
        [0.04, 0.08],
        [0.96, 0.08],
        [0.04, 0.92],
      ]) {
        const top = document.elementFromPoint(
          area.left + area.width * x,
          area.top + area.height * y,
        );
        if (!top || top.parentElement !== frame || !top.matches('img, video')) {
          covered.push(top ? name(top) : 'off screen');
        }
      }
      const corner = document.elementFromPoint(area.right - 12, area.bottom - 12);
      const box = control.getBoundingClientRect();
      return {
        words: (frame as HTMLElement).innerText.trim(),
        text: (frame.textContent ?? '').trim(),
        written,
        covered,
        corner: corner !== null && control.contains(corner),
        // The button: its size, how far in from the film's corner it is, and how much of the
        // picture it takes.
        button: {
          width: Math.round(box.width),
          height: Math.round(box.height),
          right: Math.round(area.right - box.right),
          bottom: Math.round(area.bottom - box.bottom),
        },
        share: (box.width * box.height) / (area.width * area.height),
        // Nothing drawn by the style sheet either: no words, no veil of color, no gradient.
        drawn: ['::before', '::after']
          .map((part) => getComputedStyle(frame, part))
          .filter(
            (style) =>
              (style.content !== 'none' && style.content !== '""') ||
              style.backgroundImage !== 'none' ||
              style.backgroundColor !== 'rgba(0, 0, 0, 0)',
          ).length,
        // Under the film: nothing. The figure ends where the picture does, and holds no
        // caption, no line of text and no link.
        under: Math.round(el.getBoundingClientRect().bottom - area.bottom),
        captions: el.querySelectorAll('figcaption, p, a').length,
      };
    });
    expect(over).toMatchObject({
      words: '',
      text: '',
      written: [],
      covered: [],
      corner: true,
      drawn: 0,
      under: 0,
      captions: 0,
    });

    // The button is the one a clip has: a small blue square inside a white line, 8px in from
    // the film's corner. On a phone, where the film is small, so is the button, so that it
    // stays off the words in the footage.
    expect(over.button).toEqual(
      isMobile
        ? { width: 28, height: 28, right: 6, bottom: 6 }
        : { width: 36, height: 36, right: 8, bottom: 8 },
    );
    expect(over.share).toBeLessThan(0.02);
    await expect(button).toHaveCSS('border-radius', '4px');
    await expect(button).toHaveCSS('border', `1px solid ${colors.white}`);
    await expect(button).toHaveCSS('background-color', colors.blue);
    // It says what pressing it does, in its name and in its icon, and not in words.
    await expect(button).toHaveAccessibleName('Pause the film');
    await expect(button.locator('.icon-pause')).toBeVisible();
    await expect(button.locator('.icon-play')).toBeHidden();
    await expect(button).toHaveText('');

    // With no caption, the description for people who cannot see the film names its three
    // parts in the order they play, VIGIL first, and the paper its results are from.
    const alt = (await figure.locator('img').getAttribute('alt'))!;
    const parts = [
      'VIGIL guiding ultrasound exams',
      'MILLY catching a skipped step',
      'detecting mistakes in first-person video',
    ].map((part) => alt.indexOf(part));
    expect(Math.min(...parts), alt).toBeGreaterThanOrEqual(0);
    expect([...parts].sort((a, b) => a - b)).toEqual(parts);
    expect(alt).toMatch(/\([A-Z][^()]+, [A-Za-z]+ (19|20)\d\d\)/);
  });

  test('the film plays, and one Pause button holds it still', async ({ page, isMobile }) => {
    await page.goto(at('/'));
    test.skip(!(await canPlayH264(page)), 'This browser build cannot decode H.264.');
    const figure = page.locator('figure[data-home-film]');
    const button = figure.getByRole('button');
    await expect(button).toHaveCount(1);

    // It plays, with frames to show over its still. A wide screen fetches the full-size film,
    // a narrow one the smaller copy.
    await expect
      .poll(async () => {
        const now = await film(page);
        return !now.paused && now.frames;
      })
      .toBe(true);
    const playing = await film(page);
    expect(playing.loaded).toBe(isMobile ? playing.small : playing.large);
    await expect(figure.locator('video[data-ready]')).toHaveCount(1);
    await expect(figure.locator('video')).toBeVisible();
    await expect.poll(async () => (await film(page)).time !== playing.time).toBe(true);

    // The button on the film's corner says what pressing it does.
    await expect(button).toBeVisible();
    await expect(button).toHaveAccessibleName('Pause the film');
    await expect(button.locator('.icon-pause')).toBeVisible();
    const place = JSON.stringify(await button.boundingBox());

    await button.click();
    await expect.poll(async () => (await film(page)).paused).toBe(true);
    // Only its name and its icon change: it is not a switch that is "pressed", and it does
    // not move.
    await expect(button).toHaveAccessibleName('Play the film');
    await expect(button.locator('.icon-play')).toBeVisible();
    await expect(button.locator('.icon-pause')).toBeHidden();
    await expect(button).not.toHaveAttribute('aria-pressed');
    expect(JSON.stringify(await button.boundingBox())).toBe(place);
    // Held means held: the picture does not move on, and scrolling away and back does not
    // start it.
    const held = (await film(page)).time;
    await page.locator('footer').scrollIntoViewIfNeeded();
    await figure.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const after = await film(page);
    expect(after.paused ? after.time : 'playing').toBe(held);
    await expect(button).toHaveAccessibleName('Play the film');

    // Pressed again, it plays.
    await button.click();
    await expect(button).toHaveAccessibleName('Pause the film');
    await expect(button.locator('.icon-pause')).toBeVisible();
    await expect.poll(async () => (await film(page)).paused).toBe(false);
    // Off screen it stops, so the page never decodes video that nobody is looking at, and it
    // starts again when it is back in view.
    await page.locator('footer').scrollIntoViewIfNeeded();
    await expect.poll(async () => (await film(page)).paused).toBe(true);
    await figure.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await film(page)).paused).toBe(false);
  });

  test('on a phone the film is as wide as the page and plays its smaller copy', async ({
    page,
    isMobile,
  }) => {
    // On the desktop project this is the same page drawn at a phone's width.
    if (!isMobile) await page.setViewportSize({ width: 390, height: 844 });
    const fetched = watchClips(page);
    await page.goto(at('/'));
    const figure = page.locator('figure[data-home-film]');
    const still = figure.locator('img');
    await expect(still).toBeVisible();
    await expect
      .poll(() => still.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    const fit = await figure.evaluate((el) => {
      const frame = el.querySelector('[data-home-film-frame]')!.getBoundingClientRect();
      const container = el.closest('.container')!;
      const inner = container.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(container).paddingLeft);
      return {
        shape: (frame.width / frame.height).toFixed(2),
        short: Math.abs(Math.round(inner.width - 2 * pad - frame.width)),
        // The film and its button stay inside the page.
        spill: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    expect(fit).toEqual({ shape: '1.78', short: 0, spill: 0 });
    // There is a film to pause here too, and nothing under it.
    await expect(figure.getByRole('button')).toBeVisible();
    await expect(figure.locator('figcaption')).toHaveCount(0);

    test.skip(!(await canPlayH264(page)), 'This browser build cannot decode H.264.');
    const state = await film(page);
    await expect.poll(async () => (await film(page)).loaded).toBe(state.small);
    // Scrolled through from top to bottom and back, the page never asks for the full-size film.
    await page.locator('footer').scrollIntoViewIfNeeded();
    await figure.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    expect((await film(page)).loaded).toBe(state.small);
    expect(fetched).not.toContain(new URL(state.large, page.url()).href);
  });

  test('the film stays still for visitors who ask for reduced motion, until they ask it to play', async ({
    page,
  }) => {
    const fetched = watchClips(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(at('/'));
    const figure = page.locator('figure[data-home-film]');
    // The still is shown, and it is all that is fetched.
    const still = figure.locator('img');
    await expect(still).toBeVisible();
    await expect
      .poll(() => still.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await page.waitForTimeout(600);
    expect(await film(page)).toMatchObject({ paused: true, loaded: '', time: 0 });
    expect(fetched).toEqual([]);
    // Scrolling away and back starts nothing.
    await page.locator('footer').scrollIntoViewIfNeeded();
    await figure.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect((await film(page)).paused).toBe(true);
    expect(fetched).toEqual([]);

    // Playing is the visitor's choice: the button offers it, and gives it back.
    const button = figure.locator('[data-home-film-toggle]');
    await expect(button).toBeVisible();
    await expect(button).toHaveAccessibleName('Play the film');
    await expect(button.locator('.icon-play')).toBeVisible();
    await expect(button.locator('.icon-pause')).toBeHidden();
    test.skip(!(await canPlayH264(page)), 'This browser build cannot decode H.264.');
    await button.click();
    await expect(button).toHaveAccessibleName('Pause the film');
    await expect.poll(async () => (await film(page)).paused).toBe(false);
    await button.click();
    await expect(button).toHaveAccessibleName('Play the film');
    await expect.poll(async () => (await film(page)).paused).toBe(true);
  });

  test('on a laptop the first screen shows the whole opening: the title and the aim with its buttons, the film beside them, and what the aim means', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'This test sets its own screen sizes.');
    for (const [width, height] of [
      [1372, 900],
      [1440, 780],
      [1280, 720],
      [1536, 730],
      [1366, 650],
      [1366, 625],
      [1366, 610],
      [1536, 600],
      [1280, 593],
      [1440, 900],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(at('/'));
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const screen = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const title = document.querySelector('h1')!;
        const container = document.querySelector('.hero .container')!;
        const pad = parseFloat(getComputedStyle(container).paddingLeft);
        const column = {
          left: container.getBoundingClientRect().left + pad,
          right: container.getBoundingClientRect().right - pad,
        };
        const frame = box('[data-home-film-frame]');
        const words = [...document.querySelectorAll('.hero .words > div')].map((el) =>
          el.getBoundingClientRect(),
        );
        return {
          menu: { top: box('.site-header').top, bottom: box('.site-header').bottom },
          title: {
            top: box('h1').top,
            bottom: box('h1').bottom,
            left: Math.round(box('h1').left - column.left),
            right: box('h1').right,
            // Where the tops of the title's capitals are: a line leaves this much over them.
            capitals: box('h1').top + 0.24 * parseFloat(getComputedStyle(title).fontSize),
            size: parseFloat(getComputedStyle(title).fontSize),
            lines: Math.round(title.clientHeight / parseFloat(getComputedStyle(title).lineHeight)),
            spill: title.scrollWidth - title.clientWidth,
          },
          lead: {
            top: box('.hero .lead').top,
            left: Math.round(box('.hero .lead').left - column.left),
            right: box('.hero .lead').right,
          },
          buttons: [...document.querySelectorAll('.hero .cta a')].map(
            (el) => el.getBoundingClientRect().bottom,
          ),
          film: { top: box('[data-home-film]').top, bottom: box('[data-home-film]').bottom },
          frame: {
            top: frame.top,
            bottom: frame.bottom,
            left: frame.left,
            width: frame.width,
            shape: (frame.width / frame.height).toFixed(2),
            // How much of the column's width the film takes, and how far it stops short of
            // the column's right edge.
            share: frame.width / (column.right - column.left),
            right: Math.round(column.right - frame.right),
          },
          toggle: box('[data-home-film-toggle]').bottom,
          words: {
            top: box('.hero .words').top,
            bottom: box('.hero .words').bottom,
            left: Math.round(box('.hero .words').left - column.left),
            right: Math.round(column.right - box('.hero .words').right),
            tops: words.map((r) => Math.round(r.top)),
            lefts: words.map((r) => Math.round(r.left)),
          },
        };
      });
      const where = `at ${width}x${height}`;
      // On the left, under the menu, the title on two calm lines: 40px, not a poster. It keeps
      // to its side: no part of it is over the film.
      expect(screen.menu.top, where).toBe(0);
      expect(screen.title.top, where).toBeGreaterThanOrEqual(screen.menu.bottom);
      expect(screen.title.left, where).toBe(0);
      expect(screen.title.right, where).toBeLessThan(screen.frame.left);
      expect(screen.title.size, where).toBeLessThanOrEqual(44);
      expect(screen.title.lines, where).toBe(2);
      expect(screen.title.spill, where).toBeLessThanOrEqual(1);
      // Under the title the aim, on the same side.
      expect(screen.lead.top, where).toBeGreaterThanOrEqual(screen.title.bottom);
      expect(screen.lead.left, where).toBe(0);
      expect(screen.lead.right, where).toBeLessThan(screen.frame.left);
      // On the right the film, with nothing under it. Its top is level with the tops of the
      // title's capitals, and the buttons end where it does.
      expect(Math.abs(screen.title.capitals - screen.frame.top), where).toBeLessThanOrEqual(1);
      expect(
        Math.abs(Math.max(...screen.buttons) - screen.film.bottom),
        `the two sides' ends ${where}`,
      ).toBeLessThanOrEqual(2);
      // The film keeps its shape and ends at the column's right edge. On a screen 650px tall
      // or more it is six tenths of the column wide. On a shorter one it is narrower, so that
      // everything under it still fits, but never shorter than the text beside it.
      expect(screen.frame.shape, where).toBe('1.78');
      expect(screen.frame.right, where).toBe(0);
      expect(screen.frame.width, where).toBeGreaterThanOrEqual(608);
      if (height >= 650) {
        expect(screen.frame.share, where).toBeCloseTo(0.6, 2);
      } else {
        expect(screen.frame.share, where).toBeLessThan(0.6);
      }
      expect(Math.abs(screen.film.bottom - screen.frame.bottom), where).toBeLessThanOrEqual(1);
      // Under both, in one row as wide as the column, is what each word of the aim means.
      expect(screen.words.top, where).toBeGreaterThanOrEqual(screen.film.bottom);
      expect(screen.words.top, where).toBeGreaterThanOrEqual(Math.max(...screen.buttons));
      expect(screen.words.left, where).toBe(0);
      expect(screen.words.right, where).toBe(0);
      expect(new Set(screen.words.tops).size, `the words' row ${where}`).toBe(1);
      expect(new Set(screen.words.lefts).size, `the words' columns ${where}`).toBe(3);
      // All of it is on the first screen: nothing is cut off at the foot.
      expect(screen.frame.bottom, `the film ${where}`).toBeLessThanOrEqual(height);
      expect(screen.toggle, `the Pause button ${where}`).toBeLessThanOrEqual(height);
      expect(Math.max(...screen.buttons), `the buttons ${where}`).toBeLessThanOrEqual(height);
      expect(screen.words.bottom, `the words ${where}`).toBeLessThanOrEqual(height);
    }

    // Nothing on any page is set at poster size: on a wide screen, no text is larger than 44px.
    await page.setViewportSize({ width: 1920, height: 1080 });
    for (const path of pages) {
      await page.goto(at(path));
      await unfold(page);
      const largest = await page.evaluate(() => {
        const sizes = [...document.querySelectorAll('body *')]
          .filter((el) =>
            [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim()),
          )
          .map((el) => ({
            size: parseFloat(getComputedStyle(el).fontSize),
            text: el.textContent!.trim().slice(0, 30),
          }));
        return sizes.sort((a, b) => b.size - a.size)[0];
      });
      expect(largest.size, `${path}: "${largest.text}"`).toBeLessThanOrEqual(44);
    }
  });
});

test('the Research page opens with the thesis, then its proof in the field, then the operating room, then the areas', async ({
  page,
}) => {
  await page.goto(at('/research/'));
  await unfold(page);
  const order = await page.evaluate(() => {
    const top = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect().top + window.scrollY;
    return {
      menu: top('nav.toc'),
      thesis: top('#thesis'),
      vigil: top('section.vigil'),
      scene: top('#operating-room'),
      areas: top('section.area'),
    };
  });
  expect(order.menu).toBeLessThan(order.thesis);
  expect(order.thesis).toBeLessThan(order.vigil);
  expect(order.vigil).toBeLessThan(order.scene);
  expect(order.scene).toBeLessThan(order.areas);
  // The page's sections, by their plain names, in order: the thesis, the project that proves it,
  // surgery and the heart, the six areas, and who has funded the work.
  const sections = await page.locator('main h2').allInnerTexts();
  expect(sections.slice(0, 3)).toEqual([
    'The thesis',
    'VIGIL',
    'Surgery and the heart, since 2004',
  ]);
  expect(sections).toHaveLength(10);
  expect(sections.at(-1)).toBe('Support');
  // The talk's three claims are one sentence under the thesis, written once. Nothing is numbered,
  // and the band that is the third claim is headed by the project's name alone.
  await expect(page.locator('#thesis .section-head p').nth(1)).toHaveText(
    'Three things follow from it: physically grounded upskilling mandates human-AI teams, it must monitor for mistakes, and it is being proven in healthcare delivery.',
  );
  await expect(page.getByText('it is being proven in healthcare delivery')).toHaveCount(1);
  await expect(page.getByText(/And it is being proven/)).toHaveCount(0);
  await expect(page.locator('section.vigil .kicker')).toHaveCount(0);
  await expect(page.locator('section.vigil')).not.toContainText(/\b0[1-9]\b/);
  await expect(page.locator('main')).not.toContainText(/\b0\d\s*\/\s*0\d\b/);
  for (const heading of await page.locator('main h2, main h3').allInnerTexts()) {
    expect(heading, heading).not.toMatch(/^0\d\b/);
  }
  // The menu of the page lists the thesis and the six areas, and every entry leads somewhere.
  const entries = page.locator('nav.toc a');
  await expect(entries).toHaveCount(7);
  await expect(entries.first()).toHaveText('The thesis');
  for (const target of await entries.evaluateAll((links) =>
    links.map((a) => a.getAttribute('href')!),
  )) {
    await expect(page.locator(target)).toHaveCount(1);
  }
  // The VIGIL band is a flat field of Michigan blue. The operating room follows it directly, on
  // the white page, with no texture or glow between them.
  const join = await page.evaluate(() => {
    const band = document.querySelector('section.vigil')!;
    const stage = document.querySelector('.stage')!;
    return {
      gap: Math.round(stage.getBoundingClientRect().top - band.getBoundingClientRect().bottom),
      band: getComputedStyle(band).backgroundColor,
      bandPicture: getComputedStyle(band).backgroundImage,
      stage: getComputedStyle(stage).backgroundColor,
      stagePicture: getComputedStyle(stage).backgroundImage,
    };
  });
  expect(join).toEqual({
    gap: 0,
    band: colors.blue,
    bandPicture: 'none',
    stage: colors.none,
    stagePicture: 'none',
  });
  // Inside the band the words are white, and the links are white and underlined.
  const band = page.locator('section.vigil');
  await expect(band.locator('h2')).toHaveCSS('color', colors.white);
  await expect(band.locator('.summary')).toHaveCSS('color', colors.white);
  for (const link of await band.locator('a').all()) {
    await expect(link).toHaveCSS('color', colors.white);
    await expect(link).toHaveCSS('text-decoration-line', 'underline');
  }
  // Each area ends with its selected papers and a link to the rest, and the page with its support.
  await expect(page.locator('section.area .papers h3')).toHaveText(
    Array(6).fill('Selected papers'),
  );
  await expect(page.locator('section.area .papers-more a')).toHaveText(
    Array(6).fill('All papers in this area'),
  );
  await expect(page.locator('section.support li').first()).toBeVisible();
});

test('the home page is not a dashboard: no rows of big numbers, no ticker, no ornament that poses as data', async ({
  page,
}) => {
  await page.goto(at('/'));
  // The rows of statistics, the scrolling strip of venues, and the numbers that counted up are gone.
  await expect(page.locator('.stats, .numbers, .vigil-facts, .ticker, [data-count]')).toHaveCount(
    0,
  );
  // Where the group publishes is said once, in a sentence, beside its latest papers.
  await expect(page.getByText(/^The group's papers appear at CVPR, ICCV, and ECCV/)).toHaveCount(1);
  // No running totals on the links to more.
  for (const text of await page.locator('main a.more, main .area-count').allInnerTexts()) {
    expect(text, text).not.toMatch(/\d/);
  }
  // A video's summary says what it is about, not how long it runs.
  await expect(page.locator('main')).not.toContainText(/\b\d+ minutes\b/);
  // The footer has no coordinates.
  await expect(page.locator('footer')).not.toContainText(/°|\d\.\d{3}/);
});

test('the thesis makes its claims with real results and the papers behind them', async ({
  page,
}) => {
  await page.goto(at('/research/'));
  await unfold(page);
  const thesis = page.locator('#thesis');
  // The section is named for what it is. What the thesis says is the sentence under the name.
  await expect(thesis.getByRole('heading', { level: 2 })).toHaveText('The thesis');
  const intro = thesis.locator('.section-head p');
  await expect(intro).toHaveCount(2);
  await expect(intro.first()).toHaveText(
    'To guide a person through a task, an AI has to understand the task, understand the human, and fill the gap between them.',
  );
  // It is the group's own sentence, said plainly: not a quotation, and not a link to the press.
  await expect(thesis.locator('.section-head').locator('a, blockquote, q')).toHaveCount(0);
  await expect(intro.nth(1)).toContainText('mandates human-AI teams');
  await expect(intro.nth(1)).toContainText('must monitor for mistakes');
  // Two claims are shown, each under its own plain name, with no number and no label.
  const claims = thesis.locator('.claim');
  await expect(claims).toHaveCount(2);
  await expect(claims.locator('h3')).toHaveText([
    'A person is a partner, not an oracle',
    'Say what went wrong, when, and where',
  ]);
  await expect(claims.nth(0)).toContainText('The group calls the person a hazy oracle');
  await expect(claims.nth(1)).toContainText('Mistake attribution names what was wrong');
  for (const claim of await claims.all()) {
    // The name comes first in its claim: nothing stands over it.
    expect(await claim.evaluate((el) => el.firstElementChild!.localName)).toBe('h3');
    await expect(claim).not.toContainText(/^\s*0\d\b/);
  }
  for (const paper of await thesis.locator('.claim-papers a').all()) {
    await expect(paper).toHaveAttribute('href', /^https:\/\/(arxiv\.org|doi\.org)\//);
  }
  expect(await thesis.locator('.claim-papers a').count()).toBeGreaterThanOrEqual(4);

  // Both claims are shown with the group's real results, not with drawings of them.
  await expect(thesis.locator('.claims canvas')).toHaveCount(0);

  // The hazy oracle: a real photograph from the paper, with the model's own boxes and numbers.
  const result = claims.nth(0).locator('[data-result]');
  const panels = result.locator('.result-panel img');
  await expect(panels).toHaveCount(3);
  for (const panel of await panels.all()) {
    await panel.scrollIntoViewIfNeeded();
    await expect(panel).toHaveAttribute('alt', /\d\d%/);
    await expect
      .poll(() => panel.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  }
  await expect(result).toContainText('"third vase from left"');
  await expect(result).toContainText('"left vase from cylinder"');
  // The numbers in the caption are the ones printed on the pictures.
  await expect(result.locator('figcaption')).toContainText(/84%.*87%.*99%/s);
  await expect(result.locator('figcaption a')).toHaveText(
    'Figure 4 of Lemmer and Corso, AAAI 2023',
  );
  await expect(result.locator('figcaption a')).toHaveAttribute(
    'href',
    /arxiv\.org\/abs\/2110\.10206/,
  );

  // Mistake attribution: a clip of the model's output on real video.
  const footage = claims.nth(1).locator('.claim-figure [data-clip]');
  await expectClip(footage, 'Model output');
  await expect(footage.locator('figcaption')).toContainText('real first-person video');
  await expect(footage.locator('figcaption a')).toHaveAttribute(
    'href',
    /yayuanli\.github\.io\/MATT/,
  );
  // Its label and its pause button sit in the clip's own margin, clear of each other.
  const corners = await footage.evaluate((el) => {
    const tag = el.querySelector('.clip-tag')!.getBoundingClientRect();
    const toggle = el.querySelector('[data-clip-toggle]')!.getBoundingClientRect();
    const frame = el.querySelector('.clip-frame')!.getBoundingClientRect();
    return {
      apart: toggle.left - tag.right,
      toggleTop: toggle.top - frame.top,
      frame: frame.height,
    };
  });
  expect(corners.apart).toBeGreaterThan(8);
  expect(corners.toggleTop).toBeLessThan(corners.frame * 0.2);
  // Each claim has one picture, so neither runs on below the other.
  await expect(thesis.locator('.claim-figure > figure')).toHaveCount(2);
  await expect(thesis.locator('[data-paper-figure]')).toHaveCount(0);

  // How the group got here: a sub-heading of the thesis, with each step a heading under it.
  await expect(thesis.locator('h3.arc-head')).toHaveText('How the group got here');
  await expect(thesis.locator('.arc h4')).toHaveText([
    'A robot that could not help',
    'The kitchen',
    'MILLY, from the kitchen to battlefield medicine',
    'The rural clinic',
  ]);
  // The arc ends at the clinic, shows MILLY at work, and the third claim leads on to VIGIL.
  // Every step is dated with a year, and a step that reports a result links its paper.
  await expect(thesis.locator('.arc > li')).toHaveCount(4);
  for (const when of await thesis.locator('.arc-when').allInnerTexts()) {
    expect(when).toMatch(/^(19|20)\d\d$/);
  }
  await expect(thesis.locator('.arc-paper a')).toHaveAttribute(
    'href',
    /arxiv\.org\/abs\/2507\.18374/,
  );
  await expectClip(thesis.locator('.arc-wrap [data-clip]'));
  await expect(thesis.locator('.arc-wrap [data-clip] figcaption')).toContainText('MILLY');
  // No row repeats in its sentence the year that labels it.
  for (const row of await thesis.locator('.arc > li').all()) {
    const year = (await row.locator('.arc-when').innerText()).trim();
    expect(await row.locator('.arc-body').innerText(), year).not.toContain(year);
  }
});

test('on a laptop, blocks that sit side by side on the home page and in the thesis end together', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'On a phone every block is one column.');
  // Nothing moves into place while the page is measured.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [1000, 1100, 1280, 1372, 1440]) {
    await page.setViewportSize({ width, height: 872 });
    await page.goto(at('/'));
    await page.evaluate(() => document.fonts.ready);
    const home = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const all = (selector: string) =>
        [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      const spread = (values: number[]) => Math.round(Math.max(...values) - Math.min(...values));
      const beside = (left: string, right: string) => box(left).right <= box(right).left;
      return {
        // The opening: the title, the aim and its buttons on the left, the film on the right.
        // The film starts level with the tops of the title's capitals (a line leaves 0.24 of
        // its size over them), the buttons end where the film does, and no wide hole opens
        // over the buttons.
        heroBeside:
          beside('.hero-text', '[data-home-film]') && beside('.hero h1', '[data-home-film]'),
        hero: spread([box('.hero .cta').bottom, box('[data-home-film]').bottom]),
        heroTops: spread([
          box('.hero h1').top +
            0.24 * parseFloat(getComputedStyle(document.querySelector('.hero h1')!).fontSize),
          box('[data-home-film-frame]').top,
        ]),
        heroHole: Math.round(box('.hero .cta a').top - box('.hero .lead').bottom),
        // Under them the three words stand side by side at one height, and little of it is
        // left empty under what they mean.
        wordsBeside: new Set(all('.words > div').map((r) => Math.round(r.top))).size === 1,
        words: spread(all('.words > div').map((r) => r.height)),
        wordsHole: Math.round(
          [...document.querySelectorAll('.words > div')]
            .map(
              (row) =>
                row.getBoundingClientRect().bottom -
                row.querySelector('dd')!.getBoundingClientRect().bottom,
            )
            .reduce((sum, slack) => sum + slack, 0),
        ),
        // The people: the last line of the text against the last name of the roster.
        peopleBeside: beside('.people-text', '.roster'),
        people: spread([
          box('.people-text > :last-child').bottom,
          ...['.roster > div:first-child', '.roster-long', '.roster-last']
            .map((column) => box(`${column} > :last-child`).bottom)
            .slice(1),
        ]),
        peopleTops: spread([box('.people-text > :first-child').top, box('.roster').top]),
        peopleHole: Math.round(box('.people-text .alumni').top - box('.people-text > p').bottom),
        // The names of the roster are spaced evenly down its long column, and not far apart.
        names: spread(
          all('.roster-long dd')
            .slice(0, -1)
            .map((r) => r.height),
        ),
        namesHole: Math.round(
          all('.roster-long dd')
            .map((r) => r.height - all('.roster-long dd').at(-1)!.height)
            .reduce((sum, slack) => sum + slack, 0),
        ),
        // The cards of one row are one height, so their last lines sit level.
        cards: Math.max(
          ...Object.values(
            Object.groupBy(all('.areas > li'), (r) => String(Math.round(r.top))),
          ).map((row) => spread(row!.map((r) => r.bottom))),
        ),
        cardLinks: Math.max(
          ...Object.values(
            Object.groupBy(all('.areas .area-more'), (r) => String(Math.round(r.top))),
          ).map((row) => row!.length),
        ),
      };
    });
    const atHome = (name: keyof typeof home) => `${name} at ${width}: ${home[name]}`;
    // Below 68rem the opening and the people are each read down the page instead.
    expect(home.heroBeside, atHome('heroBeside')).toBe(width >= 1100);
    expect(home.wordsBeside, atHome('wordsBeside')).toBe(width >= 1100);
    expect(home.peopleBeside, atHome('peopleBeside')).toBe(width >= 1100);
    if (home.heroBeside) {
      // Just above 68rem the film is narrower, to leave the title its two lines, and so
      // shorter than the text. It stands at the middle of the text's height: as far under the
      // top of the title as over the foot of the buttons.
      expect(home.hero, atHome('hero')).toBeLessThanOrEqual(width >= 1200 ? 2 : 30);
      expect(home.heroTops, atHome('heroTops')).toBeLessThanOrEqual(width >= 1200 ? 1 : 30);
      expect(Math.abs(home.hero - home.heroTops), atHome('hero')).toBeLessThanOrEqual(1);
      expect(home.words, atHome('words')).toBeLessThanOrEqual(1);
      expect(home.wordsHole, atHome('wordsHole')).toBeLessThanOrEqual(100);
    }
    expect(home.heroHole, atHome('heroHole')).toBeLessThanOrEqual(64);
    if (home.peopleBeside) {
      expect(home.people, atHome('people')).toBeLessThanOrEqual(2);
      expect(home.peopleTops, atHome('peopleTops')).toBeLessThanOrEqual(2);
      expect(home.names, atHome('names')).toBeLessThanOrEqual(1);
      expect(home.namesHole, atHome('namesHole')).toBeLessThanOrEqual(100);
    }
    expect(home.peopleHole, atHome('peopleHole')).toBeLessThanOrEqual(100);
    expect(home.cards, atHome('cards')).toBeLessThanOrEqual(2);
    // The six cards stay three across, with each card's link on the last line of its row.
    expect(home.cardLinks, atHome('cardLinks')).toBe(3);

    await page.goto(at('/research/'));
    await unfold(page);
    await page.evaluate(() => document.fonts.ready);
    const ends = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const all = (selector: string) =>
        [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      const spread = (values: number[]) => Math.round(Math.max(...values) - Math.min(...values));
      /** Where the words inside a block end, however far the block itself is stretched. */
      const textEnd = (el: Element) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().bottom;
      };
      const claims = [...document.querySelectorAll('#thesis .claim')];
      return {
        // The two claims: the same part of each on the same line, and pictures of one height.
        claimsBeside:
          box('#thesis .claim:first-child').right <= box('#thesis .claim:last-child').left,
        claimNames: spread(all('#thesis .claim > h3').map((r) => r.top)),
        claimTops: spread(all('#thesis .claim-figure').map((r) => r.top)),
        claimPictures: spread(
          all('#thesis .result-grid, #thesis .claim-figure .clip-frame').map((r) => r.height),
        ),
        claimTexts: spread(all('#thesis .claim-body').map((r) => r.top)),
        claimPapers: spread(all('#thesis .claim-papers').map((r) => r.top)),
        claimEnds: spread(claims.map((claim) => claim.getBoundingClientRect().bottom)),
        // Where one claim's caption or text is the shorter, the hole it leaves before the next
        // part is small, and the two lists of papers end near each other.
        claimHoles: Math.round(
          Math.max(
            ...claims.flatMap((claim) => [
              claim.querySelector('.claim-body')!.getBoundingClientRect().top -
                textEnd(claim.querySelector('figcaption')!),
              claim.querySelector('.claim-papers')!.getBoundingClientRect().top -
                textEnd(claim.querySelector('.claim-body')!),
            ]),
          ),
        ),
        claimLast: spread(claims.map((claim) => textEnd(claim.querySelector('.claim-papers')!))),
        // How the group got here, in two columns: the first three steps on the left, and on the
        // right the clip of MILLY with the last step under it. They start on one line, and the
        // last line on the left ends with the last on the right.
        arcBeside: box('.arc-wrap > .arc:first-child').right <= box('.arc-wrap > .clip').left,
        arcTops: spread([box('.arc-wrap > .arc:first-child').top, box('.arc-wrap > .clip').top]),
        arc: spread([
          textEnd(document.querySelector('.arc-wrap > .arc:nth-child(2) > li:last-child')!),
          textEnd(document.querySelector('.arc--last > li')!),
        ]),
        // The steps on the left follow one another with no hole between them.
        arcSteps: Math.round(
          box('.arc-wrap > .arc:nth-child(2) > li:first-child').top -
            box('.arc-wrap > .arc:first-child > li:last-child').bottom,
        ),
      };
    });
    const at1 = (name: keyof typeof ends) => `${name} at ${width}: ${ends[name]}`;
    expect(ends.claimsBeside, at1('claimsBeside')).toBe(true);
    for (const name of [
      'claimNames',
      'claimTops',
      'claimPictures',
      'claimTexts',
      'claimPapers',
      'claimEnds',
    ] as const) {
      expect(ends[name], at1(name)).toBeLessThanOrEqual(2);
    }
    // Below 70rem the steps and the clip are read down the page: see the next test.
    expect(ends.arcBeside, at1('arcBeside')).toBe(width >= 1120);
    if (ends.arcBeside) {
      expect(ends.arcTops, at1('arcTops')).toBeLessThanOrEqual(2);
      expect(ends.arc, at1('arc')).toBeLessThanOrEqual(2);
    }
    for (const name of ['claimHoles', 'claimLast'] as const) {
      expect(ends[name], at1(name)).toBeLessThanOrEqual(100);
    }
    expect(ends.arcSteps, at1('arcSteps')).toBeLessThanOrEqual(2);
  }
});

test('on a laptop, neither column of "How the group got here" is left with a hole in it', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'On a phone the steps are one column.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const holes: string[] = [];
  for (const width of [1000, 1100, 1280, 1372, 1440]) {
    await page.setViewportSize({ width, height: 872 });
    await page.goto(at('/research/'));
    await unfold(page);
    await page.evaluate(() => document.fonts.ready);
    const column = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const textEnd = (selector: string) => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector(selector)!);
        return range.getBoundingClientRect().bottom;
      };
      const last = document.querySelector('.arc--last')!;
      return {
        beside: box('.arc-wrap > .arc:first-child').right <= box('.arc-wrap > .clip').left,
        // The white space under the caption, beyond the margin the last step always has.
        right: Math.round(
          box('.arc--last > li').top -
            textEnd('.arc-wrap > .clip figcaption') -
            parseFloat(getComputedStyle(last).marginTop),
        ),
        // The white space under the third step, where the right column is the longer.
        left: Math.round(
          box('.arc--last > li').bottom - textEnd('.arc-wrap > .arc:nth-child(2) > li:last-child'),
        ),
        // Read in one column: the widest line of text or picture, and the order down the page.
        measure: Math.round(box('.arc-wrap').width),
        order: ['.arc-wrap > .arc:nth-child(2)', '.arc-wrap > .clip', '.arc--last'].map(
          (selector) => Math.round(box(selector).top),
        ),
        rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      };
    });
    if (width < 1120) {
      // A clip cannot change its shape, and on a small laptop its column ended far above the
      // steps beside it. So there the steps are read in order in one column of a readable
      // width, then the clip, then the last step, with nothing beside anything.
      expect(column.beside, `at ${width}`).toBe(false);
      expect(column.measure, `at ${width}`).toBeLessThanOrEqual(44 * column.rem + 1);
      expect(column.order, `at ${width}`).toEqual([...column.order].sort((a, b) => a - b));
      if (column.right > 8) holes.push(`under the caption at ${width}: ${column.right}px`);
      continue;
    }
    // The two columns start and end on the same lines, so whichever has less to say shows it as
    // white space inside it: on the right, between the clip's caption and the last step, which
    // stands at the foot of the column.
    expect(column.beside, `at ${width}`).toBe(true);
    for (const side of ['left', 'right'] as const) {
      if (column[side] > 60) holes.push(`${side} column at ${width}: ${column[side]}px`);
    }
  }
  expect(holes).toEqual([]);
});

test('on a laptop, the words and the picture of the VIGIL band end near each other, on the home page and the Research page', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'On a phone the band is one column.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [1000, 1100, 1280, 1372, 1440]) {
    await page.setViewportSize({ width, height: 872 });
    for (const path of ['/', '/research/']) {
      await page.goto(at(path));
      await unfold(page);
      await page.evaluate(() => document.fonts.ready);
      const band = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const words = box('.vigil-text');
        const picture = box('.vigil-figure');
        return {
          beside: words.right <= picture.left,
          tops: Math.round(Math.abs(words.top - picture.top)),
          // The last link under the words against the last line of the picture's caption.
          ends: Math.round(
            Math.abs(box('.vigil-links').bottom - box('.vigil-figure figcaption').bottom),
          ),
          // The picture keeps its width in either arrangement: the caption is as wide as it is.
          caption: Math.round(
            Math.abs(
              box('.vigil-figure figcaption').width -
                box('.vigil-figure .clip-frame, .vigil-figure img').width,
            ),
          ),
          under: Math.round(picture.top - words.bottom),
        };
      });
      const where = `${path} at ${width}: ${JSON.stringify(band)}`;
      expect(band.caption, where).toBeLessThanOrEqual(1);
      if (band.beside) {
        expect(band.tops, where).toBeLessThanOrEqual(2);
        // On the home page the photograph's frame grows to meet the words, so they end on one
        // line. On the Research page the clip keeps its shape, and may end a line apart.
        expect(band.ends, where).toBeLessThanOrEqual(path === '/' ? 2 : 30);
      } else {
        // Where the picture would end well above the words, it goes under them instead.
        expect(band.under, where).toBeGreaterThan(0);
        expect(band.under, where).toBeLessThanOrEqual(48);
      }
    }
  }
});

test('on a laptop, blocks that sit side by side on the other pages end together', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'On a phone every block is one column.');
  // Nothing moves into place while the page is measured.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [1000, 1100, 1280, 1372, 1440]) {
    await page.setViewportSize({ width, height: 872 });

    await page.goto(at('/vigil/'));
    await page.evaluate(() => document.fonts.ready);
    const vigil = await page.evaluate(() => {
      const q = (selector: string) => document.querySelector(selector)!;
      const box = (selector: string) => q(selector).getBoundingClientRect();
      const all = (selector: string) =>
        [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect());
      const spread = (values: number[]) => Math.round(Math.max(...values) - Math.min(...values));
      const parts = [...document.querySelectorAll('#how .part')];
      return {
        // How it works: the two pictures of a part are one size, and its words end near each other.
        pictures: Math.max(
          ...parts.map((part) => {
            const frames = [...part.querySelectorAll(':scope > figure')].map((figure) =>
              figure.querySelector('.clip-frame, img')!.getBoundingClientRect(),
            );
            return frames.length
              ? spread(frames.map((r) => r.height)) + spread(frames.map((r) => r.top))
              : 0;
          }),
        ),
        partWords: Math.max(
          ...parts.map((part) =>
            Math.abs(
              part.querySelector('.step-body')!.getBoundingClientRect().bottom -
                part.querySelector('.part-head')!.getBoundingClientRect().bottom,
            ),
          ),
        ),
        // Why it matters: the box of the quotation ends with the text beside it.
        why: spread([
          q('.why .prose').lastElementChild!.getBoundingClientRect().bottom,
          box('.why .quote').bottom,
        ]),
        // Who it is for: two columns of text, then three cells of one height.
        who: spread(all('.who-text > p').map((r) => r.bottom)),
        benefits: spread(all('.benefits > li').map((r) => r.bottom)),
        // The interface: the account, then three cells of one height.
        room: spread(all('.reasons > li').map((r) => r.bottom)),
        scope: spread(all('.scope > div:not(.scope-now)').map((r) => r.bottom)),
        record: spread([box('.record > .video').bottom, box('.record-list').bottom]),
        team: spread([
          box('.team .subteam:first-child').bottom,
          box('.team .subteam:last-child').bottom,
        ]),
        head: spread(all('.head-foot > *').map((r) => r.bottom)),
      };
    });
    const says = (page: string, name: string, value: number) =>
      `${page} ${name} at ${width}: ${value}px`;
    expect(vigil.pictures, says('VIGIL', 'pictures', vigil.pictures)).toBeLessThanOrEqual(2);
    // A one-line title stands beside a paragraph, so this pair may differ by the paragraph.
    expect(vigil.partWords, says('VIGIL', 'partWords', vigil.partWords)).toBeLessThanOrEqual(160);
    for (const name of [
      'why',
      'who',
      'benefits',
      'room',
      'scope',
      'record',
      'team',
      'head',
    ] as const) {
      expect(vigil[name], says('VIGIL', name, vigil[name])).toBeLessThanOrEqual(100);
    }

    await page.goto(at('/people/'));
    await page.evaluate(() => document.fonts.ready);
    // The portrait with its links, and the text beside them.
    const pi = await page.evaluate(() =>
      Math.round(
        Math.abs(
          document.querySelector('.pi-card')!.getBoundingClientRect().bottom -
            document.querySelector('.pi > div:nth-child(2)')!.getBoundingClientRect().bottom,
        ),
      ),
    );
    expect(pi, says('People', 'pi', pi)).toBeLessThanOrEqual(2);

    await page.goto(at('/media/'));
    await page.evaluate(() => document.fonts.ready);
    const featured = await page.evaluate(() =>
      Math.round(
        Math.abs(
          document.querySelector('.record > .video')!.getBoundingClientRect().bottom -
            document.querySelector('.record-list')!.getBoundingClientRect().bottom,
        ),
      ),
    );
    expect(featured, says('Media', 'featured', featured)).toBeLessThanOrEqual(100);
  }
});

test('a grid of cards never ends on a row with an empty cell', async ({ page, isMobile }) => {
  // The Ph.D. students, and the datasets and software: whatever the count, the last card reaches
  // the right edge of its grid.
  const grids = [
    ['/people/', '.members'],
    ['/resources/', '#dataset .grid'],
    ['/resources/', '#software .grid'],
  ] as const;
  for (const width of isMobile ? [0] : [700, 1000, 1280, 1372]) {
    if (width) await page.setViewportSize({ width, height: 872 });
    for (const [path, selector] of grids) {
      await page.goto(at(path));
      await unfold(page);
      const grid = page.locator(selector);
      await expect(grid).toHaveClass(/fill-rows/);
      const gap = await grid.evaluate((el) =>
        Math.round(
          el.getBoundingClientRect().right - el.lastElementChild!.getBoundingClientRect().right,
        ),
      );
      expect(gap, `${path} ${selector} at ${width || 'phone'}: ${gap}px`).toBeLessThanOrEqual(1);
    }
  }
});

test('figures from the papers are shown as published, each with its paper', async ({ page }) => {
  // On the Research page, one or two in each area: an area that opens on a clip has one, the
  // others two.
  for (const [path, count] of [['/research/', 10]] as const) {
    await page.goto(at(path));
    await unfold(page);
    const figures = page.locator('[data-paper-figure]');
    await expect(figures).toHaveCount(count);
    const papers = new Set<string>();
    for (const figure of await figures.all()) {
      papers.add((await figure.getAttribute('data-paper-figure'))!);
      const image = figure.locator('img');
      await image.scrollIntoViewIfNeeded();
      await expect(image).toHaveAttribute('alt', /\S.{60,}/);
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      // The caption names the figure, the authors, the venue, and the year, and links the paper.
      const source = figure.locator('figcaption a.source');
      await expect(source).toHaveText(/^(Part of )?(Figure|Table) \d+ of .+, .+ (19|20)\d\d$/);
      await expect(source).toHaveAttribute('href', /^https:\/\//);
      await expect(figure.locator('.tag')).toHaveText('From the paper');
      // The figure opens at full size, for reading its small print.
      const full = await figure.locator('a.sheet').getAttribute('href');
      const response = await page.request.get(new URL(full!, page.url()).href);
      expect(response.status(), full!).toBe(200);
    }
    expect(papers.size).toBe(count);
  }
});

test('links carry no stray spaces, and no gap opens before the punctuation after them', async ({
  page,
}) => {
  for (const path of pages) {
    await page.goto(at(path));
    await unfold(page);
    const flaws = await page.evaluate(() => {
      const found: string[] = [];
      for (const el of document.querySelectorAll('a, em')) {
        const text = el.textContent ?? '';
        if (!text.trim()) continue;
        // An underline or a highlight must not run on under a space: the element's own text,
        // where it begins or ends with text, has no space at that edge.
        const first = el.firstChild;
        const last = el.lastChild;
        const leads = first?.nodeType === 3 && /^\s/.test(first.textContent ?? '');
        const trails = last?.nodeType === 3 && /\s$/.test(last.textContent ?? '');
        if (leads || trails) found.push(`space inside: "${text.trim().slice(0, 40)}"`);
        const after = el.nextSibling;
        if (after?.nodeType === 3 && /^\s+[.,;:!?]/.test(after.textContent ?? '')) {
          found.push(`gap before punctuation after: "${text.trim().slice(0, 40)}"`);
        }
      }
      return found;
    });
    expect(flaws, path).toEqual([]);
  }
});

test('the header fits at every width: the full menu where there is room for it, the Menu button where there is not', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'This test sets its own screen widths.');
  for (const width of [320, 360, 390, 768, 1000, 1056, 1057, 1120, 1232, 1233, 1440, 1920]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto(at('/'));
    await page.evaluate(() => document.fonts.ready);
    // The full menu shows from 66rem up. Below that, the Menu button stands in its place.
    const full = width > 1056;
    const nav = page.locator('.site-header nav[aria-label="Primary"]');
    const button = page.locator('.site-header [data-menu-toggle]');
    if (full) {
      await expect(nav).toBeVisible();
      await expect(button).toBeHidden();
    } else {
      await expect(nav).toBeHidden();
      await expect(button).toBeVisible();
    }
    const spill = await page.locator('.site-header .bar').evaluate((bar, full) => {
      const last = bar.querySelector(full ? '.nav' : '.menu-btn')!.getBoundingClientRect();
      const brand = bar.querySelector('.brand')!.getBoundingClientRect();
      const links = [...bar.querySelectorAll('.nav a')].map((link) => link.getBoundingClientRect());
      const lines = (selector: string) => {
        const el = bar.querySelector(selector)!;
        return Math.round(
          el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
        );
      };
      return {
        overflow: bar.scrollWidth - bar.clientWidth,
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        // The menu, or the button, ends on the page's right margin and not beyond it.
        pastEdge:
          last.right -
          (bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight)),
        overlap: brand.right - last.left,
        // The eight links of the full menu sit on one line, none of them broken in two.
        rows: full ? new Set(links.map((link) => Math.round(link.top))).size : 1,
        apart: full
          ? Math.min(...links.slice(1).map((link, i) => link.left - links[i].right))
          : Infinity,
        // The group's name and the university's are one line each.
        name: lines('.brand-name'),
        place: lines('.brand-place'),
        height: Math.round(bar.getBoundingClientRect().height),
      };
    }, full);
    expect(spill.overflow, `${width}px`).toBeLessThanOrEqual(0);
    expect(spill.page, `${width}px`).toBeLessThanOrEqual(0);
    expect(spill.pastEdge, `${width}px`).toBeLessThanOrEqual(0.5);
    expect(spill.overlap, `${width}px`).toBeLessThanOrEqual(-8);
    expect(spill.rows, `${width}px`).toBe(1);
    expect(spill.apart, `${width}px`).toBeGreaterThanOrEqual(12);
    expect(spill.name, `${width}px`).toBe(1);
    expect(spill.place, `${width}px`).toBe(1);
    // A plain bar of one height, on the white page, with a line under it and nothing else.
    expect(spill.height, `${width}px`).toBeLessThanOrEqual(76);
  }
  const header = page.locator('.site-header');
  await expect(header).toHaveCSS('background-color', colors.white);
  await expect(header).toHaveCSS('border-bottom', `1px solid ${colors.line}`);
  await expect(header).toHaveCSS('position', 'static');
  await expect(header.locator('button:visible')).toHaveCount(0);
});

test('a video plays in place only after the visitor asks for it', async ({ page }) => {
  // The player itself is not needed to check that it is requested.
  const requested: string[] = [];
  await page.route(/youtube/, (route) => {
    requested.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>player</title>' });
  });
  await page.goto(at('/media/'));
  const video = page.locator('[data-video]').first();
  await expect(video.locator('img')).toBeVisible();
  expect(requested).toEqual([]);

  await video.getByRole('button', { name: /^Play video/ }).click();
  const player = video.locator('iframe');
  await expect(player).toHaveAttribute(
    'src',
    /^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}\?/,
  );
  await expect(player).toHaveAttribute('title', /\S/);
  await expect.poll(() => requested.length).toBeGreaterThan(0);
});

test('the media page keeps one form: no running totals, plain titles, summaries that say what an item is about', async ({
  page,
}) => {
  await page.goto(at('/media/'));
  // No count of items anywhere in the page's furniture: the list keeps growing.
  await expect(page.locator('.lead')).not.toContainText(/\d+ items/);
  for (const text of await page.locator('nav.jump a').allInnerTexts()) {
    expect(text.trim()).not.toMatch(/\d/);
  }
  await expect(page.locator('main h2', { hasText: /\d/ })).toHaveCount(0);
  // The page leads with what is featured, on the white page: no band of color sets it apart.
  const sections = await page.locator('main h2').allInnerTexts();
  expect(sections[0]).toBe('Featured');
  expect(sections.slice(1)).toEqual(await page.locator('nav.jump a').allInnerTexts());
  const feature = page.locator('section.feature');
  await expect(feature).toHaveCSS('background-color', colors.none);
  await expect(feature).not.toHaveClass(/band--/);
  await expect(feature.locator('h2')).toHaveCSS('color', colors.blue);

  const titles = await page.locator('main h3 a').allInnerTexts();
  expect(titles.length).toBeGreaterThan(30);
  for (const title of titles) {
    // A title is the item's own name, not the browser tab's: no site name after a bar.
    expect(title, title).not.toMatch(/ \| |Techstrong\.tv|[‘’“”]/);
  }
  for (const outlet of await page
    .locator('main .outlet, main .where > span:first-child')
    .allInnerTexts()) {
    expect(outlet, outlet).not.toMatch(/[()]/);
  }
  for (const summary of await page.locator('main .summary').allInnerTexts()) {
    // A summary starts with its subject, not with a label for the kind of thing it is.
    expect(summary, summary).not.toMatch(
      /^(Medium essay|Essay on|Podcast|Episode|Interview on|Long interview|Radio-style|News story|University news|Newsweek story|Local feature|Video of|Demo page|Voxel51 blog post|Industry column|His )/,
    );
    expect(summary, summary).toMatch(/[.?!"]$/);
  }
});

test('the publications list is set in one form', async ({ page }) => {
  await page.goto(at('/publications/'));
  const titles = await page.locator('[data-pub] .title').allInnerTexts();
  expect(titles.length).toBeGreaterThan(200);
  for (const title of titles) expect(title, title).not.toMatch(/[$\\{}]|\s{2,}|\.$/);
  // Each year is a heading: the year, then how many papers it has, in ordinary type.
  const years = await page.locator('.year-head').allInnerTexts();
  expect(years.length).toBeGreaterThan(15);
  for (const year of years) expect(year, year).toMatch(/^(19|20)\d\d \(\d+\)$/);
  expect(years.map((year) => Number(year.slice(0, 4)))).toEqual(
    years.map((year) => Number(year.slice(0, 4))).sort((a, b) => b - a),
  );
  // The count beside each year is the number of papers under it.
  const counts = await page.locator('[data-year-group]').evaluateAll((groups) =>
    groups.map((group) => ({
      said: Number(group.querySelector('[data-year-count]')!.textContent),
      listed: group.querySelectorAll('[data-pub]').length,
    })),
  );
  for (const { said, listed } of counts) expect(said).toBe(listed);
  // Every link button says where it goes.
  await expect(page.locator('[data-pub] .links a', { hasText: /^link$/i })).toHaveCount(0);
  // A consortium paper names three authors and counts the rest; the search still finds them all.
  const brats = page.locator('[id="menze2015multimodal"]');
  await expect(brats.locator('.authors')).toHaveText(
    /^\s*B\. H\. Menze, A\. Jakab, S\. Bauer, and \d+ others, including J\. J\. Corso\s*$/,
  );
  await expect(brats).toHaveAttribute('data-search', /kalpathy-cramer/);
  // A preprint does not say "arXiv" a third time under its authors.
  await expect(
    page.locator('[data-pub][data-type="preprint"] .where', { hasText: /arXiv preprint/ }),
  ).toHaveCount(0);
});

test('a bar of the publications chart shows its count just above itself', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'hovering needs a pointer');
  await page.goto(at('/publications/'));
  const bars = page.locator('.timeline .bar');
  // The shortest bar is the telling one: its count belongs near it, not at the top of the chart.
  const heights = await bars.evaluateAll((els) =>
    els.map((el) => el.querySelector('.stack')!.getBoundingClientRect().height),
  );
  const shortest = heights.indexOf(Math.min(...heights));
  const bar = bars.nth(shortest);
  await bar.scrollIntoViewIfNeeded();
  await bar.hover();
  const gap = await bar.evaluate(async (el) => {
    await new Promise((done) => setTimeout(done, 400));
    const tip = el.querySelector('.tip')!.getBoundingClientRect();
    const stack = el.querySelector('.stack')!.getBoundingClientRect();
    return stack.top - tip.bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(24);
});

/**
 * The Research page is long, so its long sections open folded: the thesis, surgery and the
 * heart, and the six areas each show their title, their summary, one "Show more" button and
 * their first pictures. The button opens its own section and folds it back. A link to a section
 * opens it. The short sections (the VIGIL band, support) have nothing to fold. See
 * src/components/FoldButton.astro.
 */
test.describe('the folded sections of the Research page', () => {
  /** The sections that fold, in the order of the page. */
  const folding = [
    'thesis',
    'operating-room',
    'video',
    'language',
    'robotics',
    'human',
    'health',
    'learning',
  ];
  const opened = (page: Page) =>
    page.locator('[data-fold][data-open]').evaluateAll((sections) => sections.map((s) => s.id));
  const pageHeight = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight);

  test('each long section opens as its title, its summary, one button and its first pictures', async ({
    page,
    isMobile,
  }) => {
    await page.goto(at('/research/'));
    await page.evaluate(() => document.fonts.ready);

    const sections = page.locator('main [data-fold]');
    expect(await sections.evaluateAll((all) => all.map((section) => section.id))).toEqual(folding);
    // One button for each of them, and none anywhere else.
    await expect(page.getByRole('button', { name: /^Show (more|less)/ })).toHaveCount(
      folding.length,
    );

    for (const section of await sections.all()) {
      const id = await section.getAttribute('id');
      const heading = section.locator('h2');
      await expect(heading, id!).toBeVisible();
      const title = (await heading.innerText()).replace(/\s+/g, ' ').trim();
      // The summary is the text right under the title.
      await expect(section.locator('h2 + p'), id!).toBeVisible();

      // The button reads "Show more", and says aloud which section it opens.
      const button = section.locator('[data-fold-toggle]');
      await expect(button, id!).toHaveCount(1);
      await expect(button, id!).toBeVisible();
      await expect(button.locator('[data-fold-word]'), id!).toHaveText('Show more');
      await expect(button, id!).toHaveAccessibleName(`Show more of ${title}`);
      await expect(button, id!).toHaveAttribute('aria-expanded', 'false');

      // The rest of the section is left out until the button is pressed.
      const parts = section.locator('.fold-part');
      expect(await parts.count(), id!).toBeGreaterThan(0);
      for (const part of await parts.all()) await expect(part, id!).toBeHidden();
    }

    // The thesis keeps its first row of claims, each with its picture and where it is from.
    const claims = page.locator('#thesis .claim');
    for (const [i, claim] of (await claims.all()).entries()) {
      if (isMobile && i > 0) {
        await expect(claim).toBeHidden();
        continue;
      }
      await expect(claim.locator('h3')).toBeVisible();
      await expect(claim.locator('.claim-figure img, .claim-figure video').first()).toBeVisible();
      await expect(claim.locator('figcaption a')).toBeVisible();
    }

    // Surgery and the heart keeps its first row of results: the picture, its name, its paper.
    const results = page.locator('#operating-room .result');
    await expect(results).toHaveCount(4);
    for (const [i, result] of (await results.all()).entries()) {
      if (isMobile && i > 0) {
        await expect(result).toBeHidden();
        continue;
      }
      await expect(result.locator('.result-sheet img')).toBeVisible();
      await expect(result.locator('.result-name')).toBeVisible();
      await expect(result.locator('.result-source a')).toBeVisible();
    }

    // An area keeps its first picture, with the line that says where it is from.
    for (const area of await page.locator('main section.area').all()) {
      const id = await area.getAttribute('id');
      await expect(area.locator('.area-lead img, .area-lead video'), id!).toBeVisible();
      await expect(area.locator('.area-lead .source, .area-lead .clip-source'), id!).toBeVisible();
      await expect(area.locator('.area-lead .text, .area-lead .clip-what'), id!).toBeHidden();
    }

    // Folded, the page is less than half as long as it is with every section open, and it
    // still fits the width of the screen.
    const folded = await pageHeight(page);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways).toBe(0);
    await unfold(page);
    expect(await opened(page)).toEqual(folding);
    expect(folded).toBeLessThan((await pageHeight(page)) / 2);
  });

  test('Show more opens its own section in place, and Show less folds it back', async ({
    page,
  }) => {
    await page.goto(at('/research/'));
    await page.evaluate(() => document.fonts.ready);
    const section = page.locator('#robotics');
    const button = section.locator('[data-fold-toggle]');
    const parts = await section.locator('.fold-part').all();

    // By keyboard, as by mouse.
    await button.focus();
    const before = (await button.boundingBox())!;
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(button.locator('[data-fold-word]')).toHaveText('Show less');
    await expect(button).toHaveAccessibleName('Show less of Robot Perception & Embodied AI');
    for (const part of parts) await expect(part).toBeVisible();
    await expect(section.locator('.area-lead .text, .area-lead .clip-what')).toBeVisible();
    expect(await opened(page)).toEqual(['robotics']);

    // The button stays under the reader's hand: it keeps the focus, its place, and its size.
    await expect(button).toBeFocused();
    const after = (await button.boundingBox())!;
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(after[side] - before[side]), side).toBeLessThan(0.5);
    }

    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toHaveAccessibleName('Show more of Robot Perception & Embodied AI');
    for (const part of parts) await expect(part).toBeHidden();
    expect(await opened(page)).toEqual([]);
  });

  test('a link to a section opens it: from another page, from the list at the top, and again after it was folded', async ({
    page,
  }) => {
    // From another page, as the home page's film and its research cards link.
    await page.goto(at('/research/#human'));
    await expect(page.locator('#human .area-body')).toBeVisible();
    await expect(page.locator('#human h2')).toBeInViewport();
    await expect(page.locator('#human').locator('[data-fold-toggle]')).toHaveAccessibleName(
      /^Show less of /,
    );
    expect(await opened(page)).toEqual(['human']);

    // From the list of sections at the top of the page.
    const toRobotics = page.locator('nav.toc a[href="#robotics"]');
    await toRobotics.click();
    await expect(page.locator('#robotics .area-body')).toBeVisible();
    await expect(page.locator('#robotics h2')).toBeInViewport();
    expect(await opened(page)).toEqual(['robotics', 'human']);

    // Folded by the reader, then asked for again by the same link.
    await page.locator('#robotics').locator('[data-fold-toggle]').click();
    await expect(page.locator('#robotics .area-body')).toBeHidden();
    await toRobotics.click();
    await expect(page.locator('#robotics .area-body')).toBeVisible();
    await expect(page.locator('#robotics h2')).toBeInViewport();

    // Going back returns to the first section, and nothing the reader opened has closed.
    await page.goBack();
    await expect(page).toHaveURL(/#human$/);
    await expect(page.locator('#human h2')).toBeInViewport();
    expect(await opened(page)).toEqual(['robotics', 'human']);
  });

  test('every link to a section of the Research page, on any page, opens what it names', async ({
    page,
  }) => {
    const targets = new Set<string>();
    for (const path of pages) {
      await page.goto(at(path));
      for (const href of await page
        .locator('a[href*="#"]')
        .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))) {
        const url = new URL(href);
        if (url.pathname === at('/research/') && url.hash.length > 1) targets.add(url.hash);
      }
    }
    // Every folded section is linked to from somewhere, the list at the top of the page at least.
    for (const id of folding.filter((id) => id !== 'operating-room')) {
      expect([...targets], 'links to sections').toContain(`#${id}`);
    }
    for (const hash of targets) {
      // A fresh visit each time, so nothing is open from the one before.
      await page.goto(at('/'));
      await page.goto(at(`/research/${hash}`));
      const target = page.locator(hash);
      await expect(target, hash).toBeVisible();
      // The section the link points into is open, it alone, and the reader is at its top.
      const section = await target.evaluate((el) => el.closest('[data-fold]')?.id ?? null);
      expect(await opened(page), hash).toEqual(section ? [section] : []);
      if (section) {
        await expect(target.locator('h2, h3').first(), hash).toBeInViewport();
        for (const part of await page.locator(`#${section} .fold-part`).all()) {
          await expect(part, hash).toBeVisible();
        }
      }
    }
  });

  test('what a reader opened is still open when the page is loaded again or returned to', async ({
    page,
  }) => {
    await page.goto(at('/research/'));
    await page.locator('#health').locator('[data-fold-toggle]').click();
    await page.locator('#thesis').locator('[data-fold-toggle]').click();
    await expect(page.locator('#health .area-body')).toBeVisible();

    await page.reload();
    await expect(page.locator('#health .area-body')).toBeVisible();
    await expect(page.locator('#health').locator('[data-fold-toggle]')).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(await opened(page)).toEqual(['thesis', 'health']);

    // Away to a paper's page or another page of the site, and back.
    await page.goto(at('/people/'));
    await page.goBack();
    await expect(page.locator('#health .area-body')).toBeVisible();
    expect(await opened(page)).toEqual(['thesis', 'health']);

    // A new visit starts folded.
    await page.goto(at('/people/'));
    await page.goto(at('/research/'));
    expect(await opened(page)).toEqual([]);
  });

  test('on a laptop a folded area is one short row: its words on the left, its picture whole on a sheet on the right', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'a laptop layout');
    for (const width of [1100, 1280, 1372, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(at('/research/'));
      await page.evaluate(() => document.fonts.ready);
      const areas = await page.locator('main section.area').evaluateAll((sections) =>
        sections.map((section) => {
          const box = (selector: string) =>
            section.querySelector(selector)!.getBoundingClientRect();
          const head = box('.area-head');
          const column = box('.area-figures');
          const sheet = box('.area-lead .sheet, .area-lead .clip-frame');
          const picture = section.querySelector<HTMLElement>('.area-lead img, .area-lead video')!;
          const shown = picture.getBoundingClientRect();
          return {
            id: section.id,
            height: section.getBoundingClientRect().height,
            // The words and the picture start on one line, the words on the left.
            level: Math.abs(head.top - column.top),
            beside: head.right <= column.left,
            // The sheet is as wide as its column, and the picture is whole in the middle of it.
            sheetWidth: Math.abs(sheet.width - column.width),
            offCenter: Math.abs(shown.left + shown.width / 2 - (sheet.left + sheet.width / 2)),
            pictureHeight: shown.height,
            stretched: Math.abs(
              shown.width / shown.height -
                Number(getComputedStyle(picture).getPropertyValue('--ar')),
            ),
            fit: getComputedStyle(picture).objectFit,
          };
        }),
      );
      expect(areas.length, `at ${width}`).toBe(6);
      for (const area of areas) {
        const where = `${area.id} at ${width}`;
        expect(area.height, where).toBeLessThan(450);
        expect(area.level, where).toBeLessThanOrEqual(1);
        expect(area.beside, where).toBe(true);
        expect(area.sheetWidth, where).toBeLessThanOrEqual(1);
        expect(area.offCenter, where).toBeLessThanOrEqual(1);
        // 12rem at most, and never squeezed out of its own proportions.
        expect(area.pictureHeight, where).toBeLessThanOrEqual(192.5);
        expect(area.pictureHeight, where).toBeGreaterThan(100);
        expect(area.stretched, where).toBeLessThan(0.02);
      }
      const sideways = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(sideways, `at ${width}`).toBe(0);
    }
  });

  test('printed, the page is whole: nothing is folded and no button is drawn', async ({ page }) => {
    await page.goto(at('/research/'));
    await page.emulateMedia({ media: 'print' });
    for (const part of await page.locator('.fold-part').all()) await expect(part).toBeVisible();
    for (const button of await page.locator('[data-fold-toggle]').all()) {
      await expect(button).toBeHidden();
    }
  });
});

test.describe('the demo day section of the VIGIL page', () => {
  const section = (page: Page) => page.locator('#demo-day');
  const parts = (page: Page) => section(page).locator('.posters:not(.related) > .poster');
  const height = (page: Page) =>
    section(page).evaluate((el) => Math.round(el.getBoundingClientRect().height));

  test('opens as a short list: each part, its team, and the result its poster states', async ({
    page,
  }) => {
    await page.goto(at('/vigil/'));
    await page.evaluate(() => document.fonts.ready);

    // It is the one section of the page that folds, with the one button.
    expect(
      await page.locator('main [data-fold]').evaluateAll((all) => all.map((el) => el.id)),
    ).toEqual(['demo-day']);
    const button = section(page).locator('[data-fold-toggle]');
    await expect(page.locator('[data-fold-toggle]')).toHaveCount(1);
    await expect(button).toBeVisible();
    await expect(button.locator('[data-fold-word]')).toHaveText('Show more');
    await expect(button).toHaveAccessibleName('Show more of Demo day, summer 2026');
    await expect(button).toHaveAttribute('aria-expanded', 'false');

    // Its title, and no more than two sentences under it.
    await expect(section(page).locator('h2')).toBeVisible();
    const intro = (await section(page).locator('h2 + p').innerText()).trim();
    expect(intro.split(/\s+/).length, intro).toBeLessThanOrEqual(20);

    // One row to a part: who presented it and what it is called. A result is shown where the
    // poster states one; the description and the names wait for the button.
    expect(await parts(page).count()).toBeGreaterThanOrEqual(8);
    let results = 0;
    for (const part of await parts(page).all()) {
      await expect(part.locator('.poster-team')).toBeVisible();
      await expect(part.locator('h3')).toBeVisible();
      await expect(part.locator('.poster-what')).toBeHidden();
      await expect(part.locator('.poster-people')).toBeHidden();
      const result = part.locator('.poster-result');
      if ((await result.count()) > 0) {
        await expect(result).toBeVisible();
        await expect(result).toHaveText(/\d/);
        results += 1;
      }
    }
    expect(results).toBeGreaterThan(0);
    // The research shown alongside waits for the button too, heading and all.
    await expect(section(page).locator('.related-head')).toBeHidden();
    for (const row of await section(page).locator('.related > .poster').all()) {
      await expect(row).toBeHidden();
    }

    // Every row is laid out the same way: the team in one column, the title in the next, each
    // starting at the same place. On a phone the team sits above the title.
    const lefts = await parts(page).evaluateAll((rows) =>
      rows.map((row) => [
        Math.round(row.querySelector('.poster-team')!.getBoundingClientRect().left),
        Math.round(row.querySelector('h3')!.getBoundingClientRect().left),
      ]),
    );
    expect(new Set(lefts.map(([team]) => team)).size).toBe(1);
    expect(new Set(lefts.map(([, title]) => title)).size).toBe(1);

    // Folded, the section is less than half as tall as it is open.
    const folded = await height(page);
    await button.click();
    expect(folded).toBeLessThan((await height(page)) / 2);
  });

  test('Show more opens it in place, Show less folds it back, and it is as the reader left it after a reload', async ({
    page,
  }) => {
    await page.goto(at('/vigil/'));
    const button = section(page).locator('[data-fold-toggle]');
    await button.scrollIntoViewIfNeeded();
    const top = () => button.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const before = await top();

    await button.click();
    await expect(button.locator('[data-fold-word]')).toHaveText('Show less');
    await expect(button).toHaveAccessibleName('Show less of Demo day, summer 2026');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(button).toBeFocused();
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
    for (const part of await section(page).locator('.fold-part').all()) {
      await expect(part).toBeVisible();
    }
    // Open, the two lists are set the same way: one column of teams, one of titles.
    const lefts = await section(page)
      .locator('.poster')
      .evaluateAll((rows) =>
        rows.map((row) => [
          Math.round(row.querySelector('.poster-team')!.getBoundingClientRect().left),
          Math.round(row.querySelector('h3, h4')!.getBoundingClientRect().left),
        ]),
      );
    expect(new Set(lefts.map(([team]) => team)).size).toBe(1);
    expect(new Set(lefts.map(([, title]) => title)).size).toBe(1);

    // Loaded again, it is still open.
    await page.reload();
    await expect(section(page)).toHaveAttribute('data-open', '');
    await expect(section(page).locator('.related-head')).toBeVisible();

    await section(page).locator('[data-fold-toggle]').click();
    await expect(section(page)).not.toHaveAttribute('data-open', '');
    for (const part of await section(page).locator('.fold-part').all()) {
      await expect(part).toBeHidden();
    }
  });

  test('a link to the section opens it', async ({ page }) => {
    await page.goto(at('/vigil/#demo-day'));
    await expect(section(page)).toHaveAttribute('data-open', '');
    await expect(section(page).locator('h2')).toBeInViewport();
    await expect(parts(page).first().locator('.poster-what')).toBeVisible();
  });

  test('printed, it is whole: nothing is folded and no button is drawn', async ({ page }) => {
    await page.goto(at('/vigil/'));
    await page.emulateMedia({ media: 'print' });
    for (const part of await section(page).locator('.fold-part').all()) {
      await expect(part).toBeVisible();
    }
    await expect(section(page).locator('[data-fold-toggle]')).toBeHidden();
  });
});

test.describe('with JavaScript disabled, the demo day section of the VIGIL page', () => {
  test.use({ javaScriptEnabled: false });

  test('is whole: nothing is folded, and no button is offered that could not work', async ({
    page,
  }) => {
    await page.goto(at('/vigil/'));
    const parts = page.locator('#demo-day .fold-part');
    expect(await parts.count()).toBeGreaterThan(8);
    for (const part of await parts.all()) await expect(part).toBeVisible();
    await expect(page.locator('#demo-day [data-fold-toggle]')).toBeHidden();
  });
});

test.describe('with JavaScript disabled, the Research page', () => {
  test.use({ javaScriptEnabled: false });

  test('is whole: nothing is folded, and no button is offered that could not work', async ({
    page,
  }) => {
    await page.goto(at('/research/'));
    const parts = page.locator('.fold-part');
    expect(await parts.count()).toBeGreaterThan(20);
    for (const part of await parts.all()) await expect(part).toBeVisible();
    const buttons = page.locator('[data-fold-toggle]');
    await expect(buttons).toHaveCount(8);
    for (const button of await buttons.all()) await expect(button).toBeHidden();
    // Every claim and every result is there, on a phone too.
    for (const item of await page.locator('#thesis .claim, #operating-room .result').all()) {
      await expect(item).toBeVisible();
    }
  });
});
