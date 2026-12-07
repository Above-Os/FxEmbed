export class TwitterRateLimitError extends Error {
  readonly retryAt?: number;

  constructor(headers: Headers, now = Date.now()) {
    super('X rate limit exceeded');
    this.name = 'TwitterRateLimitError';

    const retryAfter = headers.get('Retry-After')?.trim();
    const retryAt = retryAfter
      ? /^\d+$/.test(retryAfter)
        ? now + Number(retryAfter) * 1000
        : Date.parse(retryAfter)
      : 0;
    const resetAt = Number(headers.get('x-rate-limit-reset')) * 1000;
    const valid = [retryAt, resetAt].filter(time => Number.isSafeInteger(time) && time > now);
    if (valid.length) this.retryAt = Math.max(...valid);
  }
}
