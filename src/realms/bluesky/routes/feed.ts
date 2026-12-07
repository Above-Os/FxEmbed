import { Context } from 'hono';
import { ContentfulStatusCode } from 'hono/utils/http-status';
import type { APIBlueskyStatus } from '../../../realms/api/schemas';
import {
  blueskyProfileMediaAPI,
  blueskyProfileMediaAPIPaginated,
  blueskyProfileStatusesAPI,
  blueskyProfileStatusesAPIPaginated
} from '@fxembed/atmosphere/providers/bluesky/profileStatuses';
import { blueskyBuildHostFromContext } from '../../../providers/bluesky/build-host-adapter';
import { isParamTruthy } from '../../../helpers/utils';
import {
  statusesToFeedItems,
  toAtomFeedXml,
  toRss20Xml,
  type SyndicationFeedMeta
} from '../../../helpers/syndicationFeeds';
import { getBranding } from '../../../helpers/branding';

const DEFAULT_FEED_COUNT = 90;
const FEED_CACHE_CONTROL = 'public, max-age=120';

type SyndicationFeedKind = 'timeline' | 'media';

function clampCount(raw: string | undefined): number {
  const n = raw === undefined ? DEFAULT_FEED_COUNT : parseInt(raw, 10);
  if (Number.isNaN(n)) return DEFAULT_FEED_COUNT;
  return Math.min(100, Math.max(1, n));
}

function feedRequestLanguage(c: Context): string | undefined {
  const q = c.req.query();
  const raw = q.lang ?? q.language;
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  return raw;
}

function parseFeedQuery(c: Context): {
  count: number;
  withReplies: boolean;
  safe: boolean;
  language?: string;
} {
  const q = c.req.query();
  const language = feedRequestLanguage(c);
  return {
    count: clampCount(q.count),
    withReplies: isParamTruthy(q.with_replies ?? q.withReplies),
    safe: isParamTruthy(q.safe),
    ...(language ? { language } : {})
  };
}

function feedAuthorName(handle: string, results: APIBlueskyStatus[]): string {
  const screen = handle.replace(/^@/, '');
  const fromPost = results.find(s => s.author?.name?.trim())?.author?.name?.trim();
  return fromPost ?? `@${screen}`;
}

function feedChannelTitle(handle: string, results: APIBlueskyStatus[]): string {
  const screenFromUrl = handle.replace(/^@/, '').toLowerCase();
  const authorForProfile =
    results.find(
      s => s.author && s.author.screen_name.replace(/^@/, '').toLowerCase() === screenFromUrl
    )?.author ?? results.find(s => s.author)?.author;

  const screen = (authorForProfile?.screen_name ?? handle.replace(/^@/, '')).replace(/^@/, '');
  const atScreen = `@${screen}`;
  const displayName = authorForProfile?.name?.trim();
  return displayName ? `${displayName} (${atScreen})` : atScreen;
}

function feedChannelImageUrl(results: APIBlueskyStatus[]): string | undefined {
  const url = results.find(s => s.author?.avatar_url)?.author?.avatar_url;
  return url ?? undefined;
}

function newestUnfilteredStatusDate(results: APIBlueskyStatus[]): Date | undefined {
  if (results.length === 0) return undefined;
  return new Date(Math.max(...results.map(s => s.created_timestamp * 1000)));
}

