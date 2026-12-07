import { test, expect, vi } from 'vitest';
import { Hono } from 'hono';
const mocks = vi.hoisted(() => ({ page: vi.fn(), items: vi.fn(() => []) }));
vi.mock('@fxembed/atmosphere/providers/twitter/userStatuses', () => ({
  profileStatusesForFeedAPI: mocks.page,
  profileMediaAPI: mocks.page,
  profileStatusesForFeedAPIPaginated: mocks.page,
  profileMediaAPIPaginated: mocks.page
}));
vi.mock('../src/providers/twitter/build-host-adapter', () => ({
  twitterBuildHostFromContext: () => ({})
}));
vi.mock('../src/helpers/branding', () => ({ getBranding: () => ({ name: 'FxTwitter' }) }));
vi.mock('../src/helpers/syndicationFeeds', () => ({
  statusesToFeedItems: mocks.items,
  toRss20Xml: () => '<rss/>',
  toAtomFeedXml: () => '<feed/>'
}));
import {
  profileFeedRssTwitter,
  profileMediaFeedRssTwitter
} from '../src/realms/twitter/routes/feed';

for (const kind of ['timeline', 'media']) {
  test(`${kind}: own-only pages preserve the cursor and exclude others and reposts`, async () => {
    mocks.page.mockReset();
    mocks.items.mockClear();
    const own = { id: '1', author: { screen_name: 'Jack', name: 'jack' }, reposted_by: null };
    mocks.page.mockResolvedValue({
      code: 200,
      results: [
        own,
        { id: '2', author: { screen_name: 'other' } },
        { ...own, id: '3', reposted_by: { screen_name: 'jack' } }
      ],
      cursor: { top: null, bottom: 'next-page' }
    });
    const app = new Hono();
    app.get(
      '/:handle/feed.xml',
      kind === 'timeline' ? profileFeedRssTwitter : profileMediaFeedRssTwitter
    );
    const res = await app.request(
      '/jack/feed.xml?paged=1&count=100&cursor=previous&own_only=1&with_replies=1'
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Feed-Pagination')).toBe('cursor');
    expect(res.headers.get('X-Feed-Next-Cursor')).toBe('next-page');
    expect(mocks.page.mock.calls[0][2]).toBe('previous');
    expect(mocks.items.mock.calls[0][0]).toEqual([own]);
    mocks.page.mockResolvedValue({
      code: 200,
      results: [{ id: '4', author: { screen_name: 'other' } }],
      cursor: { top: null, bottom: 'after-empty' }
    });
    const empty = await app.request('/jack/feed.xml?paged=1&own_only=1');
    expect(empty.headers.get('X-Feed-Next-Cursor')).toBe('after-empty');
    expect(mocks.items.mock.calls[1][0]).toEqual([]);

    mocks.page.mockResolvedValue({
      code: 200,
      results: [],
      cursor: { top: null, bottom: 'terminal' }
    });
    const terminal = await app.request('/jack/feed.xml?paged=1&cursor=terminal');
    expect(terminal.headers.get('X-Feed-Pagination')).toBe('cursor');
    expect(terminal.headers.get('X-Feed-Next-Cursor')).toBeNull();
  });
}
