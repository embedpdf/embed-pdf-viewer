import {
  EngineError,
  EngineErrorCode,
  VALIDATION_INFO_KINDS,
  type ValidationInfo,
  type ValidationInfoKind,
} from '@embedpdf/engine-core/runtime';
import { NULL_PTR, type PdfRuntimeModule, type Ptr } from '@embedpdf/engine-runtime';

import { withScratch } from '../../../runtime/memory/scratch';

/** EPDF_DSS_* in public/epdf_signature.h. */
const KIND_CODE: Record<ValidationInfoKind, number> = {
  certificates: 0,
  ocspResponses: 1,
  crls: 2,
};

/**
 * The most entries of one kind read from a document's security store. Real stores hold a few
 * dozen. Each entry is found by walking the store from its start, so reading them all grows with
 * the square of their count, and a store of thousands would stall whoever opens the file. Entries
 * past it are not read. That is twice the certificates a signature check looks through before it
 * says there are too many, so a store cut short here is one that check refuses.
 */
const MAX_ENTRIES_PER_KIND = 2000;

/** The buffer a read starts with: it holds any certificate and most answers whole. */
const FIRST_BUFFER_BYTES = 64 * 1024;

/**
 * Every entry of the document's security store, as stored: each kind's list,
 * then what only the store's index names, each stream once, up to
 * {@link MAX_ENTRIES_PER_KIND} of each kind. It reads `docPtr` as it is now,
 * an entry added and not yet saved included.
 */
export function readValidationStore(runtime: PdfRuntimeModule, docPtr: Ptr): ValidationInfo {
  const out: ValidationInfo = { certificates: [], ocspResponses: [], crls: [] };
  for (const kind of VALIDATION_INFO_KINDS) out[kind] = readKind(runtime, docPtr, kind);
  return out;
}

function readKind(runtime: PdfRuntimeModule, docPtr: Ptr, kind: ValidationInfoKind): Uint8Array[] {
  const { fn, mem } = runtime;
  const count = Math.min(fn.EPDFDss_GetCount(docPtr, KIND_CODE[kind]), MAX_ENTRIES_PER_KIND);
  const entries: Uint8Array[] = [];
  let capacity = FIRST_BUFFER_BYTES;
  let buffer: Ptr | null = mem.alloc(capacity);
  try {
    for (let index = 0; index < count; index++) {
      // An entry that fits is read in one call: the store is walked once, the entry decoded once.
      const length = fn.EPDFDss_GetData(docPtr, KIND_CODE[kind], index, buffer, capacity);
      // A stream whose data can't be decoded reads as nothing: there is no entry to hand on.
      if (length <= 0) continue;
      if (length > capacity) {
        mem.free(buffer);
        buffer = null;
        capacity = length;
        buffer = mem.alloc(capacity);
        const written = fn.EPDFDss_GetData(docPtr, KIND_CODE[kind], index, buffer, capacity);
        if (written !== length) {
          throw new EngineError(
            EngineErrorCode.Unknown,
            `failed to read entry ${index} of the document's ${kind}`,
          );
        }
      }
      // A copy: the buffer is reused and freed.
      entries.push(new Uint8Array(mem.readBytes(buffer, length)));
    }
  } finally {
    if (buffer !== null) mem.free(buffer);
  }
  return entries;
}

/**
 * Store `entry` in the document's security store, as a stream of its own
 * named in the list of `kind`. The store and the list are made when they
 * are missing. The caller checked the entry and that the document doesn't
 * hold it yet.
 */
export function addToValidationStore(
  runtime: PdfRuntimeModule,
  docPtr: Ptr,
  kind: ValidationInfoKind,
  entry: Uint8Array,
): void {
  const { fn, mem } = runtime;
  const stored = withScratch(mem, entry.byteLength, (data) => {
    mem.writeBytes(data, entry);
    return fn.EPDFDss_Add(docPtr, KIND_CODE[kind], data, entry.byteLength);
  });
  if (stored === 0) {
    // The fork refuses a store it can't extend: a /DSS or a list of another type.
    throw new EngineError(
      EngineErrorCode.MalformedPdf,
      `the document's security store can't be extended: its /DSS or its list of ${kind} is not what the PDF standard says it is`,
    );
  }
}