function buildMeta(
  c: Context,
  handle: string,
  kind: SyndicationFeedKind,
  results: APIBlueskyStatus[]
): SyndicationFeedMeta {
  const requestUrl = new URL(c.req.url);
  const origin = requestUrl.origin;
  const qs = requestUrl.search;
  const branding = getBranding(c);
  const enc = encodeURIComponent(handle);
  const feedPath = requestUrl.pathname.replace(/(?:\.atom)?\.xml$/, '');
  const profileWebUrl =
    c.req.query('paged') === '1' || feedPath.startsWith('/bluesky/')
      ? `https://bsky.app/profile/${enc}`
      : `${origin}/profile/${enc}${qs}`;
  const authorName = feedAuthorName(handle, results);
  const channelTitle = feedChannelTitle(handle, results);
  const channelImageUrl = feedChannelImageUrl(results);

  if (kind === 'media') {
    const selfUrlRss = `${origin}${feedPath}.xml${qs}`;
    const selfUrlAtom = `${origin}${feedPath}.atom.xml${qs}`;
    return {
      channelTitle,
      channelDescription: `Media from @${handle} via ${branding.name}.`,
      profileWebUrl,
      selfUrlRss,
      selfUrlAtom,
      authorName,
      ...(channelImageUrl ? { channelImageUrl } : {})
    };
  }

  const selfUrlRss = `${origin}${feedPath}.xml${qs}`;
  const selfUrlAtom = `${origin}${feedPath}.atom.xml${qs}`;

  return {
    channelTitle,
    channelDescription: `Posts by @${handle}`,
    profileWebUrl,
    selfUrlRss,
    selfUrlAtom,
    authorName,
    ...(channelImageUrl ? { channelImageUrl } : {})
  };
}

async function serveFeed(
  c: Context,
  handle: string | undefined,
  format: 'rss' | 'atom',
  kind: SyndicationFeedKind
): Promise<Response> {
  if (!handle) {
    c.header('Cache-Control', 'no-store');
    return c.body('', 404);
  }

  const q = parseFeedQuery(c);
  const host = blueskyBuildHostFromContext(c);
  const paged = c.req.query('paged') === '1';
  let apiResult;

  if (paged) {
    const options = {
      ...q,
      cursor: c.req.query('cursor') || null,
      ownOnly: c.req.query('own_only') === '1'
    };
    const actor = handle.replace(/^@/, '');
    const fetchPage = kind === 'timeline' ? blueskyProfileStatusesAPI : blueskyProfileMediaAPI;
    apiResult = await fetchPage(actor, options, host);
  } else {
    const fetchFeed =
      kind === 'timeline' ? blueskyProfileStatusesAPIPaginated : blueskyProfileMediaAPIPaginated;
    apiResult = await fetchFeed(handle, q.count, host, q.withReplies, q.language);
  }

  c.header('Access-Control-Allow-Origin', '*');

  if (apiResult.code !== 200) {
    c.header('Cache-Control', 'no-store');
    return c.body('', apiResult.code as ContentfulStatusCode);
  }

  if (paged) {
    c.header('X-Feed-Pagination', 'cursor');
    if (apiResult.cursor.bottom) c.header('X-Feed-Next-Cursor', apiResult.cursor.bottom);
  }
  const statuses = apiResult.results.filter(s => s.type === 'status');
  const meta = buildMeta(c, handle, kind, statuses);
  const items = statusesToFeedItems(statuses, {
    omitSensitive: q.safe,
    includeHls: paged,
    includeAuthor: paged
  });
  const feedUpdatedFallback = q.safe ? newestUnfilteredStatusDate(statuses) : undefined;

  const contentType =
    format === 'rss' ? 'application/rss+xml; charset=utf-8' : 'application/atom+xml; charset=utf-8';
  c.header('Content-Type', contentType);
  c.header('Cache-Control', FEED_CACHE_CONTROL);

  const xml =
    format === 'rss'
      ? toRss20Xml(meta, items, feedUpdatedFallback)
      : toAtomFeedXml(meta, items, feedUpdatedFallback);
  return c.body(xml, 200);
}

export const profileFeedRssBluesky = (c: Context) =>
  serveFeed(c, c.req.param('handle'), 'rss', 'timeline');

export const profileFeedAtomBluesky = (c: Context) =>
  serveFeed(c, c.req.param('handle'), 'atom', 'timeline');

export const profileMediaFeedRssBluesky = (c: Context) =>
  serveFeed(c, c.req.param('handle'), 'rss', 'media');

export const profileMediaFeedAtomBluesky = (c: Context) =>
  serveFeed(c, c.req.param('handle'), 'atom', 'media');
