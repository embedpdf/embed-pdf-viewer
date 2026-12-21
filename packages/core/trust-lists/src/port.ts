/**
 * A `TrustPort` over the European Union's lists. A request names a certificate and what it is
 * judged for; the port loads the one national list the EU's procedure picks for it, and answers
 * with the few anchors whose name or key could end that certificate's path, never with every
 * service a list holds. Every request of one check is answered from the same version of each
 * list.
 */
import type {
  QualificationAnswer,
  QualificationRequest,
  TrustAnchor,
  TrustAnchors,
  TrustPort,
  TrustRequest,
  TrustSource,
  TrustSourceGap,
} from '@embedpdf/core-signature';

import { fromBase64, sha256Of, toHex } from './bytes';
import {
  certificateFactsOf,
  readsInFull,
  validityProblem,
  type CertificateFacts,
} from './certificates';
import {
  couldVouchFor,
  countingRecords,
  misorderedRecord,
  unreadRecords,
  type Period,
} from './eu-rules';
import { LIST_OF_LISTS, territoryOf, territoryPointers } from './names';
import type {
  LocalizedText,
  TrustListFailure,
  TrustListPointer,
  TrustListRecord,
  TrustServiceRecord,
  TrustServiceStatusRecord,
} from './snapshot';

/** What the options of every list port share. */
export interface TrustListOptions {
  /**
   * Which national lists are loaded: `'needed'`, the lists each check needs when it needs
   * them; a list of territories, those on the first check and nothing else; or `'all'`.
   * Default `'needed'`.
   */
  countries?: 'needed' | 'all' | readonly string[];
  /** How often a kept list is checked for a newer one, in seconds. Default 86400. */
  refreshSeconds?: number;
  /**
   * Keep a national list past its next update for a time a trusted timestamp proves
   * (`atKind: 'timestamp'`) before that update. Never the list of lists. Default `false`.
   */
  outOfDateAllowed?: boolean;
}

/** A list as a port holds it: its record, or why there is none. */
export type HeldList =
  | { record: TrustListRecord; failure: null }
  | { record: null; failure: TrustListFailure };

/** Where a port gets its lists from, each one as fresh as its own schedule says. */
export interface ListBook {
  /** Whether this code checked each list's signature itself. */
  readonly publisherChecked: boolean;
  listOfLists(): Promise<HeldList>;
  /** `territory`'s list, which `listOfLists` names. */
  territory(territory: string, listOfLists: TrustListRecord): Promise<HeldList>;
}

/** A certificate a list gives for a service. */
export interface ListedCertificate {
  der: Uint8Array;
  base64: string;
  facts: CertificateFacts;
  service: TrustServiceRecord;
}

export interface ListIndex {
  bySubject: Map<string, ListedCertificate[]>;
  byKeyIdentifier: Map<string, ListedCertificate[]>;
  byBytes: Map<string, ListedCertificate[]>;
  /** The services holding a certificate this version can't read, which could be anyone's issuer. */
  unreadable: TrustServiceRecord[];
}

/** Each list's index, by its services: a record refreshed with the same bytes shares them. */
const indexes = new WeakMap<readonly TrustServiceRecord[], Promise<ListIndex>>();

/** The SHA-256 (hex) of each certificate a pointer allows to sign its list. */
const allowedSigners = new WeakMap<TrustListPointer, Promise<Set<string>>>();

/**
 * Whether `listOfLists` names the certificate that signed `list` among those allowed to sign it.
 * A list is used only while it does: the list of lists may since have dropped that certificate.
 */
export async function signerNamed(
  listOfLists: Pick<TrustListRecord, 'pointers'>,
  list: TrustListRecord,
): Promise<boolean> {
  const pointer = listOfLists.pointers.find((candidate) => candidate.list === list.list);
  if (!pointer) return false;
  let digests = allowedSigners.get(pointer);
  if (!digests) {
    digests = Promise.all(pointer.signers.map((signer) => sha256Of(fromBase64(signer)))).then(
      (found) => new Set(found),
    );
    allowedSigners.set(pointer, digests);
  }
  return (await digests).has(list.publisher.sha256);
}

