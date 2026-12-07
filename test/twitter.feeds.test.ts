import { afterEach, test, expect, vi } from 'vitest';
import { app } from '../src/worker';
import { botHeaders } from './helpers/data';
import harness from './helpers/harness';
import user from './mocks/UserResultByScreenName/x.json';

afterEach(() => {
  vi.restoreAllMocks();
});

test('Twitter realm serves RSS for profile feed.xml', async () => {
  const res = await app.request(
    new Request('https://fxtwitter.com/x/feed.xml', {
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
  expect(text).toMatch(/status\/\d+/);
});

test('Twitter realm serves Atom for profile feed.atom.xml', async () => {
  const res = await app.request(
    new Request('https://fxtwitter.com/x/feed.atom.xml', {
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
});

test('Twitter realm serves RSS for profile media.xml', async () => {
  const res = await app.request(
    new Request('https://fxtwitter.com/x/media.xml', {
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
  expect(text).toContain('media.xml');
  expect(text).toContain('rel="self"');
});

test.each(['feed.xml', 'media.xml'])(
  'Twitter realm serves explicit %s on a service hostname',
  async file => {
    const url = `http://fxembed:8787/twitter/x/${file}?paged=1`;
    const res = await app.request(new Request(url, { headers: botHeaders }), undefined, harness);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Feed-Pagination')).toBe('cursor');
    expect(await res.text()).toContain(`href="${url}" rel="self"`);
  }
);

test.each([
  { primary: 429, fallback: 404, reset: true, expected: 429 },
  { primary: 429, fallback: 404, reset: false, expected: 429 },
  { primary: 429, fallback: 200, reset: true, expected: 200 },
  { primary: 500, fallback: 404, reset: false, expected: 500 }
])(
  'paged timeline returns $expected after upstream $primary and fallback $fallback (reset=$reset)',
  async ({ primary, fallback, reset, expected }) => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      const operation = url.pathname.split('/').at(-1);
      if (operation === 'UserByScreenName') {
        return Response.json({ data: { user: { result: user.data.user_results.result } } });
      }
      if (operation === 'ProfileWithRepliesTimeline') {
        calls.push(operation);
        const headers = reset
          ? { 'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + 60) }
          : undefined;
        return Response.json({}, { status: primary, headers });
      }
      if (operation === 'UserTweetsAndReplies') {
        calls.push(operation);
        const body =
          fallback === 200
            ? { data: { user: { result: { timeline: { timeline: { instructions: [] } } } } } }
            : {};
        return Response.json(body, { status: fallback });
      }
      throw new Error(`Unexpected operation: ${operation}`);
    });
    const response = await app.request(
      new Request('http://fxembed:8787/twitter/x/feed.xml?paged=1&with_replies=1', {
        headers: {
          ...botHeaders,
          'X-Twitter-Auth-Token': 'test-auth-token',
          'X-Twitter-Csrf-Token': 'test-csrf-token'
        }
      }),
      undefined,
      harness
    );
    expect(calls).toEqual(['ProfileWithRepliesTimeline', 'UserTweetsAndReplies']);
    expect(response.status).toBe(expected);
    if (expected === 429 && reset) {
      expect(Number(response.headers.get('Retry-After'))).toBeGreaterThanOrEqual(58);
      expect(Number(response.headers.get('Retry-After'))).toBeLessThanOrEqual(61);
    } else {
      expect(response.headers.get('Retry-After')).toBeNull();
    }
    if (expected === 429) {
      expect(response.headers.get('Cache-Control')).toContain('no-store');
    }
  }
);
