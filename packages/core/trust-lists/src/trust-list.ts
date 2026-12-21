/**
 * A port over lists a server already checked and handed over as data. This code checks no
 * signature here: the server that serves a snapshot vouches for it, and the verdict says so
 * (`publisherChecked: false`).
 */
import { combineTrust, type TrustPort } from '@embedpdf/core-signature';

import { ADOBE_MAX_AGE_SECONDS, DAY_SECONDS, isDue, isOlderList, messageOf } from './freshness';
import { isAdobeList, LIST_OF_LISTS, type AdobeTrustListName } from './names';
import { listPort, type HeldList, type TrustListOptions } from './port';
import type {
  TrustListFailure,
  TrustListRecord,
  TrustListSnapshot,
  TrustServiceRecord,
} from './snapshot';

/** Gets the snapshot that holds a list, by the list's name. */
export type TrustListLoader = (list: string) => Promise<TrustListSnapshot>;

export interface TrustListSnapshotOptions extends TrustListOptions {
  /**
   * The lists it answers from: `'eu/list-of-lists'`, the EU's, with the countries each check
   * needs, and Adobe's files, `'adobe/approved'` and `'adobe/eu'`. Default: the EU's.
   */
  lists?: readonly (typeof LIST_OF_LISTS | AdobeTrustListName)[];
  /** How long after Adobe signed it one of Adobe's files counts, in seconds. Default 30 days. */
  maxAgeSeconds?: number;
}

/**
 * A `TrustPort` over `source`: a snapshot, or a function that returns the snapshot holding a
 * list by its name (`'eu/list-of-lists'`, `'eu/DE'`, `'adobe/approved'`), asked again every
 * `refreshSeconds`.
 */
export function trustList(
  source: TrustListSnapshot | TrustListLoader,
  options: TrustListSnapshotOptions = {},
): TrustPort {
  const maxAgeSeconds = options.maxAgeSeconds ?? ADOBE_MAX_AGE_SECONDS;
  const held =
    typeof source === 'function'
      ? loaderBook(source, options.refreshSeconds ?? DAY_SECONDS, maxAgeSeconds)
      : snapshotBook(readSnapshot(source));
  const lists = options.lists ?? [LIST_OF_LISTS];
  const ports: TrustPort[] = [];
  if (lists.includes(LIST_OF_LISTS)) {
    ports.push(
      listPort(
        {
          publisherChecked: false,
          listOfLists: () => held(LIST_OF_LISTS),
          territory: (territory) => held(`eu/${territory}`),
        },
        options,
      ),
    );
  }
  const adobe = lists.filter(isAdobeList);
  if (adobe.length > 0) ports.push(adobeFrom(held, adobe, maxAgeSeconds));
  return ports.length === 1 ? ports[0]! : combineTrust(...ports);
}

/** A port over Adobe's files in snapshots, whose code loads on the first check. */
function adobeFrom(
  held: (list: string) => Promise<HeldList>,
  lists: readonly AdobeTrustListName[],
  maxAgeSeconds: number,
): TrustPort {
  let port: Promise<TrustPort> | null = null;
  const load = () =>
    (port ??= import('./adobe/port').then(({ adobePort }) =>
      adobePort({ publisherChecked: false, file: held }, { lists, maxAgeSeconds }),
    ));
  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async (request) => (await load()).trustAnchors!(request),
  };
}

function snapshotBook(snapshot: TrustListSnapshot): (list: string) => Promise<HeldList> {
  return async (list) => {
    const record = snapshot.lists.find((candidate) => candidate.list === list);
    if (record) return { record, failure: null };
    const failure = snapshot.failed.find((candidate) => candidate.list === list);
    return {
      record: null,
      failure: failure ?? { list, reason: 'not-loaded', detail: 'the snapshot holds no such list' },
    };
  };
}