/** The port over `book`. */
export function listPort(book: ListBook, options: TrustListOptions = {}): TrustPort {
  const countries = options.countries ?? 'needed';
  const allowedTerritories = Array.isArray(countries)
    ? new Set(countries.map((country) => territoryOf(country)))
    : null;
  let preloaded = false;
  /** The version of each list a check was answered from, by list name, for as long as it lives. */
  const versions = new WeakMap<object, Map<string, Promise<HeldList>>>();
  const heldFor = (check: object, list: string, load: () => Promise<HeldList>) => {
    let held = versions.get(check);
    if (!held) {
      held = new Map();
      versions.set(check, held);
    }
    let version = held.get(list);
    if (!version) {
      version = load();
      held.set(list, version);
    }
    return version;
  };

  /** Start loading every list the options name up front, without waiting for any. */
  const preload = (listOfLists: TrustListRecord) => {
    if (preloaded || countries === 'needed') return;
    preloaded = true;
    for (const pointer of listOfLists.pointers) {
      if (pointer.list === LIST_OF_LISTS) continue;
      if (allowedTerritories && !allowedTerritories.has(pointer.territory)) continue;
      void book.territory(pointer.territory, listOfLists).catch(() => undefined);
    }
  };

  /**
   * The national list the EU's procedure picks for `request`: the issuer's country for a signer,
   * the authority's own for a timestamp. `list` is null when there is none to use, and `missing`
   * then says why, or is empty when no list could matter.
   */
  const listFor = async (request: TrustRequest): Promise<ListFor> => {
    const facts = await certificateFactsOf(request.certificate);
    const none = (missing: TrustSourceGap[]): ListFor => ({
      facts,
      list: null,
      missing,
      clip: null,
    });
    const country = request.use === 'signatures' ? facts.issuerCountry : facts.subjectCountry;
    if (country === null) return none([]);
    const territory = territoryOf(country);

    const held = await heldFor(request.check, LIST_OF_LISTS, () => book.listOfLists());
    if (held.failure) return none([gapOf(held.failure)]);
    const listOfLists = held.record;
    if (isPast(listOfLists.nextUpdate)) return none([outOfDate(listOfLists)]);
    // A list is used only while the certificate that signed it is valid, also one held since.
    const listOfListsSigner = validityProblem(listOfLists.publisher);
    if (listOfListsSigner) return none([signerGap(listOfLists, listOfListsSigner)]);
    preload(listOfLists);
    const [pointer, ...more] = territoryPointers(listOfLists, territory);
    // No list for this country: nothing on the EU's lists could matter here.
    if (!pointer) return none([]);
    if (more.length > 0) {
      return none([
        {
          source: listSource(pointer.list),
          reason: 'not-understood',
          detail: `the list of lists names two lists for ${territory}`,
        },
      ]);
    }
    if (allowedTerritories && !allowedTerritories.has(territory)) {
      return none([
        {
          source: listSource(pointer.list),
          reason: 'not-loaded',
          detail: `${territory} is not among the countries loaded`,
        },
      ]);
    }

    const national = await heldFor(request.check, pointer.list, () =>
      book.territory(territory, listOfLists),
    );
    if (national.failure) return none([gapOf(national.failure)]);
    const list = national.record;
    const signer = validityProblem(list.publisher);
    if (signer) return none([signerGap(list, signer)]);
    if (!(await signerNamed(listOfLists, list))) {
      return none([
        {
          source: listSource(pointer.list),
          reason: 'not-authentic',
          detail: 'the list of lists no longer names the certificate that signed this list',
        },
      ]);
    }
    if (!isPast(list.nextUpdate)) return { facts, list, missing: [], clip: null };
    // Past its next update, a national list counts only when the app allows it, and only for a
    // time a trusted timestamp proves before that update: never the present time.
    if (
      !options.outOfDateAllowed ||
      request.atKind !== 'timestamp' ||
      Date.parse(request.at) >= Date.parse(list.nextUpdate!)
    ) {
      return none([outOfDate(list)]);
    }
    return { facts, list, missing: [outOfDate(list)], clip: list.nextUpdate };
  };

  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async (request: TrustRequest): Promise<TrustAnchors> => {
      const { facts, list, missing, clip } = await listFor(request);
      if (!list) return { anchors: [], missing };
      const { anchors, unread } = await anchorsFor(
        request,
        facts,
        list,
        book.publisherChecked,
        clip,
      );
      return { anchors, missing: [...missing, ...unread] };
    },
    qualification: async (request: QualificationRequest): Promise<QualificationAnswer> => {
      const found = await listFor(request);
      // The procedure loads with the first question, not with the page.
      const { qualify } = await import('./qualify');
      return qualify({ request, found, publisherChecked: book.publisherChecked });
    },
  };
}

/** The list a request needs, as {@link listPort} finds it. */
export interface ListFor {
  facts: CertificateFacts;
  /** Null when there is no list to use. */
  list: TrustListRecord | null;
  /** The lists that couldn't be used, and a list kept past its next update. */
  missing: TrustSourceGap[];
  /** The next update of a list kept past it: nothing counts from then on. */
  clip: string | null;
}

