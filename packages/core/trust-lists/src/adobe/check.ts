/**
 * Checking one of Adobe's files: a PDF Adobe certified, with the list attached. The signature is
 * judged with the signature package's own validator, against the certificate Adobe signs its
 * files with, byte for byte. It must be the file's certification, the file's only signature, and
 * cover the file to its last byte. Only then is the attachment read.
 */
import {
  validateSignatures,
  type TrustAnchor,
  type TrustPort,
  type TrustRequest,
} from '@embedpdf/core-signature';
import type { DocumentHandle, LocalEngine } from '@embedpdf/engine-core/runtime';

import { bytesEqual, sha256Of } from '../bytes';
import { certificateFactsOf, certificateName, certificateValidity } from '../certificates';
import { messageOf } from '../freshness';
import { ListNotLoaded } from '../kept-lists';
import type { AdobeTrustListName } from '../names';
import type { TrustListRecord } from '../snapshot';
import { DEFAULT_LIMITS } from '../xml/parse';
import { ListRefused } from '../xml/signature';
import { readIdentities } from './identities';
import { ADOBE_LIST_NAMES } from './port';

/** The engine a file is opened with: one the app has, or a function that makes one. */
export type AdobeTrustListEngine = LocalEngine | (() => LocalEngine | Promise<LocalEngine>);

/** The attachment that holds the list, and the largest one read. */
const ATTACHMENT = 'SecuritySettings.xml';
const MAX_ATTACHMENT_BYTES = DEFAULT_LIMITS.maxBytes;
/** The largest file opened: the most the route serves by default. */
const MAX_FILE_BYTES = DEFAULT_LIMITS.maxBytes;

export interface CheckAdobeTrustListOptions {
  list: AdobeTrustListName;
  engine: AdobeTrustListEngine;
  /** The certificates (DER) allowed to sign Adobe's files: the pinned one and the app's. */
  publishers: readonly Uint8Array[];
  refreshedAt: string;
}

/**
 * The record of `bytes`, checked as one of Adobe's files. Throws {@link ListRefused} for a file
 * that fails a check, and {@link ListNotLoaded} when there is no engine to read it with. A file
 * over the size the route serves is refused before an engine opens it.
 */
export async function checkAdobeTrustList(
  bytes: Uint8Array,
  options: CheckAdobeTrustListOptions,
): Promise<TrustListRecord> {
  if (bytes.length > MAX_FILE_BYTES) {
    throw new ListRefused('not-understood', `the file is over ${MAX_FILE_BYTES} bytes`);
  }
  const sha256 = await sha256Of(bytes);
  return withEngine(options.engine, async (engine) => {
    let doc: DocumentHandle;
    try {
      // A copy: an engine may take the bytes it is given to another thread.
      doc = await engine.open({ kind: 'bytes', bytes: bytes.slice() });
    } catch (error) {
      throw new ListRefused('not-understood', `the file is not a PDF: ${messageOf(error)}`);
    }
    try {
      const signed = await adobesSignature(doc, bytes.length, options.publishers);
      const identities = readIdentities(await attachedList(doc), options.list);
      return {
        list: options.list,
        source: {
          kind: options.list === 'adobe/approved' ? 'adobe-approved' : 'adobe-eu',
          name: ADOBE_LIST_NAMES[options.list],
          country: null,
        },
        publisher: {
          name: certificateName(signed.publisher),
          sha256: await sha256Of(signed.publisher),
          ...certificateValidity(signed.publisher),
        },
        issuedAt: signed.signedAt,
        nextUpdate: null,
        sequence: null,
        sha256,
        refreshedAt: options.refreshedAt,
        pointers: [],
        schemeInformationUris: [],
        services: [],
        identities,
      };
    } finally {
      await doc.close().catch(() => undefined);
    }
  });
}

/** Run `body` with the engine `option` names; an engine this made is destroyed after. */
async function withEngine<T>(
  option: AdobeTrustListEngine,
  body: (engine: LocalEngine) => Promise<T>,
): Promise<T> {
  if (typeof option !== 'function') return body(option);
  let engine: LocalEngine;
  try {
    engine = await option();
  } catch (error) {
    throw new ListNotLoaded(`no engine to read the file with: ${messageOf(error)}`);
  }
  try {
    return await body(engine);
  } finally {
    await Promise.resolve(engine.destroy()).catch(() => undefined);
  }
}

