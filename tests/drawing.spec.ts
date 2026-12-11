import { expect, test } from '@playwright/test';
import { draw, openAdmin } from './drawing';

/**
 * <entry-drawing> (src/scripts/draw/index.ts), the element the admin page's preview draws
 * entries with. The drawings of each kind are tested against their pages in their own files.
 */

test('an entry that cannot be drawn leaves nothing behind, and nothing is thrown', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await openAdmin(page);
  const drawings = await draw(page, 'no-such-kind', [
    { id: 'a', entry: { title: 'A title' } },
    { id: 'b', entry: null },
    { id: 'c', entry: ['a', 'list'] },
    { id: 'd', entry: 'only words' },
  ]);
  expect(drawings).toEqual(['a', 'b', 'c', 'd'].map((id) => ({ id, drawn: false, html: '' })));
  expect(problems).toEqual([]);
});
