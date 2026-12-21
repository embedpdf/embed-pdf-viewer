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
import {
  certificateFactsOf,
  certificateName,
  readsInFull,
  type CertificateFacts,
} from '../certificates';
import { hasRunOut, runsOutAt } from '../freshness';
import type { AdobeTrustListName } from '../names';
import type { HeldList } from '../port';
import type { TrustedIdentityRecord, TrustListFailure, TrustListRecord } from '../snapshot';
import { versionsByCheck } from '../versions';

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

/**
 * Whether this version reads all of an entry: what it carries, and its certificate in full. The
 * index reads only the parts of a certificate it sorts by, so the few entries a request selects
 * are read in full before one ends or is on a path.
 */
function understood(entry: ListedIdentity): boolean {
  let whole = readInFull.get(entry);
  if (whole === undefined) {
    whole = readsInFull(entry.der);
    readInFull.set(entry, whole);
  }
  return entry.record.notUnderstood.length === 0 && whole;
}

const readInFull = new WeakMap<ListedIdentity, boolean>();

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
 * How many certificates a path may pass through on the way from the one judged to an entry with
 * the root mark. Adobe's files hold chains of two entries without the mark at most.
 */
const MAX_STEPS = 8;

/** The port over `book`'s files that `options.lists` names. */
export function adobePort(book: AdobeBook, options: AdobePortOptions): TrustPort {
  /** The version of each file a check was answered from, for as long as the check lives. */
  const heldFor = versionsByCheck();
  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async (request: TrustRequest): Promise<TrustAnchors> => {
      const answers = await Promise.all(
        options.lists.map(async (list): Promise<TrustAnchors> => {
          const held = await heldFor(request.check, list, () => book.file(list));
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

/** What an entry allows a path through it, or ending at it, to vouch for. */
function usesOf(record: TrustedIdentityRecord): TrustUse[] {
  return record.certifiedDocuments
    ? ['signatures', 'certification', 'timestamps']
    : ['signatures', 'timestamps'];
}

/** The policy limits of an anchor, once every entry on the way to it is held to its own. */
interface PolicyLimit {
  policies: readonly string[];
  policiesOn: 'path' | 'signer';
}

/**
 * Both limits at once: a certificate must name a policy both allow, and on the whole path when
 * either asks that of the path. Stricter than either, never looser.
 */
function bothLimits(left: PolicyLimit | null, right: PolicyLimit | null): PolicyLimit | null {
  if (!left) return right;
  if (!right) return left;
  return {
    policies: left.policies.filter((policy) => right.policies.includes(policy)),
    policiesOn: left.policiesOn === 'path' || right.policiesOn === 'path' ? 'path' : 'signer',
  };
}

function limitOf(record: TrustedIdentityRecord): PolicyLimit | null {
  return record.certificatePolicies.length > 0
    ? {
        policies: record.certificatePolicies,
        policiesOn: record.nonExplicitProcessing ? 'signer' : 'path',
      }
    : null;
}

/** A certificate reached on the way up from the one judged, and the entries passed to reach it. */
interface Reached {
  facts: CertificateFacts;
  through: ReadonlySet<ListedIdentity>;
}

/**
 * The entries of `file` that could end `request`'s path, as anchors; those without the root
 * mark a path could pass through, as candidates; and a gap for each entry this version can't
 * read that could have been on the way. The way up goes from the certificate judged, issuer by
 * issuer, through the certificates the request names and the file's entries, and stops at an
 * entry with the root mark. An anchor is held to the limits of every entry on the way to it.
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

  const target = await certificateFactsOf(request.certificate).catch(() => null);
  if (!target) return { anchors: [], missing };
  const carried = (
    await Promise.all(request.candidates.map((der) => certificateFactsOf(der).catch(() => null)))
  ).filter((facts): facts is CertificateFacts => facts !== null);

  /**
   * Each entry that ends a path, with every entry passed on any way to it: a path the document's
   * own certificates make past a listed one is held to that entry all the same.
   */
  const ends = new Map<ListedIdentity, Set<ListedIdentity>>();
  const passed = new Set<ListedIdentity>();
  const unread = new Set<ListedIdentity>();
  const issuersOf = (facts: CertificateFacts) => {
    const named = (entry: { facts: CertificateFacts }) =>
      entry.facts.subject === facts.issuer ||
      (facts.authorityKeyIdentifier !== null &&
        entry.facts.keyIdentifier === facts.authorityKeyIdentifier);
    const listed = new Set([
      ...(index.bySubject.get(facts.issuer) ?? []),
      ...(facts.authorityKeyIdentifier
        ? (index.byKeyIdentifier.get(facts.authorityKeyIdentifier) ?? [])
        : []),
    ]);
    return {
      listed,
      carried: carried.filter((other) => other !== facts && named({ facts: other })),
    };
  };
  const end = (entry: ListedIdentity, through: ReadonlySet<ListedIdentity>) => {
    const all = ends.get(entry) ?? new Set<ListedIdentity>();
    for (const passedEntry of through) all.add(passedEntry);
    ends.set(entry, all);
  };

  // The certificate judged, when the file lists it, ends its own path.
  for (const entry of index.byBytes.get(toHex(request.certificate)) ?? []) {
    if (!understood(entry)) unread.add(entry);
    else if (entry.record.root) end(entry, new Set());
  }
  let frontier: Reached[] = [{ facts: target, through: new Set() }];
  const visited = new Set<string>();
  for (let step = 0; step <= MAX_STEPS && frontier.length > 0; step++) {
    const next: Reached[] = [];
    for (const { facts, through } of frontier) {
      const { listed, carried: carriers } = issuersOf(facts);
      for (const entry of listed) {
        if (through.has(entry)) continue;
        if (!understood(entry)) {
          unread.add(entry);
        } else if (entry.record.root) {
          end(entry, through);
        } else {
          passed.add(entry);
          next.push({ facts: entry.facts, through: new Set([...through, entry]) });
        }
      }
      for (const other of carriers) next.push({ facts: other, through });
    }
    frontier = next.filter((reached) => {
      const key = `${reached.facts.subject}|${reached.facts.publicKey}|${[...reached.through]
        .map((entry) => toHex(entry.der))
        .sort()
        .join(',')}`;
      if (visited.has(key)) return false;
      visited.add(key);
      return true;
    });
  }

  const anchors: TrustAnchor[] = [];
  for (const [entry, through] of ends) {
    const entries = [entry, ...through];
    const uses = usesOf(entry.record).filter((use) =>
      entries.every((each) => usesOf(each.record).includes(use)),
    );
    const limit = entries.reduce<PolicyLimit | null>(
      (held, each) => bothLimits(held, limitOf(each.record)),
      null,
    );
    anchors.push({
      certificate: entry.der,
      uses,
      source: entrySource(file, entry.record, certificateName(entry.der), publisherChecked),
      ...(limit ? limit : {}),
    });
  }
  for (const entry of unread) {
    missing.push({
      source: entrySource(file, entry.record, certificateName(entry.der), publisherChecked),
      reason: 'not-understood',
      detail:
        entry.record.notUnderstood.length > 0
          ? `the entry carries ${entry.record.notUnderstood.join(', ')}, which this version doesn't read`
          : `this version can't read all of the entry's certificate`,
    });
  }
  const candidates = [...passed].map((entry) => entry.der);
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
    kind: 'trust-list',
    name: ADOBE_LIST_NAMES[list as AdobeTrustListName] ?? list,
    list,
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