/**
 * The certificate that signed `doc` and when, once the signature is checked: one of
 * `publishers`, certifying the file, its only signature, covering all `length` bytes.
 */
async function adobesSignature(
  doc: DocumentHandle,
  length: number,
  publishers: readonly Uint8Array[],
): Promise<{ publisher: Uint8Array; signedAt: string }> {
  const verdicts = await validateSignatures(doc, {
    trust: publisherTrust(publishers),
    validationTime: { kind: 'now' },
  });
  if (verdicts.length !== 1) {
    throw new ListRefused('not-authentic', `the file holds ${verdicts.length} signatures, not one`);
  }
  const verdict = verdicts[0]!;
  const { signature } = verdict;
  if (!signature.catalogCertification) {
    throw new ListRefused('not-authentic', "the file's signature is not its certification");
  }
  const range = signature.byteRange;
  if (!range || range[0] !== 0 || range[2] + range[3] !== length) {
    throw new ListRefused(
      'not-authentic',
      "the file's signature does not cover it to its last byte",
    );
  }
  if (verdict.summary !== 'valid' || !verdict.path) {
    throw new ListRefused(
      'not-authentic',
      `the file's signature is ${verdict.summary}: ${verdict.trustReason ?? `its integrity is ${verdict.integrity}`}`,
    );
  }
  const signedAt = signature.signer.signedAt;
  const time = signedAt === null ? NaN : Date.parse(signedAt);
  if (Number.isNaN(time)) {
    throw new ListRefused('not-understood', "the file's signature says no time it was made");
  }
  return { publisher: verdict.path[0]!, signedAt: new Date(time).toISOString() };
}

/**
 * A port that vouches for one of `publishers` alone, and only for a certification: through the
 * certificate that issued it, which is asked whether it was withdrawn, or as it is when it
 * signed itself.
 */
function publisherTrust(publishers: readonly Uint8Array[]): TrustPort {
  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async (request: TrustRequest) => {
      const publisher = publishers.find((candidate) => bytesEqual(candidate, request.certificate));
      if (request.use !== 'certification' || !publisher) return { anchors: [], missing: [] };
      const facts = await certificateFactsOf(publisher);
      const anchor = (certificate: Uint8Array): TrustAnchor => ({
        certificate,
        uses: ['certification'],
        source: { kind: 'app', name: "the publisher of Adobe's lists" },
        signers: [publisher],
      });
      if (facts.subject === facts.issuer) return { anchors: [anchor(publisher)], missing: [] };
      const issuers: TrustAnchor[] = [];
      for (const candidate of request.candidates) {
        const candidateFacts = await certificateFactsOf(candidate).catch(() => null);
        if (candidateFacts?.subject === facts.issuer) issuers.push(anchor(candidate));
      }
      return { anchors: issuers, missing: [] };
    },
  };
}

/** The bytes of the file's one attachment, the list, within the size this reads. */
async function attachedList(doc: DocumentHandle): Promise<Uint8Array> {
  const { attachments } = await doc.attachments.list();
  if (attachments.length !== 1 || attachments[0]!.name !== ATTACHMENT) {
    throw new ListRefused(
      'not-understood',
      `the file holds ${attachments.map((attachment) => attachment.name).join(', ') || 'no attachment'}, not ${ATTACHMENT} alone`,
    );
  }
  const attachment = attachments[0]!;
  const tooLarge = () =>
    new ListRefused('not-understood', `${ATTACHMENT} is over ${MAX_ATTACHMENT_BYTES} bytes`);
  if (attachment.sizeBytes !== null && attachment.sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw tooLarge();
  }
  let bytes: Uint8Array;
  try {
    bytes = await doc.attachments.download(attachment.ref);
  } catch (error) {
    throw new ListRefused('not-understood', `${ATTACHMENT} can't be read: ${messageOf(error)}`);
  }
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw tooLarge();
  return bytes;
}