/** The anchors of `list` that could end `request`'s path, and the services this version can't read. */
async function anchorsFor(
  request: TrustRequest,
  facts: CertificateFacts,
  list: TrustListRecord,
  publisherChecked: boolean,
  clip: string | null,
): Promise<{ anchors: TrustAnchor[]; unread: TrustSourceGap[] }> {
  const index = await indexOf(list);
  const { selected, sameHolder } = await candidatesOf(index, request, facts);

  const anchors: TrustAnchor[] = [];
  const unread: TrustSourceGap[] = [];
  const seenServices = new Set<TrustServiceRecord>();
  const unreadable = new Set(index.unreadable);
  for (const entry of selected) {
    // Indexing reads names and keys only. Check the selected list certificate in full
    // before a matching name and key can substitute the certificate being judged.
    if (!readsInFull(entry.der)) {
      unreadable.add(entry.service);
      continue;
    }
    for (const counting of countingRecords(entry.service)) {
      if (counting.use !== request.use) continue;
      if (!certificatesOf(entry.service, counting.index, index).has(entry.base64)) continue;
      const periods = clip ? clipped(counting.periods, clip) : counting.periods;
      if (periods.length === 0) continue;
      anchors.push({
        certificate: sameHolder.has(entry) ? request.certificate : entry.der,
        uses: [counting.use],
        source: serviceSource(list, entry.service, counting.record, publisherChecked),
        periods,
      });
    }
    if (seenServices.has(entry.service)) continue;
    seenServices.add(entry.service);
    const misordered = misorderedRecord(entry.service);
    if (misordered && couldVouchFor(entry.service, request.use)) {
      unread.push({
        source: serviceSource(list, entry.service, entry.service.records[0]!, publisherChecked),
        reason: 'not-understood',
        detail: `the service's history is out of order: the record from ${misordered.from} doesn't start before the one above it`,
      });
      continue;
    }
    for (const record of unreadRecords(entry.service, request.use)) {
      unread.push({
        source: serviceSource(list, entry.service, record, publisherChecked),
        reason: 'not-understood',
        detail: `the record from ${record.from} carries ${record.notUnderstood.join(', ')}, which this version doesn't read`,
      });
    }
  }
  for (const service of unreadable) {
    if (!couldVouchFor(service, request.use)) continue;
    unread.push({
      source: serviceSource(list, service, service.records[0]!, publisherChecked),
      reason: 'not-understood',
      detail:
        "the service holds a certificate this version can't read, which could have vouched for any signer",
    });
  }
  return { anchors, unread };
}

/**
 * The listed certificates whose name or key could end `request`'s path: those whose subject is
 * the issuer of the certificate or of a candidate, whose key identifier is one of their authority
 * key identifiers, or whose bytes are theirs. `sameHolder` holds those with the name and the key
 * of the certificate judged.
 */
export async function candidatesOf(
  index: ListIndex,
  request: TrustRequest,
  facts: CertificateFacts,
): Promise<{ selected: Set<ListedCertificate>; sameHolder: Set<ListedCertificate> }> {
  const others = await Promise.all(
    request.candidates.map((candidate) => certificateFactsOf(candidate).catch(() => null)),
  );
  const issuers = new Set<string>([facts.issuer]);
  const authorityKeys = new Set<string>();
  if (facts.authorityKeyIdentifier) authorityKeys.add(facts.authorityKeyIdentifier);
  for (const other of others) {
    if (!other) continue;
    issuers.add(other.issuer);
    if (other.authorityKeyIdentifier) authorityKeys.add(other.authorityKeyIdentifier);
  }
  const selected = new Set<ListedCertificate>();
  for (const issuer of issuers)
    for (const entry of index.bySubject.get(issuer) ?? []) selected.add(entry);
  for (const key of authorityKeys)
    for (const entry of index.byKeyIdentifier.get(key) ?? []) selected.add(entry);
  for (const der of [request.certificate, ...request.candidates]) {
    for (const entry of index.byBytes.get(toHex(der)) ?? []) selected.add(entry);
  }
  // The EU's procedure counts a listed certificate with the name and the key of the one judged
  // as that certificate (a timestamp unit listed itself). That match is made here and nowhere
  // else: the anchor is then the certificate judged, byte for byte.
  const sameHolder = new Set<ListedCertificate>();
  for (const entry of index.bySubject.get(facts.subject) ?? []) {
    if (entry.facts.publicKey === facts.publicKey) {
      selected.add(entry);
      sameHolder.add(entry);
    }
  }
  return { selected, sameHolder };
}

