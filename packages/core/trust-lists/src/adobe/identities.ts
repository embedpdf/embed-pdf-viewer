/**
 * What one of Adobe's files says, read from the security settings it carries: the entries that
 * add a certificate, with what Acrobat may trust each one for. An entry that takes a certificate
 * away is left out, and so is every other entry for that certificate. Every entry says which of
 * Adobe's files it is from, and a file whose entries name another is refused. What an entry says
 * about scripts or the network is never read.
 */
import { fromBase64, toBase64 } from '../bytes';
import type { AdobeTrustListName } from '../names';
import type { TrustedIdentityRecord } from '../snapshot';
import { elementChildren, parseXml, textOf, XmlRefused, type XmlElement } from '../xml/parse';
import { ListRefused } from '../xml/signature';
import { ADOBE_LIST_NAMES } from './port';

/** The entry's children this version reads, and those it knows and leaves alone. */
const IDENTITY_CHILDREN = new Set([
  'ImportAction',
  'Certificate',
  'Trust',
  'PolicyRestrictions',
  'Identification',
]);
/** What an entry may be trusted for. `SystemOperations` says what a document may reach. */
const TRUST_CHILDREN = new Set([
  'Root',
  'CertifiedDocuments',
  'DynamicContent',
  'JavaScript',
  'SystemOperations',
]);
const POLICY_CHILDREN = new Set(['Description', 'CertificatePolicies', 'NonExplicitProcessing']);
/** Where the entry comes from: `Source` names the file, `Visible` says how Acrobat shows it. */
const IDENTIFICATION_CHILDREN = new Set(['Country', 'Source', 'Enabled', 'Visible']);
/** The file each `Source` names, as Adobe writes it: in the signed bytes, unlike the file's name. */
const SOURCES: Readonly<Record<string, AdobeTrustListName>> = {
  AATL: 'adobe/approved',
  EUTL: 'adobe/eu',
};
const OBJECT_IDENTIFIER = /^[0-2](\.(0|[1-9]\d*))+$/;

/**
 * The entries of `bytes`, the attachment of the file `list`, that add a certificate. Throws
 * {@link ListRefused}: `not-understood` for a document that isn't Adobe's security settings, and
 * `not-authentic` for one that isn't `list`, when an entry names another of Adobe's files or none
 * names `list`. An entry with something this version can't read is kept, with what it is in
 * `notUnderstood`.
 */
export function readIdentities(
  bytes: Uint8Array,
  list: AdobeTrustListName,
): TrustedIdentityRecord[] {
  let root: XmlElement;
  try {
    root = parseXml(bytes, { commentsInElements: true }).root;
  } catch (error) {
    if (error instanceof XmlRefused) {
      throw new ListRefused(
        'not-understood',
        `the security settings can't be read: ${error.message}`,
      );
    }
    throw error;
  }
  if (root.namespace !== null || root.localName !== 'SecuritySettings') {
    throw new ListRefused(
      'not-understood',
      `the attachment holds <${root.name}>, not security settings`,
    );
  }
  const sections = elementChildren(root);
  for (const section of sections) {
    if (section.localName !== 'CreationDate' && section.localName !== 'TrustedIdentities') {
      throw new ListRefused('not-understood', `the security settings hold <${section.name}>`);
    }
  }
  const holders = sections.filter((section) => section.localName === 'TrustedIdentities');
  if (holders.length !== 1) {
    throw new ListRefused(
      'not-understood',
      'the security settings hold no single <TrustedIdentities>',
    );
  }
  const entries = elementChildren(holders[0]!).map((element) => {
    if (element.localName !== 'Identity') {
      throw new ListRefused('not-understood', `<TrustedIdentities> holds <${element.name}>`);
    }
    return entryOf(element);
  });
  for (const { from } of entries) {
    if (from !== null && from !== list) {
      throw new ListRefused(
        'not-authentic',
        `an entry is from the ${ADOBE_LIST_NAMES[from]}, so the file isn't the ${ADOBE_LIST_NAMES[list]}`,
      );
    }
  }
  if (!entries.some(({ from }) => from === list)) {
    throw new ListRefused(
      'not-authentic',
      `no entry says the file is the ${ADOBE_LIST_NAMES[list]}`,
    );
  }
  // A certificate an entry takes away counts from no entry of the file, nor one an entry names
  // that this version can't tell adds or takes away. That entry is kept, so it is a gap.
  const away = new Set(
    entries.filter((entry) => entry.adds !== true).map((entry) => entry.record.certificate),
  );
  return entries
    .filter((entry) => entry.adds === null || (entry.adds && !away.has(entry.record.certificate)))
    .map((entry) => entry.record);
}

/**
 * One entry: whether it adds its certificate (null when that can't be read), the file it says it
 * is from (null when that can't be read), and its record.
 */
