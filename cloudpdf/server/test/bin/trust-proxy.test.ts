import { describe, expect, test } from 'vitest';

import { readTrustProxyEnv } from '../../src/bin/trust-proxy';

describe('CLOUDPDF_TRUST_PROXY', () => {
  test('leaves proxy trust unset when the setting is missing or blank', () => {
    expect(readTrustProxyEnv({})).toBeUndefined();
    expect(readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: '  ' })).toBeUndefined();
  });

  test('keeps one and multiple hops as numbers', () => {
    expect(readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: '1' })).toBe(1);
    expect(readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: ' 2 ' })).toBe(2);
  });

  test('only explicit true trusts the entire chain', () => {
    expect(readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: ' TrUe ' })).toBe(true);
    expect(readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: 'false' })).toBe(false);
    expect(readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: '0' })).toBe(false);
  });

  test('preserves proxy addresses and CIDR ranges', () => {
    expect(readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: ' 192.0.2.4, 2001:db8::/32 ' })).toEqual([
      '192.0.2.4',
      '2001:db8::/32',
    ]);
  });
});