/**
 * The certificates a record of a service vouches for (base64). The current entry gives its own;
 * a history record names the service by key identifier, so it vouches for the current
 * certificates with that key, and for any it carries itself.
 */
export function certificatesOf(
  service: TrustServiceRecord,
  index: number,
  listIndex: ListIndex,
): Set<string> {
  const record = service.records[index]!;
  if (index === 0) return new Set(record.identity.certificates);
  const certificates = new Set(record.identity.certificates);
  const keys = new Set(record.identity.keyIdentifiers.map((key) => toHex(fromBase64(key))));
  for (const base64 of service.records[0]!.identity.certificates) {
    const entry = (listIndex.byBytes.get(toHex(fromBase64(base64))) ?? []).find(
      (candidate) => candidate.service === service,
    );
    if (entry && keys.has(entry.facts.keyIdentifier)) certificates.add(base64);
  }
  return certificates;
}

/** Every certificate `list` gives, by subject, key identifier and bytes. */
export function indexOf(list: TrustListRecord): Promise<ListIndex> {
  let index = indexes.get(list.services);
  if (!index) {
    index = buildIndex(list);
    indexes.set(list.services, index);
  }
  return index;
}

async function buildIndex(list: TrustListRecord): Promise<ListIndex> {
  const index: ListIndex = {
    bySubject: new Map(),
    byKeyIdentifier: new Map(),
    byBytes: new Map(),
    unreadable: [],
  };
  const add = (map: Map<string, ListedCertificate[]>, key: string, entry: ListedCertificate) => {
    const entries = map.get(key);
    if (entries) entries.push(entry);
    else map.set(key, [entry]);
  };
  for (const service of list.services) {
    const certificates = new Set(service.records.flatMap((record) => record.identity.certificates));
    for (const base64 of certificates) {
      const der = fromBase64(base64);
      // A certificate this version can't read can end no path, and could be anyone's issuer:
      // its service is a gap for every check of its kind, never a silent no.
      const facts = await certificateFactsOf(der).catch(() => null);
      if (!facts) {
        if (!index.unreadable.includes(service)) index.unreadable.push(service);
        continue;
      }
      const entry: ListedCertificate = { der, base64, facts, service };
      add(index.bySubject, facts.subject, entry);
      add(index.byKeyIdentifier, facts.keyIdentifier, entry);
      add(index.byBytes, toHex(der), entry);
    }
  }
  return index;
}

export function serviceSource(
  list: TrustListRecord,
  service: TrustServiceRecord,
  record: TrustServiceStatusRecord,
  publisherChecked: boolean,
): TrustSource {
  const country = list.source.country ?? '';
  const provider = textIn(service.provider.names);
  return {
    kind: 'eu-trusted-list',
    name: `${provider} (EU trusted list, ${country})`,
    country,
    provider,
    service: textIn(record.names),
    serviceType: record.type,
    publisherChecked,
    issuedAt: list.issuedAt,
    refreshedAt: list.refreshedAt,
  };
}

/** The English text, or the first when there is none in English. */
export function textIn(texts: readonly LocalizedText[]): string {
  return (texts.find((text) => text.lang.toLowerCase() === 'en') ?? texts[0])?.value ?? '';
}

/** The source a gap about a whole list names. */
export function listSource(list: string): TrustSource {
  return {
    kind: 'trust-list',
    name:
      list === LIST_OF_LISTS ? 'EU list of trusted lists' : `EU trusted list (${list.slice(3)})`,
    list,
  };
}

function gapOf(failure: TrustListFailure): TrustSourceGap {
  return { source: listSource(failure.list), reason: failure.reason, detail: failure.detail };
}

function signerGap(list: TrustListRecord, problem: string): TrustSourceGap {
  return {
    source: listSource(list.list),
    reason: 'not-authentic',
    detail: `the certificate that signed this list ${problem}`,
  };
}

function outOfDate(list: TrustListRecord): TrustSourceGap {
  return {
    source: listSource(list.list),
    reason: 'out-of-date',
    detail: `the list issued ${list.issuedAt} was to be replaced by ${list.nextUpdate}, and no newer one could be fetched`,
  };
}

function isPast(time: string | null): boolean {
  return time !== null && Date.now() >= Date.parse(time);
}

function clipped(periods: readonly Period[], end: string): Period[] {
  return periods
    .filter((period) => period.from < end)
    .map((period) => ({
      from: period.from,
      until: period.until === null || period.until > end ? end : period.until,
    }));
}
