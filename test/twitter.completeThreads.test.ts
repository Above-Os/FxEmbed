import { describe, expect, it, vi } from 'vitest';
import { processGroupedTimelineInstructions } from '@fxembed/atmosphere/providers/twitter/search';
import {
  fetchMissingThreadStatuses,
  mergeThreadStatuses
} from '@fxembed/atmosphere/providers/twitter/completeThreads';
import type { APITwitterStatus } from '@fxembed/atmosphere/types/api-schemas';
import type { TwitterBuildHost } from '@fxembed/atmosphere/providers/twitter/build-host';
import { profileStatusesForFeedAPI } from '@fxembed/atmosphere/providers/twitter/userStatuses';

const mocks = vi.hoisted(() => ({
  graphQLOrchestrator: vi.fn(),
  constructTwitterThread: vi.fn(),
  buildAPITwitterStatus: vi.fn()
}));
vi.mock('@fxembed/atmosphere/providers/twitter/graphql/orchestrator', () => ({
  graphQLOrchestrator: mocks.graphQLOrchestrator
}));
vi.mock('@fxembed/atmosphere/providers/twitter/conversation', () => ({
  constructTwitterThread: mocks.constructTwitterThread
}));
vi.mock('@fxembed/atmosphere/providers/twitter/processor', () => ({
  buildAPITwitterStatus: mocks.buildAPITwitterStatus
}));

const status = (id: string) => ({ id, type: 'status' }) as APITwitterStatus;
function timelineInstructions(snake: boolean): TimelineInstruction[] {
  return [
    {
      __typename: 'TimelineAddEntries',
      entries: [
        {
          entryId: 'profile-conversation-111',
          content: {
            __typename: 'TimelineTimelineModule',
            metadata: snake
              ? { conversation_metadata: { all_tweet_ids: ['111', '222', '333'] } }
              : { conversationMetadata: { allTweetIds: ['111', '222', '333'] } },
            items: ['111', '333'].map(id => ({
              item: {
                content: {
                  __typename: 'TimelineTweet',
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: id,
                      legacy: { conversation_id_str: '111' }
                    }
                  }
                }
              }
            }))
          }
        },
        {
          entryId: 'cursor-bottom-test',
          content: {
            __typename: 'TimelineTimelineCursor',
            cursorType: 'Bottom',
            value: 'next-page'
          }
        }
      ]
    }
  ] as unknown as TimelineInstruction[];
}

function thread(snake: boolean) {
  return processGroupedTimelineInstructions(timelineInstructions(snake)).entries;
}

describe('collapsed profile threads', () => {
  it.each([true, false])(
    'reads metadata (snake=%s) and fetches only missing members once',
    async snake => {
      const entries = thread(snake);
      const load = vi.fn(async (id: string) => status(id));
      const fetched = await fetchMissingThreadStatuses([...entries, ...entries], load);
      expect(load).toHaveBeenCalledExactlyOnceWith('222');
      expect(
        mergeThreadStatuses([status('111'), status('333')], ['111', '222', '333'], fetched).map(
          s => s.id
        )
      ).toEqual(['111', '222', '333']);
    }
  );
  it('propagates transient failures instead of silently returning incomplete data', async () => {
    await expect(
      fetchMissingThreadStatuses(thread(true), async () => {
        throw new Error('upstream');
      })
    ).rejects.toThrow('upstream');
  });
  it('allows unavailable members and rejects mismatched IDs', async () => {
    expect((await fetchMissingThreadStatuses(thread(true), async () => null)).size).toBe(0);
    expect((await fetchMissingThreadStatuses(thread(true), async () => status('999'))).size).toBe(
      0
    );
  });
  it('limits detail request concurrency to three', async () => {
    const entries = thread(true);
    if (entries[0].kind !== 'thread') throw new Error('expected thread');
    entries[0].all_status_ids = Array.from({ length: 10 }, (_, i) => String(i + 1000));
    let active = 0,
      maximum = 0;
    await fetchMissingThreadStatuses(entries, async id => {
      maximum = Math.max(maximum, ++active);
      await Promise.resolve();
      active--;
      return status(id);
    });
    expect(maximum).toBe(3);
  });
});

describe('profile feed thread completion', () => {
  it.each([
    [401, 200, ['111', '333'], 'next-page'],
    [503, 500, [], null]
  ])('handles a missing member returning %i', async (memberCode, code, ids, next) => {
    mocks.graphQLOrchestrator.mockResolvedValue({
      tweets: {
        success: true,
        data: {
          data: {
            user: {
              result: { timeline: { timeline: { instructions: timelineInstructions(true) } } }
            }
          }
        }
      }
    });
    mocks.buildAPITwitterStatus.mockImplementation(async (_host, tweet) => status(tweet.rest_id));
    mocks.constructTwitterThread.mockReset();
    mocks.constructTwitterThread.mockResolvedValue({ code: memberCode, status: null });

    const page = await profileStatusesForFeedAPI(
      { type: 'userId', value: '123' },
      100,
      'current-page',
      {} as TwitterBuildHost,
      true
    );

    expect(mocks.constructTwitterThread).toHaveBeenCalledExactlyOnceWith(
      '222',
      false,
      {},
      undefined
    );
    expect(page.code).toBe(code);
    expect(page.results.map(item => item.id)).toEqual(ids);
    expect(page.cursor.bottom).toBe(next);
  });
});
