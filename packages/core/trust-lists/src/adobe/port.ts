/**
 * A `TrustPort` over Adobe's files. A request names a certificate; the port answers with the
 * entries that could end its path, and names as candidates the entries without Adobe's root mark
 * that a path may pass through on the way to one. Never with every entry a file holds.
 */
import type {
  TrustAnchor,
  TrustAnchors,
  TrustPort,
  TrustRequest,
  TrustSource,
  TrustSourceGap,
  TrustUse,
} from '@embedpdf/core-signature';

import { fromBase64, toHex } from '../bytes';
import { certificateFactsOf, certificateName, type CertificateFacts } from '../certificates';
import { hasRunOut, runsOutAt } from '../freshness';
import type { AdobeTrustListName } from '../names';
import type { HeldList } from '../port';
import type { TrustedIdentityRecord, TrustListFailure, TrustListRecord } from '../snapshot';

/** What a gap or a verdict calls each file. */
export const ADOBE_LIST_NAMES: Readonly<Record<AdobeTrustListName, string>> = {
  'adobe/approved': 'Adobe Approved Trust List',
  'adobe/eu': 'Adobe EU Trusted Lists',
};

/** Where a port gets Adobe's files from, each one as fresh as its own schedule says. */
export interface AdobeBook {
  /** Whether this code checked each file's signature itself. */
  readonly publisherChecked: boolean;
  file(list: AdobeTrustListName): Promise<HeldList>;
}

export interface AdobePortOptions {
  lists: readonly AdobeTrustListName[];
  /** How long after Adobe signed it a file counts, in seconds. */
  maxAgeSeconds: number;
}

/** An entry whose certificate could be read. */
interface ListedIdentity {
  der: Uint8Array;
  facts: CertificateFacts;
  record: TrustedIdentityRecord;
}

interface IdentityIndex {
  bySubject: Map<string, ListedIdentity[]>;
  byKeyIdentifier: Map<string, ListedIdentity[]>;
  byBytes: Map<string, ListedIdentity[]>;
  /** Entries whose certificate can't be read: any signer's path could have ended at one. */
  unreadable: TrustedIdentityRecord[];
}

/** Each file's index, by its entries: a record refreshed with the same bytes shares them. */
const indexes = new WeakMap<readonly TrustedIdentityRecord[], Promise<IdentityIndex>>();

/**
 * How many entries without the root mark a path may pass through, one after another, on the
 * way to one with it. Adobe's files hold chains of two at most.
 */
const MAX_STEPS = 8;

/** The port over `book`'s files that `options.lists` names. */
export function adobePort(book: AdobeBook, options: AdobePortOptions): TrustPort {
  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async (request: TrustRequest): Promise<TrustAnchors> => {
      const answers = await Promise.all(
        options.lists.map(async (list): Promise<TrustAnchors> => {
          const held = await book.file(list);
          if (held.failure) return { anchors: [], missing: [fileGapOf(held.failure)] };
          if (hasRunOut(held.record, options.maxAgeSeconds)) {
            return { anchors: [], missing: [outOfDate(held.record, options.maxAgeSeconds)] };
          }
          return answerFrom(request, held.record, book.publisherChecked);
        }),
      );
      const candidates = answers.flatMap((answer) => answer.candidates ?? []);
      return {
        anchors: answers.flatMap((answer) => answer.anchors),
        missing: answers.flatMap((answer) => answer.missing),
        ...(candidates.length > 0 ? { candidates } : {}),
      };
    },
  };
}

/** The uses an entry with the root mark vouches for. */
function usesOf(record: TrustedIdentityRecord): TrustUse[] {
  return record.certifiedDocuments
    ? ['signatures', 'certification', 'timestamps']
    : ['signatures', 'timestamps'];
}

/**
 * The entries of `file` that could end `request`'s path, as anchors; those without the root
 * mark a path could pass through, as candidates; and a gap for each entry this version can't
 * read that could have been on the way.
 */
