import { describe, expect, it, vi } from 'vitest';
import { processGroupedTimelineInstructions } from '@fxembed/atmosphere/providers/twitter/search';
import {
  fetchMissingThreadStatuses,
  mergeThreadStatuses
} from '@fxembed/atmosphere/providers/twitter/completeThreads';
import type { APITwitterStatus } from '@fxembed/atmosphere/types/api-schemas';

const status = (id: string) => ({ id, type: 'status' }) as APITwitterStatus;
function thread(snake: boolean) {
  return processGroupedTimelineInstructions([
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
        }
      ]
    }
  ] as unknown as TimelineInstruction[]).entries;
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
