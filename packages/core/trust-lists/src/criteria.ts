/**
 * Which certificates a list's qualification picks (ETSI TS 119 612, 5.5.9.2.1). Each criterion
 * is a set that must hold whole: key usage bits each as given, policies all named, attributes all
 * in the subject's name, extended key usages all present, or a nested list. The criteria combine
 * as the list asserts: all of them, at least one, or none.
 */
import { KEY_USAGE_BITS, type QualifiedFacts } from './qualified-facts';
import type { TrustServiceCriteria } from './snapshot';

const KEY_USAGE_NAMES: ReadonlySet<string> = new Set(KEY_USAGE_BITS);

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

/** Whether `criteria` pick the certificate `facts` describes. */
export function selects(criteria: TrustServiceCriteria, facts: QualifiedFacts): boolean {
  const results = [
    ...criteria.keyUsage.map((bits) =>
      bits.every((bit) => (facts.keyUsage.get(bit.name) ?? false) === bit.value),
    ),
    ...criteria.policies.map((set) => set.every((policy) => facts.policies.includes(policy))),
    ...criteria.subjectAttributes.map((set) =>
      set.every((attribute) => facts.subjectAttributes.includes(attribute)),
    ),
    ...criteria.extendedKeyUsage.map((set) =>
      set.every((purpose) => facts.extendedKeyUsage.includes(purpose)),
    ),
    ...criteria.nested.map((nested) => selects(nested, facts)),
  ];
  if (criteria.assert === 'all') return results.every(Boolean);
  if (criteria.assert === 'atLeastOne') return results.some(Boolean);
  return !results.some(Boolean);
}
