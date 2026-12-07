import { test, expect } from 'vitest';
import { app } from '../src/worker';
import { botHeaders } from './helpers/data';
import harness from './helpers/harness';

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
