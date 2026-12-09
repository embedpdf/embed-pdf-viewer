import { EngineError, EngineErrorCode } from '@embedpdf/engine-core/runtime';
import type {
  PdfFunctions,
  PdfRuntimeMemory,
  PdfRuntimeModule,
  Ptr,
} from '@embedpdf/engine-runtime';

import { withScratchN } from './memory/scratch';
import { U64_BYTES, pokeU64 } from './memory/u64';

/** `EPDF_DIGEST_SHA256` from `public/epdf_digest.h`. */
const EPDF_DIGEST_SHA256 = 1;
/** Room for an `unsigned long` out-parameter: 8 bytes on 64-bit native. */
const ULONG_SLOT = 8;

/** SHA-256 (hex) of `size` bytes at `dataPtr`. */
export function sha256Hex(
  fn: PdfFunctions,
  mem: PdfRuntimeMemory,
  dataPtr: Ptr,
  size: number,
): string {
  return withScratchN(mem, [32, ULONG_SLOT], ([outPtr, lenPtr]) => {
    mem.poke(lenPtr, 'i32', 32, 0);
    mem.poke(lenPtr, 'i32', 0, 4);
    if (!fn.EPDF_DigestBuffer(dataPtr, size, EPDF_DIGEST_SHA256, outPtr, lenPtr)) {
      throw new EngineError(EngineErrorCode.Unknown, 'EPDF_DigestBuffer returned false');
    }
    let hex = '';
    for (const byte of mem.readBytes(outPtr, 32)) hex += byte.toString(16).padStart(2, '0');
    return hex;
  });
}

/**
 * SHA-256 (hex) of a local file, read in ranges: the file is never held
 * whole. Native Node runtimes only.
 */
export function sha256HexOfFile(runtime: PdfRuntimeModule, path: string): string {
  const { fn, mem, fileAccess } = runtime;
  const size = fileAccess.sizeOf(path);
  const access = fileAccess.fromNodeFile(path);
  try {
    return withScratchN(mem, [4 * U64_BYTES, 32, U64_BYTES], ([rangePtr, outPtr, lenPtr]) => {
      // The whole file as a byte range of two parts: all of it, then nothing.
      [0, size, size, 0].forEach((value, part) => pokeU64(mem, rangePtr, value, part * U64_BYTES));
      pokeU64(mem, lenPtr, 32);
      if (!fn.EPDFSig_DigestFileRange(access.ptr, rangePtr, EPDF_DIGEST_SHA256, outPtr, lenPtr)) {
        throw new EngineError(EngineErrorCode.Unknown, 'EPDFSig_DigestFileRange returned false');
      }
      let hex = '';
      for (const byte of mem.readBytes(outPtr, 32)) hex += byte.toString(16).padStart(2, '0');
      return hex;
    });
  } finally {
    access.close();
  }
}

/** SHA-256 (hex) of bytes held outside the runtime's memory. */
export function sha256HexOf(fn: PdfFunctions, mem: PdfRuntimeMemory, bytes: Uint8Array): string {
  const dataPtr = mem.alloc(Math.max(1, bytes.byteLength));
  try {
    mem.writeBytes(dataPtr, bytes);
    return sha256Hex(fn, mem, dataPtr, bytes.byteLength);
  } finally {
    mem.free(dataPtr);
  }
}
