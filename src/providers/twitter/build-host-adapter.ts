import type { TwitterBuildHost } from '@fxembed/atmosphere/providers/twitter/build-host';
import {
  proxyTwitterRequest,
  type TwitterSessionCredentials
} from '@fxembed/atmosphere/providers/twitter/proxy/handler';
import { isParamTruthy } from '@fxembed/atmosphere/helpers';
import type { Context, MiddlewareHandler } from 'hono';
import i18next from 'i18next';
import { experimentCheck, Experiment } from '../../experiments';
import { shouldTranscodeGif } from '../../helpers/giftranscode';
import { withLocalizedTombstoneMessage } from '../../helpers/tombstone';
import { translateStatus } from '../../helpers/translate';
import { translateStatusAI } from '../../helpers/translateAI';

/** Maps Hono request context into {@link TwitterBuildHost} for `@fxembed/atmosphere` Twitter processors. */
export function twitterBuildHostFromContext(c: Context): TwitterBuildHost {
  const session = c.get('twitterSession');
  return {
    credentialKey: c.env?.CREDENTIAL_KEY,
    aiEnabled: Boolean(c.env?.AI),
    twitterProxy: session
      ? {
          requestScoped: true,
          fetch: (input, init) => proxyTwitterRequest(new Request(input, init), {}, session)
        }
      : c.env?.TwitterProxy,
    analyticsEngine: c.env?.AnalyticsEngine,
    exceptionWebhookUrl: c.env?.EXCEPTION_DISCORD_WEBHOOK,
    waitUntil: p => c.executionCtx?.waitUntil(p),
    request: {
      url: c.req.url,
      cf: c.req.raw?.cf,
      userAgent: c.req.header('User-Agent') ?? undefined
    },
    t: (key, options) => i18next.t(key, options as Record<string, unknown>),
    translatePolyglot: (status, lang) => translateStatus(status as never, lang, c),
    translateAI: (status, lang) => translateStatusAI(status as never, lang, c),
    shouldTranscodeGif: () => shouldTranscodeGif(c),
    useWebpInsteadOfGifForKitchensink: () => {
      return (
        experimentCheck(Experiment.KITCHENSINK_GIF) &&
        (c.req.header('user-agent')?.includes('Discordbot') ?? false) &&
        !isParamTruthy(new URL(c.req.url).searchParams.get('gif') ?? undefined)
      );
    },
    broadcastStreamApi: experimentCheck(Experiment.BROADCAST_STREAM_API),
    tweetDetailApi: experimentCheck(Experiment.TWEET_DETAIL_API),
    withLocalizedTombstone: (t, language) => withLocalizedTombstoneMessage(t, language)
  };
}

declare module 'hono' {
  interface ContextVariableMap {
    twitterSession?: TwitterSessionCredentials;
  }
}

// RFC 6265 cookie-octet characters. Reject duplicate header values, which are joined with commas.
const cookieValue = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/;

export const twitterRequestSession: MiddlewareHandler = async (c, next) => {
  const authToken = c.req.header('X-Twitter-Auth-Token');
  const csrfToken = c.req.header('X-Twitter-Csrf-Token');
  if (authToken === undefined && csrfToken === undefined) {
    return next();
  }

  if (!authToken || !csrfToken || !cookieValue.test(authToken) || !cookieValue.test(csrfToken)) {
    c.header('Cache-Control', 'private, no-store');
    return c.json(
      { code: 400, message: 'Provide both X-Twitter-Auth-Token and X-Twitter-Csrf-Token' },
      400
    );
  }

  c.set('twitterSession', { authToken, csrfToken });
  await next();
  c.header('Cache-Control', 'private, no-store');
};
