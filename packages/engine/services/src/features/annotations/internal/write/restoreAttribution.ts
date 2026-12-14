import type { AttachmentFileInfo } from '@embedpdf/engine-core/runtime';
import type { PdfFunctions, PdfRuntimeMemory, Ptr } from '@embedpdf/engine-runtime';

import {
  writeAnnotationAuthor,
  writeAnnotationCreated,
  writeAnnotationModified,
} from './writeAnnotationBase';
import {
  applyEmbedMetadataExactly,
  applyEmbedMetadataOnRestore,
  type RestoredEmbedMetadata,
} from './writeEmbedMetadata';
import { formatPdfDate } from '../../../../shared/pdf-date';

/** The attribution a restoring import writes: the fields a read returned, as they are. */
export interface RestoredAttribution extends RestoredEmbedMetadata {
  readonly author: string | null;
  readonly createdAt: string | null;
  readonly modifiedAt: string | null;
}

/**
 * Write the attribution an annotation had, instead of stamping the session
 * on the imported record: `/T`, `/CreationDate` and `/M` as given, `null` as
 * absent, the dates keeping their offsets; and `/EMBD_Metadata` with
 * `importedBy`. It runs last, so `/M` is the date the annotation had, not the
 * time of the import.
 */
export function restoreAttribution(
  fn: PdfFunctions,
  mem: PdfRuntimeMemory,
  annotPtr: Ptr,
  from: RestoredAttribution,
  importedBy: string | undefined,
): void {
  if (from.author === null) fn.EPDFAnnot_RemoveKey(annotPtr, 'T');
  else writeAnnotationAuthor(fn, mem, annotPtr, from.author);
  if (from.createdAt === null) fn.EPDFAnnot_RemoveKey(annotPtr, 'CreationDate');
  else writeAnnotationCreated(fn, mem, annotPtr, from.createdAt);
  if (from.modifiedAt === null) fn.EPDFAnnot_RemoveKey(annotPtr, 'M');
  else writeAnnotationModified(fn, mem, annotPtr, from.modifiedAt);
  applyEmbedMetadataOnRestore(fn, mem, annotPtr, from, importedBy);
}

/** An annotation's whole attribution, `importedBy` included: what a write from another device carries. */
export interface ExactAttribution extends RestoredAttribution {
  readonly importedBy: string | null;
  readonly fileDates?: Pick<AttachmentFileInfo, 'createdAt' | 'modifiedAt'>;
}

/**
 * Write the attribution exactly as given, over what the annotation has:
 * `/T`, `/CreationDate`, `/M` and every `/EMBD_Metadata` field, each
 * removed where it is `null`. It runs last, as {@link restoreAttribution}
 * does.
 */
export function writeExactAttribution(
  fn: PdfFunctions,
  mem: PdfRuntimeMemory,
  annotPtr: Ptr,
  from: ExactAttribution,
): void {
  if (from.author === null) fn.EPDFAnnot_RemoveKey(annotPtr, 'T');
  else writeAnnotationAuthor(fn, mem, annotPtr, from.author);
  if (from.createdAt === null) fn.EPDFAnnot_RemoveKey(annotPtr, 'CreationDate');
  else writeAnnotationCreated(fn, mem, annotPtr, from.createdAt);
  if (from.modifiedAt === null) fn.EPDFAnnot_RemoveKey(annotPtr, 'M');
  else writeAnnotationModified(fn, mem, annotPtr, from.modifiedAt);
  applyEmbedMetadataExactly(fn, mem, annotPtr, from);
  if (from.fileDates) restoreFileDates(fn, mem, annotPtr, from.fileDates);
}

/**
 * An attached file's `/Params` dates, as the copy had them: facts about the
 * file, carried whoever the import stamps. Writing new bytes stamps the
 * current time on creation and replacement. A missing date keeps that
 * default because the runtime cannot remove a `/Params` entry.
 */
export function restoreFileDates(
  fn: PdfFunctions,
  mem: PdfRuntimeMemory,
  annotPtr: Ptr,
  file: Pick<AttachmentFileInfo, 'createdAt' | 'modifiedAt'>,
): void {
  const attachmentPtr = fn.EPDFAnnot_GetFileAttachmentForWrite(annotPtr);
  if (!attachmentPtr) return;
  for (const [key, value] of [
    ['CreationDate', file.createdAt],
    ['ModDate', file.modifiedAt],
  ] as const) {
    if (!value) continue;
    const valuePtr = mem.writeU16String(formatPdfDate(value));
    try {
      fn.FPDFAttachment_SetStringValue(attachmentPtr, key, valuePtr);
    } finally {
      mem.free(valuePtr);
    }
  }
}