async function answerFrom(
  request: TrustRequest,
  file: TrustListRecord,
  publisherChecked: boolean,
): Promise<TrustAnchors> {
  const index = await indexOf(file);
  const missing: TrustSourceGap[] = index.unreadable.map((record) => ({
    source: entrySource(file, record, 'a certificate that cannot be read', publisherChecked),
    reason: 'not-understood',
    detail: `an entry holds a certificate this version can't read, which could have vouched for any signer`,
  }));

  const selected = new Set<ListedIdentity>();
  const known = await Promise.all(
    [request.certificate, ...request.candidates].map((der) =>
      certificateFactsOf(der).catch(() => null),
    ),
  );
  for (const der of [request.certificate, ...request.candidates]) {
    for (const entry of index.byBytes.get(toHex(der)) ?? []) selected.add(entry);
  }
  // From the certificates the request knows, up through the entries a path passes through: an
  // entry with the root mark ends a path, and one this version can't read ends the search.
  let reached = known.filter((facts): facts is CertificateFacts => facts !== null);
  for (let step = 0; step <= MAX_STEPS && reached.length > 0; step++) {
    const next: CertificateFacts[] = [];
    for (const facts of reached) {
      const issuers = [
        ...(index.bySubject.get(facts.issuer) ?? []),
        ...(facts.authorityKeyIdentifier
          ? (index.byKeyIdentifier.get(facts.authorityKeyIdentifier) ?? [])
          : []),
      ];
      for (const entry of issuers) {
        if (selected.has(entry)) continue;
        selected.add(entry);
        if (!entry.record.root && entry.record.notUnderstood.length === 0) next.push(entry.facts);
      }
    }
    reached = next;
  }

  const anchors: TrustAnchor[] = [];
  const candidates: Uint8Array[] = [];
  for (const entry of selected) {
    const holder = certificateName(entry.der);
    if (entry.record.notUnderstood.length > 0) {
      missing.push({
        source: entrySource(file, entry.record, holder, publisherChecked),
        reason: 'not-understood',
        detail: `the entry carries ${entry.record.notUnderstood.join(', ')}, which this version doesn't read`,
      });
    } else if (!entry.record.root) {
      candidates.push(entry.der);
    } else {
      const policies = entry.record.certificatePolicies;
      anchors.push({
        certificate: entry.der,
        uses: usesOf(entry.record),
        source: entrySource(file, entry.record, holder, publisherChecked),
        ...(policies.length > 0
          ? { policies, policiesOn: entry.record.nonExplicitProcessing ? 'signer' : 'path' }
          : {}),
      });
    }
  }
  return { anchors, missing, ...(candidates.length > 0 ? { candidates } : {}) };
}

/** Every entry of `file`, by subject, key identifier and bytes. */
function indexOf(file: TrustListRecord): Promise<IdentityIndex> {
  let index = indexes.get(file.identities);
  if (!index) {
    index = buildIndex(file.identities);
    indexes.set(file.identities, index);
  }
  return index;
}

async function buildIndex(identities: readonly TrustedIdentityRecord[]): Promise<IdentityIndex> {
  const index: IdentityIndex = {
    bySubject: new Map(),
    byKeyIdentifier: new Map(),
    byBytes: new Map(),
    unreadable: [],
  };
  const add = (map: Map<string, ListedIdentity[]>, key: string, entry: ListedIdentity) => {
    const entries = map.get(key);
    if (entries) entries.push(entry);
    else map.set(key, [entry]);
  };
  for (const record of identities) {
    let der: Uint8Array | null = null;
    try {
      der = fromBase64(record.certificate);
    } catch {
      // Read below as a certificate that can't be read.
    }
    const facts = der && der.length > 0 ? await certificateFactsOf(der).catch(() => null) : null;
    if (!der || !facts) {
      index.unreadable.push(record);
      continue;
    }
    const entry: ListedIdentity = { der, facts, record };
    add(index.bySubject, facts.subject, entry);
    add(index.byKeyIdentifier, facts.keyIdentifier, entry);
    add(index.byBytes, toHex(der), entry);
  }
  return index;
}

function entrySource(
  file: TrustListRecord,
  record: TrustedIdentityRecord,
  holder: string,
  publisherChecked: boolean,
): TrustSource {
  const list = file.list as AdobeTrustListName;
  const dated = { publisherChecked, issuedAt: file.issuedAt, refreshedAt: file.refreshedAt };
  if (list === 'adobe/eu') {
    const country = record.country;
    return {
      kind: 'adobe-eu',
      name: `${holder} (${ADOBE_LIST_NAMES[list]}${country ? `, ${country}` : ''})`,
      country,
      ...dated,
    };
  }
  return { kind: 'adobe-approved', name: `${holder} (${ADOBE_LIST_NAMES[list]})`, ...dated };
}

/** The source a gap about a whole file names. */
export function fileSource(list: string): TrustSource {
  return {
    kind: 'other',
    name: ADOBE_LIST_NAMES[list as AdobeTrustListName] ?? list,
  };
}

function fileGapOf(failure: TrustListFailure): TrustSourceGap {
  return { source: fileSource(failure.list), reason: failure.reason, detail: failure.detail };
}

function outOfDate(file: TrustListRecord, maxAgeSeconds: number): TrustSourceGap {
  return {
    source: fileSource(file.list),
    reason: 'out-of-date',
    detail: `the file Adobe signed at ${file.issuedAt} counted until ${runsOutAt(file, maxAgeSeconds)}, and no newer one could be fetched`,
  };
}
