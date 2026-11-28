import type { APITwitterStatus } from '../../types/api-schemas.js';
import type { GroupedTimelineEntry } from './search.js';

/** Fetch only collapsed thread members, once per page, with bounded concurrency. */
export async function fetchMissingThreadStatuses(
  entries: GroupedTimelineEntry[],
  load: (id: string) => Promise<APITwitterStatus | null>
): Promise<Map<string, APITwitterStatus>> {
  const present = new Set(
    entries.flatMap(e =>
      (e.kind === 'thread' ? e.statuses : [e.status]).map(s => s.rest_id ?? s.legacy?.id_str)
    )
  );
  return fetchMissingStatuses(
    entries.flatMap(e => (e.kind === 'thread' ? (e.all_status_ids ?? []) : [])),
    present,
    load
  );
}

export async function fetchMissingStatuses(
  ids: string[],
  present: Set<string>,
  load: (id: string) => Promise<APITwitterStatus | null>
): Promise<Map<string, APITwitterStatus>> {
  const missing = [...new Set(ids)].filter(id => !present.has(id));
  const fetched = new Map<string, APITwitterStatus>();
  // Complete every advertised member; failures propagate so refresh can retry.
  for (let offset = 0; offset < missing.length; offset += 3) {
    await Promise.all(
      missing.slice(offset, offset + 3).map(async id => {
        const status = await load(id);
        if (status && status.id === id) fetched.set(id, status);
      })
    );
  }
  return fetched;
}

export function mergeThreadStatuses(
  statuses: APITwitterStatus[],
  ids: string[],
  fetched: Map<string, APITwitterStatus>
): APITwitterStatus[] {
  const byId = new Map(statuses.map(s => [s.id, s]));
  for (const id of ids) {
    if (!byId.has(id) && fetched.has(id)) byId.set(id, fetched.get(id)!);
  }
  const orderedIds = [...new Set([...ids, ...byId.keys()])];
  return orderedIds.flatMap(id => (byId.has(id) ? [byId.get(id)!] : []));
}