function loaderBook(
  loader: TrustListLoader,
  refreshSeconds: number,
  maxAgeSeconds: number,
): (list: string) => Promise<HeldList> {
  const lists = new Map<
    string,
    { held: HeldList | null; askedAt: number; pending: Promise<HeldList> | null }
  >();

  const get = (list: string): Promise<HeldList> => {
    let state = lists.get(list);
    if (!state) {
      state = { held: null, askedAt: 0, pending: null };
      lists.set(list, state);
    }
    const current = state;
    if (current.held && !isDue(current.held, current.askedAt, refreshSeconds, maxAgeSeconds)) {
      return Promise.resolve(current.held);
    }
    current.pending ??= (async (): Promise<HeldList> => {
      current.askedAt = Date.now();
      let fetched: HeldList;
      try {
        const snapshot = readSnapshot(await loader(list));
        const record = snapshot.lists.find((candidate) => candidate.list === list);
        const failure = snapshot.failed.find((candidate) => candidate.list === list);
        fetched = record
          ? { record, failure: null }
          : {
              record: null,
              failure: failure ?? {
                list,
                reason: 'not-loaded',
                detail: 'the snapshot holds no such list',
              },
            };
      } catch (error) {
        fetched = {
          record: null,
          failure: { list, reason: 'not-loaded', detail: messageOf(error) },
        };
      }
      // The last good list is never given up for a failure, nor for an older list.
      const held = current.held;
      if (held?.record && (!fetched.record || isOlderList(fetched.record, held.record)))
        return held;
      return fetched;
    })().then((held) => {
      current.held = held;
      current.pending = null;
      return held;
    });
    return current.pending;
  };

  return get;
}

/**
 * `value` as a snapshot, with every time in it in one form. Throws for a value that isn't one,
 * or one of a version this code doesn't know.
 */
export function readSnapshot(value: unknown): TrustListSnapshot {
  const snapshot = value as Partial<TrustListSnapshot> | null;
  if (!snapshot || typeof snapshot !== 'object') throw new TypeError('a snapshot is an object');
  if (snapshot.version !== 1) {
    throw new TypeError(`a snapshot of version ${String(snapshot.version)} can't be read`);
  }
  if (!Array.isArray(snapshot.lists)) throw new TypeError('a snapshot has `lists`');
  const failed = snapshot.failed ?? [];
  if (!Array.isArray(failed)) throw new TypeError('`failed` is a list');
  return {
    version: 1,
    lists: snapshot.lists.map(recordOf),
    failed: failed.map((failure: TrustListFailure) => {
      if (typeof failure?.list !== 'string') throw new TypeError('a failure names its list');
      return { list: failure.list, reason: failure.reason, detail: failure.detail ?? null };
    }),
  };
}

function recordOf(record: TrustListRecord): TrustListRecord {
  if (!record || typeof record.list !== 'string' || !Array.isArray(record.services)) {
    throw new TypeError('a list record has a `list` and `services`');
  }
  return {
    ...record,
    issuedAt: timeOf(record.issuedAt),
    nextUpdate: record.nextUpdate === null ? null : timeOf(record.nextUpdate),
    refreshedAt: timeOf(record.refreshedAt),
    publisher: {
      ...record.publisher,
      notBefore: timeOf(record.publisher?.notBefore),
      notAfter: timeOf(record.publisher?.notAfter),
    },
    pointers: record.pointers ?? [],
    schemeInformationUris: record.schemeInformationUris ?? [],
    identities: (record.identities ?? []).map((identity) => ({
      ...identity,
      certificatePolicies: identity.certificatePolicies ?? [],
      country: identity.country ?? null,
      notUnderstood: identity.notUnderstood ?? [],
    })),
    services: record.services.map((service: TrustServiceRecord) => ({
      ...service,
      records: service.records.map((status) => ({
        ...status,
        from: timeOf(status.from),
        expiredCertsRevocationInfo:
          status.expiredCertsRevocationInfo === null
            ? null
            : timeOf(status.expiredCertsRevocationInfo),
        notUnderstood: status.notUnderstood ?? [],
      })),
    })),
  };
}

function timeOf(text: string): string {
  const time = typeof text === 'string' ? Date.parse(text) : NaN;
  if (Number.isNaN(time)) throw new TypeError(`"${String(text)}" is not a time`);
  return new Date(time).toISOString();
}