function entryOf(identity: XmlElement): {
  adds: boolean | null;
  from: AdobeTrustListName | null;
  record: TrustedIdentityRecord;
} {
  const notUnderstood: string[] = [];
  const children = childrenOf(identity, IDENTITY_CHILDREN, 'Identity', notUnderstood);

  const action = valueOf(children.get('ImportAction'), 'ImportAction', notUnderstood);
  const adds = action === '1' || action === '2' ? true : action === '3' ? false : null;
  if (action !== null && adds === null) notUnderstood.push(`ImportAction ${action}`);

  const certificateText = (
    valueOf(children.get('Certificate'), 'Certificate', notUnderstood) ?? ''
  ).replace(/\s+/g, '');
  let certificate = certificateText;
  try {
    // The same certificate written another way is the same certificate.
    certificate = toBase64(fromBase64(certificateText));
    if (certificate.length === 0) notUnderstood.push('Certificate');
  } catch {
    notUnderstood.push('Certificate');
  }

  let root = false;
  let certifiedDocuments = false;
  const trust = children.get('Trust');
  if (!trust) {
    notUnderstood.push('Trust');
  } else {
    const grants = childrenOf(trust, TRUST_CHILDREN, 'Trust', notUnderstood);
    root = flagOf(grants.get('Root'), 'Root', notUnderstood) ?? false;
    certifiedDocuments =
      flagOf(grants.get('CertifiedDocuments'), 'CertifiedDocuments', notUnderstood) ?? false;
  }

  let certificatePolicies: string[] = [];
  let nonExplicitProcessing = false;
  const restrictions = children.get('PolicyRestrictions');
  if (restrictions) {
    const parts = childrenOf(restrictions, POLICY_CHILDREN, 'PolicyRestrictions', notUnderstood);
    const policies = parts.get('CertificatePolicies');
    if (policies) {
      certificatePolicies = elementChildren(policies).map((oid) => {
        const value = oid.localName === 'OID' ? valueOf(oid, 'OID', notUnderstood) : null;
        if (oid.localName !== 'OID') notUnderstood.push(`CertificatePolicies/${oid.name}`);
        else if (value !== null && !OBJECT_IDENTIFIER.test(value))
          notUnderstood.push(`OID ${value}`);
        return value ?? '';
      });
    }
    const processing = parts.get('NonExplicitProcessing');
    if (processing) {
      nonExplicitProcessing = flagOf(processing, 'NonExplicitProcessing', notUnderstood) ?? false;
    }
  }

  let country: string | null = null;
  let from: AdobeTrustListName | null = null;
  const identification = children.get('Identification');
  if (!identification) {
    notUnderstood.push('Source');
  } else {
    const parts = childrenOf(
      identification,
      IDENTIFICATION_CHILDREN,
      'Identification',
      notUnderstood,
    );
    const named = parts.get('Country');
    if (named) country = valueOf(named, 'Country', notUnderstood);
    const source = valueOf(parts.get('Source'), 'Source', notUnderstood);
    if (source !== null) {
      from = Object.hasOwn(SOURCES, source) ? SOURCES[source]! : null;
      if (from === null) notUnderstood.push(`Source ${source}`);
    }
    const enabled = parts.get('Enabled');
    // An entry Adobe turned off: this version reads only one that is on.
    if (enabled && valueOf(enabled, 'Enabled', notUnderstood) !== '1')
      notUnderstood.push('Enabled');
  }

  return {
    adds,
    from,
    record: {
      certificate,
      root,
      certifiedDocuments,
      certificatePolicies,
      nonExplicitProcessing,
      country,
      notUnderstood: [...new Set(notUnderstood)],
    },
  };
}

/**
 * `element`'s children by name. A child this version doesn't know, or one given twice, is named
 * in `notUnderstood`.
 */
function childrenOf(
  element: XmlElement,
  known: ReadonlySet<string>,
  where: string,
  notUnderstood: string[],
): Map<string, XmlElement> {
  const children = new Map<string, XmlElement>();
  for (const child of elementChildren(element)) {
    if (child.namespace !== null || !known.has(child.localName)) {
      notUnderstood.push(`${where}/${child.name}`);
    } else if (children.has(child.localName)) {
      notUnderstood.push(`${where}/${child.name} twice`);
    } else {
      children.set(child.localName, child);
    }
  }
  return children;
}

/**
 * The text of a value, without the white space around it. Null, and named in `notUnderstood`,
 * when it is missing or holds anything but text: a value is never split by a comment.
 */
function valueOf(
  element: XmlElement | undefined,
  name: string,
  notUnderstood: string[],
): string | null {
  if (!element || !element.children.every((child) => child.kind === 'text')) {
    notUnderstood.push(name);
    return null;
  }
  return (textOf(element) ?? '').trim();
}

/** A value that is `0` or `1`. Null, and named in `notUnderstood`, when it is neither. */
function flagOf(
  element: XmlElement | undefined,
  name: string,
  notUnderstood: string[],
): boolean | null {
  const value = valueOf(element, name, notUnderstood);
  if (value === '1') return true;
  if (value === '0') return false;
  if (value !== null) notUnderstood.push(`${name} ${value}`);
  return null;
}
