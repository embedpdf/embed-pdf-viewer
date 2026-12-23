/**
 * The room a signing reserves for its signature. The file holds the room before the key signs,
 * as part of what the signature covers, so it can't grow afterwards: a signature larger than
 * its room is refused, and the key has to sign again. `sign()` works the room out from what is
 * known before the key signs.
 */
import { EngineError, EngineErrorCode } from '@embedpdf/engine-core/runtime';
import * as pkijs from 'pkijs';

import { detachedCmsSize, type RawSigner, type SignatureProfile } from './cms/build';
import { toArrayBuffer } from './cms/engine';
import type { CompletionProfile } from './gate';
import { signingRefused } from './refusal';
import type { CmsSigner, SignerPort } from './sign';

/** What the engine's `prepare()` reserves when it is given no size. */
const ENGINE_DEFAULT_ROOM = 8192;
/** The least `sign()` reserves for a signature that will carry a timestamp token. */
const TIMESTAMPED_ROOM = 16384;
/**
 * The room a timestamp token gets when its authority declares no `maxCmsBytes`: the largest
 * token measured from public authorities, 7.7 KB, and a third more.
 */
const TOKEN_ALLOWANCE = 10240;
/**
 * What a token adds to a signature besides itself: the attribute that holds it, at most 25
 * bytes, and the lengths around it that grow, at most 10.
 */
const TOKEN_ATTRIBUTE_BYTES = 64;
/** Rooms are worked out and advised in whole steps of this many bytes. */
const ROOM_STEP = 4096;
/** The most room `prepare()` reserves for a signature: 4 MiB. */
const LARGEST_ROOM = 4 * 1024 * 1024;

/**
 * The `contentsSizeBytes` for `sign()` to prepare with: the call's own, or one worked out from
 * what is known before the key signs. A raw key's CMS is built around a stand-in signature as
 * long as the key's longest, and measured. A CMS key's is its `maxCmsBytes`. A timestamp token
 * adds its authority's `maxCmsBytes`, or 10 KB. The sum is rounded up to 4096, and is never
 * less than the default: the engine's, or 16384 with a timestamp authority. When the
 * signature's size isn't known, the default stands. `undefined` is the engine's default.
 *
 * A raw key whose signature can't fit the room the call asks for is refused before anything is
 * prepared, as a signature that doesn't fit is refused once it is made: `SignatureRefused` with
 * `details.reason: 'too-large'`. A `maxCmsBytes` is the largest answer, not the answer, so it
 * refuses nothing. One that isn't a whole number of bytes up to 4 MiB is `InvalidArg`.
 */
export function roomFor(input: {
  key: SignerPort;
  /** What a raw key states in its signature, encoded. */
  claims: pkijs.Attribute | null;
  profile: CompletionProfile;
  timestampAuthority?: CmsSigner;
  contentsSizeBytes?: number;
}): number | undefined {
  const { key, claims, profile, timestampAuthority } = input;
  const signatureSize =
    key.kind === 'cms'
      ? declaredSize(key)
      : profile === 'timestamp'
        ? undefined
        : measuredSize(key, claims, profile);
  const tokenSize = timestampAuthority ? declaredSize(timestampAuthority) : undefined;
  const asked = input.contentsSizeBytes;
  if (key.kind === 'raw' && signatureSize !== undefined) {
    const advice = reserveAdvice(signatureSize);
    if (asked !== undefined && signatureSize > asked) {
      throw signingRefused(
        'too-large',
        `the key's signature takes up to ${signatureSize} bytes and ${asked} were asked for: ${advice}`,
      );
    }
    if (signatureSize > LARGEST_ROOM) {
      throw signingRefused(
        'too-large',
        `the key's signature takes up to ${signatureSize} bytes: ${advice}`,
      );
    }
  }
  if (asked !== undefined) return asked;
  const least = timestampAuthority ? TIMESTAMPED_ROOM : undefined;
  if (signatureSize === undefined) return least;
  const needed = timestampAuthority
    ? signatureSize + (tokenSize ?? TOKEN_ALLOWANCE) + TOKEN_ATTRIBUTE_BYTES
    : signatureSize;
  const room = Math.min(LARGEST_ROOM, roundedUp(needed));
  return room > (least ?? ENGINE_DEFAULT_ROOM) ? room : least;
}

/** The room to prepare with for a CMS of `size` bytes, as the advice a refusal gives. */
export function reserveAdvice(size: number): string {
  const room = roundedUp(size);
  return room > LARGEST_ROOM
    ? 'that is more than a signature may reserve'
    : `pass \`contentsSizeBytes: ${room}\``;
}

function roundedUp(size: number): number {
  return Math.ceil(size / ROOM_STEP) * ROOM_STEP;
}

/** A CMS key's `maxCmsBytes`, checked. */
function declaredSize(signer: CmsSigner): number | undefined {
  const size = signer.maxCmsBytes;
  if (size === undefined) return undefined;
  if (!Number.isInteger(size) || size < 1 || size > LARGEST_ROOM) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `maxCmsBytes must be a whole number of bytes from 1 to ${LARGEST_ROOM}`,
      { details: { field: 'maxCmsBytes' } },
    );
  }
  return size;
}

/**
 * The size of the CMS `key` makes, with the longest signature it gives: the key itself isn't
 * asked. `undefined` when its certificate doesn't say how long that is.
 */
function measuredSize(
  key: RawSigner,
  claims: pkijs.Attribute | null,
  profile: SignatureProfile,
): number | undefined {
  const signatureLength = longestSignatureOf(key);
  if (signatureLength === undefined) return undefined;
  return detachedCmsSize({
    hash: key.hash,
    profile,
    signer: key,
    claims,
    signatureLength,
    signingTime: profile === 'pkcs7' ? new Date().toISOString() : undefined,
  });
}

/**
 * The longest signature `key` returns, as a `RawSigner` returns it: an RSA key's modulus
 * length, an ECDSA key's two numbers. Read from the signer's certificate.
 */
function longestSignatureOf(key: RawSigner): number | undefined {
  const certificate = key.certificateChain[0];
  if (!certificate) return undefined;
  const publicKey = pkijs.Certificate.fromBER(toArrayBuffer(certificate)).subjectPublicKeyInfo
    .parsedKey;
  if (publicKey instanceof pkijs.RSAPublicKey) {
    // A DER integer carries a leading zero when its first bit is set.
    const modulus = publicKey.modulus.valueBlock.valueHexView;
    return modulus[0] === 0 ? modulus.byteLength - 1 : modulus.byteLength;
  }
  if (publicKey instanceof pkijs.ECPublicKey) {
    // Each of the two numbers takes the size of a point's coordinate on the key's curve.
    const curve = pkijs.ECNamedCurves.find(publicKey.namedCurve);
    return curve ? curve.size * 2 : undefined;
  }
  return undefined;
}
