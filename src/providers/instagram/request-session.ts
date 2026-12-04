import type { MiddlewareHandler } from 'hono';
import type { InstagramRequestContext } from '@fxembed/atmosphere/providers/instagram/account-proxy';

declare module 'hono' {
  interface ContextVariableMap {
    instagramSession?: InstagramRequestContext['session'];
  }
}

// RFC 6265 cookie pairs, with optional whitespace between pairs.
const cookiePair = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+)=([\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*)$/;

export const instagramRequestSession: MiddlewareHandler = async (c, next) => {
  const cookie = c.req.header('X-Instagram-Cookie');
  if (cookie === undefined) return next();

  c.header('Cache-Control', 'private, no-store');
  const pairs = new Map<string, string>();
  for (const part of cookie.split(';')) {
    const match = cookiePair.exec(part.trim());
    if (!match || pairs.has(match[1])) {
      return c.json({ code: 400, message: 'Invalid X-Instagram-Cookie' }, 400);
    }
    pairs.set(match[1], match[2]);
  }
  const sessionId = pairs.get('sessionid');
  if (!sessionId) {
    return c.json({ code: 400, message: 'X-Instagram-Cookie must include sessionid' }, 400);
  }
  c.set('instagramSession', { cookie, sessionId, csrfToken: pairs.get('csrftoken') });
  await next();
  c.header('Cache-Control', 'private, no-store');
};
