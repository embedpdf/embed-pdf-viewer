/**
 * Which certificates a list's qualification picks (ETSI TS 119 612, 5.5.9.2.1). Each criterion
 * is a set that must hold whole: key usage bits each as given, policies all named, attributes all
 * in the subject's name, extended key usages all present, or a nested list. The criteria combine
 * as the list asserts: all of them, at least one, or none.
 */
import { KEY_USAGE_BITS, type QualifiedFacts } from './qualified-facts';
import type { TrustServiceCriteria } from './snapshot';

const KEY_USAGE_NAMES: ReadonlySet<string> = new Set(KEY_USAGE_BITS);
const OID = /^[0-2](\.(0|[1-9]\d*))+$/;

/**
 * A criterion's identifier as an OID: as the list reader left it, or with a leading `oid:` taken
 * off, as some lists write one. Null when it is no OID either way: whether a certificate names it
 * can't be told.
 */
export function oidIn(identifier: string): string | null {
  const oid = identifier.replace(/^oid:/i, '');
  return OID.test(oid) ? oid : null;
}

/** The identifiers of `criteria`, nested ones too, that are no OID by {@link oidIn}. */
export function unreadIdentifiers(criteria: TrustServiceCriteria): string[] {
  const sets = [...criteria.policies, ...criteria.subjectAttributes, ...criteria.extendedKeyUsage];
  return [
    ...sets.flat().filter((identifier) => oidIn(identifier) === null),
    ...criteria.nested.flatMap(unreadIdentifiers),
  ];
}

/**
 * Whether this version can read `criteria` whole: the list reader read them (null when it
 * couldn't), and every key usage bit has one of the nine names RFC 5280 gives.
 */
export function readable(criteria: TrustServiceCriteria | null): criteria is TrustServiceCriteria {
  if (criteria === null) return false;
  return (
    criteria.keyUsage.every((bits) => bits.every((bit) => KEY_USAGE_NAMES.has(bit.name))) &&
    criteria.nested.every(readable)
  );
}

/**
 * Whether `criteria` pick the certificate `facts` describes. An identifier that is no OID is
 * named by no certificate.
 */
export function selects(criteria: TrustServiceCriteria, facts: QualifiedFacts): boolean {
  const all = (identifiers: readonly string[], named: readonly string[]) =>
    identifiers.every((identifier) => {
      const oid = oidIn(identifier);
      return oid !== null && named.includes(oid);
    });
  const results = [
    ...criteria.keyUsage.map((bits) =>
      bits.every((bit) => (facts.keyUsage.get(bit.name) ?? false) === bit.value),
    ),
    ...criteria.policies.map((set) => all(set, facts.policies)),
    ...criteria.subjectAttributes.map((set) => all(set, facts.subjectAttributes)),
    ...criteria.extendedKeyUsage.map((set) => all(set, facts.extendedKeyUsage)),
    ...criteria.nested.map((nested) => selects(nested, facts)),
  ];
  if (criteria.assert === 'all') return results.every(Boolean);
  if (criteria.assert === 'atLeastOne') return results.some(Boolean);
  return !results.some(Boolean);
}
