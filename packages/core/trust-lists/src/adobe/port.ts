/**
 * A `TrustPort` over Adobe's files. A request names a certificate; the port answers with every
 * entry of either file a path from it could pass or end at: those with Adobe's root mark as
 * anchors, the others as candidates and restrictions. Never with every entry a file holds.
 */
import type {
  TrustAnchor,
  TrustAnchors,
  TrustPort,
  TrustRequest,
  TrustRestriction,
  TrustSource,
  TrustSourceGap,
  TrustUse,
} from '@embedpdf/core-signature';

import { fromBase64 } from '../bytes';
import {
  certificateFactsOf,
  certificateName,
  readsInFull,
  type CertificateFacts,
} from '../certificates';
import { validityProblem } from '../certificates';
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

/** A file's entries, by what a path finds an issuer by, and by what it lists. */
interface IdentityIndex {
  /** By the loose key of the subject's name. */
  byName: Map<string, ListedIdentity[]>;
  /** By the key's own bits. */
  byKey: Map<string, ListedIdentity[]>;
  /** Entries whose certificate can't be read: any signer's path could have ended at one. */
  unreadable: TrustedIdentityRecord[];
}

/** Each file's index, by its entries: a record refreshed with the same bytes shares them. */
const indexes = new WeakMap<readonly TrustedIdentityRecord[], Promise<IdentityIndex>>();

/**
 * How many certificates and entries one request may have the port look at: each certificate at
 * hand, and each entry a lookup on the way up finds. The way up looks each thing up once, so it
 * stays far below this for any signature; past it, the files vouch for nothing in the request.
 */
const MAX_WORK = 50_000;

/** The port over `book`'s files that `options.lists` names. */
export function adobePort(book: AdobeBook, options: AdobePortOptions): TrustPort {
  /** The version of each file a check was answered from, for as long as the check lives. */
  const heldFor = versionsByCheck();
  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async (request: TrustRequest): Promise<TrustAnchors> => {
      const held = await Promise.all(
        options.lists.map((list) => heldFor(request.check, list, () => book.file(list))),
      );
      const missing: TrustSourceGap[] = [];
      const files: TrustListRecord[] = [];
      for (const version of held) {
        if (version.failure) {
          missing.push(fileGapOf(version.failure));
          continue;
        }
        const file = version.record;
        // A file is used only while the certificate that signed it is valid, also one held since.
        const signer = validityProblem(file.publisher);
        if (hasRunOut(file, options.maxAgeSeconds)) {
          missing.push(outOfDate(file, options.maxAgeSeconds));
        } else if (signer) {
          missing.push({
            source: fileSource(file.list),
            reason: 'not-authentic',
            detail: `the certificate that signed this file ${signer}`,
          });
        } else files.push(file);
      }
      if (files.length === 0) return { anchors: [], missing };
      const answer = await answerFrom(request, files, book.publisherChecked);
      return { ...answer, missing: [...missing, ...answer.missing] };
    },
  };
}

/** What an entry allows a path through it, or ending at it, to vouch for. */
function usesOf(record: TrustedIdentityRecord): TrustUse[] {
  return record.certifiedDocuments
    ? ['signatures', 'certification', 'timestamps']
    : ['signatures', 'timestamps'];
}

/** The policies an entry holds a path through it, or ending at it, to: none when it names none. */
function limitOf(record: TrustedIdentityRecord): Pick<TrustRestriction, 'policies' | 'policiesOn'> {
  return record.certificatePolicies.length > 0
    ? {
        policies: record.certificatePolicies,
        policiesOn: record.nonExplicitProcessing ? 'signer' : 'path',
      }
    : {};
}

/** How an entry is looked up: by a key, or by an issuer's loose name. */
type Lookup = 'byKey' | 'byName';

/** An entry a request reached, and the file that lists it. */
interface Reached {
  entry: ListedIdentity;
  file: TrustListRecord;
}

/**
 * The entries of `files` a path from `request`'s certificate could pass or end at: those with
 * the root mark as anchors, the others as candidates and as restrictions, each with its own
 * limits; and a gap for each entry this version can't read that a path could have passed.
 *
 * The way up starts at every certificate at hand and looks each one up in both files, by its
 * key and by its issuer's loose name, which is how a path finds an issuer, and goes on from each
 * entry it finds, past one with the root mark too. A certificate a path passes is then held to every
 * listing of its key, whichever file and name it has. Each lookup is made once, so the way up
 * takes as long as the certificates and entries it finds.
 *
 * The files vouch for nothing in the request, with a gap, when the way up looks at more than
 * {@link MAX_WORK} things, when a certificate at hand can be read on a path but not here, and
 * when an entry this version can't read lists the key of one a path may pass.
 */
