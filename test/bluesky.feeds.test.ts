import { test, expect, vi, afterEach } from 'vitest';
import { app } from '../src/worker';
import { botHeaders } from './helpers/data';
import harness from './helpers/harness';
import authorFeed from './fixtures/bluesky/author-feed.json';

afterEach(() => {
  vi.restoreAllMocks();
});

test('Bluesky realm serves RSS for profile feed.xml', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u.includes('app.bsky.feed.getAuthorFeed')) {
      return new Response(JSON.stringify(authorFeed), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  });

  const res = await app.request(
    new Request('https://fxbsky.app/profile/author.test/feed.xml', {
      method: 'GET',
      headers: botHeaders
    }),
    undefined,
    harness
  );
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/rss+xml');
  const text = await res.text();
  expect(text).toContain('<rss version="2.0"');
  expect(text).toContain('<atom:link');
  expect(text).toContain('rel="self"');
  expect(text).toContain('/profile/author.test/feed.xml');
  expect(text).toMatch(/post\/rkey/);
});

test('Bluesky realm serves Atom for profile feed.atom.xml', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u.includes('app.bsky.feed.getAuthorFeed')) {
      return new Response(JSON.stringify(authorFeed), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  });

  const res = await app.request(
    new Request('https://fxbsky.app/profile/author.test/feed.atom.xml', {
      method: 'GET',
      headers: botHeaders
    }),
    undefined,
    harness
  );
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/atom+xml');
  const text = await res.text();
  expect(text).toContain('xmlns="http://www.w3.org/2005/Atom"');
  expect(text).toContain('rel="self"');
  expect(text).toContain('/profile/author.test/feed.atom.xml');
});

test('Bluesky realm serves RSS for profile media.xml', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u.includes('app.bsky.feed.getAuthorFeed')) {
      expect(u).toContain('filter=posts_with_media');
      return new Response(JSON.stringify(authorFeed), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  });

  const res = await app.request(
    new Request('https://fxbsky.app/profile/author.test/media.xml', {
      method: 'GET',
      headers: botHeaders
    }),
    undefined,
    harness
  );
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('application/rss+xml');
  const text = await res.text();
  expect(text).toContain('<rss version="2.0"');
  expect(text).toContain('/profile/author.test/media.xml');
  expect(text).toContain('rel="self"');
});

test.each([
  ['author.test', 'feed.xml', 'posts_with_replies'],
  ['did:plc:test111', 'media.xml', 'posts_with_media']
])('Bluesky serves paginated RSS for %s/%s', async (actor, file, filter) => {
  const own = authorFeed.feed[0].post;
  const repost = authorFeed.feed[1];
  const video = {
    ...own,
    embed: {
      $type: 'app.bsky.embed.video#view',
      video: { mimeType: 'video/mp4' },
      playlist: 'https://video.bsky.app/playlist.m3u8',
      thumbnail: 'https://video.bsky.app/poster.jpg'
    }
  };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    expect(url.pathname).toContain('app.bsky.feed.getAuthorFeed');
    expect(url.searchParams.get('filter')).toBe(filter);
    expect(url.searchParams.get('actor')).toBe(actor);
    expect(url.searchParams.get('limit')).toBe('1');
    if (url.searchParams.has('cursor')) {
      expect(url.searchParams.get('cursor')).toBe('page+2');
      return Response.json({ feed: [{ post: video }, { ...repost, post: own }] });
    }
    return Response.json({ feed: [repost], cursor: 'page+2' });
  });
  const url = `http://fxembed:8787/bluesky/profile/${actor}/${file}?paged=1&count=1&own_only=1&with_replies=1`;
  const first = await app.request(new Request(url, { headers: botHeaders }), undefined, harness);
  expect(first.status).toBe(200);
  expect(first.headers.get('X-Feed-Pagination')).toBe('cursor');
  expect(first.headers.get('X-Feed-Next-Cursor')).toBe('page+2');
  expect(await first.text()).not.toContain('<item>');
  expect(fetch).toHaveBeenCalledTimes(1);

  const second = await app.request(
    new Request(`${url}&cursor=page%2B2`, { headers: botHeaders }),
    undefined,
    harness
  );
  expect(second.status).toBe(200);
  expect(second.headers.get('X-Feed-Pagination')).toBe('cursor');
  expect(second.headers.get('X-Feed-Next-Cursor')).toBeNull();
  const xml = await second.text();
  expect(xml).toContain(`href="${url.replaceAll('&', '&amp;')}&amp;cursor=page%2B2" rel="self"`);
  expect(xml.match(/<item>/g)).toHaveLength(1);
  expect(xml).toContain('https://bsky.app/profile/author.test/post/rkeymain');
  expect(xml).toContain('<dc:creator>Author</dc:creator>');
  expect(xml).toContain('type="application/vnd.apple.mpegurl"');
  expect(xml).toContain('<media:thumbnail url="https://video.bsky.app/poster.jpg"/>');
});