async function answerFrom(
  request: TrustRequest,
  files: readonly TrustListRecord[],
  publisherChecked: boolean,
): Promise<TrustAnchors> {
  const indexed = await Promise.all(
    files.map(async (file) => ({ file, index: await indexOf(file) })),
  );
  const missing: TrustSourceGap[] = indexed.flatMap(({ file, index }) =>
    index.unreadable.map((record) => ({
      source: entrySource(file, record, 'a certificate that cannot be read', publisherChecked),
      reason: 'not-understood' as const,
      detail: `an entry holds a certificate this version can't read, which could have vouched for any signer`,
    })),
  );
  const vouchesForNothing = (detail: string): TrustAnchors => ({
    anchors: [],
    missing: [
      ...missing,
      ...files.map((file) => ({
        source: fileSource(file.list),
        reason: 'other' as const,
        detail,
      })),
    ],
  });

  let work = 1 + request.candidates.length;
  if (work > MAX_WORK) {
    return vouchesForNothing(
      `the signature and its document carry ${request.candidates.length} certificates, more than this version looks up`,
    );
  }
  const target = await certificateFactsOf(request.certificate).catch(() => null);
  if (!target) return { anchors: [], missing };
  const carried = await Promise.all(
    request.candidates.map((der) => certificateFactsOf(der).catch(() => null)),
  );
  const unlooked = request.candidates.find((der, at) => !carried[at] && readsInFull(der));
  if (unlooked) {
    return vouchesForNothing(
      `the signature or its document carries "${certificateName(unlooked)}", which a path could pass but this version can't look up`,
    );
  }
  const atHand = [target, ...carried.filter((facts): facts is CertificateFacts => facts !== null)];

  const reached = new Map<ListedIdentity, TrustListRecord>();
  const unread: Reached[] = [];
  const followed = new Set<string>();
  const queue = [...atHand];
  for (let next = 0; next < queue.length; next++) {
    const facts = queue[next]!;
    const lookups: [Lookup, string][] = [
      ['byKey', facts.keyBits],
      ['byName', facts.looseIssuer],
    ];
    for (const [by, value] of lookups) {
      if (followed.has(`${by}:${value}`)) continue;
      followed.add(`${by}:${value}`);
      for (const { file, index } of indexed) {
        for (const entry of index[by].get(value) ?? []) {
          work++;
          if (reached.has(entry)) continue;
          reached.set(entry, file);
          if (understood(entry)) queue.push(entry.facts);
          else unread.push({ entry, file });
        }
      }
    }
    work++;
    if (work > MAX_WORK) {
      return vouchesForNothing(
        `a path from the signature could pass more certificates than this version looks up`,
      );
    }
  }

  const unreadGaps = unread.map(({ entry, file }) => ({
    source: entrySource(file, entry.record, certificateName(entry.der), publisherChecked),
    reason: 'not-understood' as const,
    detail:
      entry.record.notUnderstood.length > 0
        ? `the entry carries ${entry.record.notUnderstood.join(', ')}, which this version doesn't read`
        : `this version can't read all of the entry's certificate`,
  }));
  // A path may pass any certificate at hand and any entry the answer names: an entry this
  // version can't read for one of their keys holds limits it can't apply.
  const keysOnTheWay = new Set(queue.map((facts) => facts.keyBits));
  if (unread.some(({ entry }) => keysOnTheWay.has(entry.facts.keyBits))) {
    return { anchors: [], missing: [...missing, ...unreadGaps] };
  }

  const anchors: TrustAnchor[] = [];
  const restrictions: TrustRestriction[] = [];
  const candidates: Uint8Array[] = [];
  for (const [entry, file] of reached) {
    if (!understood(entry)) continue;
    const listing = {
      certificate: entry.der,
      uses: usesOf(entry.record),
      source: entrySource(file, entry.record, certificateName(entry.der), publisherChecked),
      ...limitOf(entry.record),
    };
    if (entry.record.root) anchors.push(listing);
    else {
      restrictions.push(listing);
      candidates.push(entry.der);
    }
  }
  return {
    anchors,
    missing: [...missing, ...unreadGaps],
    ...(candidates.length > 0 ? { candidates } : {}),
    ...(restrictions.length > 0 ? { restrictions } : {}),
  };
}

/** Every entry of `file`, by name and by key. */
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
    byName: new Map(),
    byKey: new Map(),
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
    add(index.byName, facts.looseSubject, entry);
    add(index.byKey, facts.keyBits, entry);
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
