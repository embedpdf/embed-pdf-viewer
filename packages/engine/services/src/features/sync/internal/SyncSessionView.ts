import {
  ANNOTATION_RESOURCE_ROLES,
  EngineError,
  EngineErrorCode,
  annotationKey,
  encodeSyncKey,
  pageAnnotationOf,
  syncAnnotationOf,
  type Annotation,
  type AnnotationRef,
  type BundleLimits,
  type DocumentEventInit,
  type PdfCoordinates,
  type ResourceId,
  type SyncDocumentView,
  type SyncKey,
  type SyncRecord,
  type SyncShown,
} from '@embedpdf/engine-core/runtime';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import type { SyncOriginal } from './syncOriginal';
import type { SyncRecordStore } from './SyncRecordStore';
import type { DocumentSession } from '../../../document-session/DocumentSession';
import { AnnotationResourceCollector } from '../../annotations/AnnotationExporter';
import { RawAnnotationReader } from '../../annotations/RawAnnotationReader';
import type { FontRegistrar } from '../../fonts/FontRegistrar';
import { visibleBoxReader } from '../../pages/PagesReader';

/** What a document's sync knows of its keys, as the view reads them. */
export interface SyncKeyTable {
  /** The key an annotation has, or had when it was last in the document. */
  keyOfRef(ref: AnnotationRef): SyncKey | null;
  /** The annotation the document shows under `key`, by its key string. */
  refOfKey(key: string): AnnotationRef | null;
  /** Whether the file as opened holds an annotation under `key`. */
  cameWithFile(key: string): boolean;
  /** An annotation retained while it can be restored. */
  originalOf(key: string): SyncOriginal | undefined;
  /** An annotation that is gone, as it was when it was last in the document. */
  lastKnownOf(ref: AnnotationRef): SyncGone | null;
}

/** An annotation that is gone: its data in page space, and the ids of the bytes beside it. */
export interface SyncGone {
  readonly annotation: Annotation;
  readonly resources: SyncRecord['resources'];
}

/**
 * The document as sync reads it (`SyncDocumentView`), in page space, as
 * records are: each page read once from its dictionaries, until a write
 * changes it. A link maps to a key only through the annotation the
 * document shows under that key: a reply whose parent went, and a stale
 * `/IRT`, link to nothing.
 */
export class SyncSessionView implements SyncDocumentView {
  private readonly pages = new Map<number, Annotation[]>();
  private readonly shown = new Map<string, SyncShown | null>();
  private readonly writtenByRef = new Map<string, Annotation>();
  private prior?: SyncRecordStore;
  private readonly boxOf;
  /** The bytes of each resource this view read, by id. */
  readonly resources: AnnotationResourceCollector;

  constructor(
    private readonly runtime: PdfRuntimeModule,
    private readonly session: DocumentSession,
    private readonly fonts: FontRegistrar | undefined,
    private readonly table: SyncKeyTable,
    private readonly signal: AbortSignal,
    private readonly retained: ReadonlyMap<ResourceId, ArrayBuffer>,
    private singleRead = false,
  ) {
    this.boxOf = visibleBoxReader(runtime, session);
    this.resources = new AnnotationResourceCollector(runtime, session, UNLIMITED);
  }

  resourceBytesOf(id: ResourceId): number {
    const bytes = this.retained.get(id) ?? this.resources.byId[id];
    if (!bytes)
      throw new EngineError(EngineErrorCode.Unknown, `sync: missing retained resource ${id}`);
    return bytes.byteLength;
  }

  /** Use final values from simple writes and known parents from the prior store. */
  useWriteResults(
    events: readonly DocumentEventInit[],
    space: 'file' | 'page',
    prior: SyncRecordStore,
  ): void {
    const written: Annotation[] = [];
    for (const event of events) {
      if (event.type !== 'annotations.created' && event.type !== 'annotations.updated') return;
      if (event.annotation.subtype === 'popup') return;
      written.push(event.annotation);
    }
    for (const annotation of written) {
      const current =
        space === 'page'
          ? annotation
          : pageAnnotationOf(
              annotation as unknown as Annotation<PdfCoordinates>,
              this.boxOf(annotation.page),
              this.boxOf,
            );
      this.writtenByRef.set(annotationKey(current.ref), current);
    }
    this.prior = prior;
  }

  shownOf(key: string): SyncShown | null {
    if (this.shown.has(key)) return this.shown.get(key)!;
    const ref = this.table.refOfKey(key);
    const known =
      ref && !this.writtenByRef.has(annotationKey(ref)) ? this.prior?.get(key) : undefined;
    if (known?.data) return { data: known.data, resources: known.resources };
    const annotation = ref ? this.read(ref) : null;
    const shown = annotation ? this.shownOfAnnotation(annotation) : null;
    this.shown.set(key, shown);
    return shown;
  }

  linkedTo(key: string): readonly string[] {
    const ref = this.table.refOfKey(key);
    if (!ref) return [];
    const target = annotationKey(ref);
    const linked: string[] = [];
    for (const annotation of this.pageOf(ref.page.objectNumber)) {
      const links = [
        annotation.reply?.to,
        annotation.subtype === 'popup' ? annotation.parent : null,
      ];
      if (!links.some((link) => link && annotationKey(link) === target)) continue;
      const child = this.shownKeyOf(annotation.ref);
      if (child) linked.push(child);
    }
    return linked;
  }

  cameWithFile(key: string): boolean {
    return this.table.cameWithFile(key);
  }

  fileOf(key: string): SyncShown | null {
    if (!this.cameWithFile(key)) return null;
    const original = this.table.originalOf(key)?.file;
    if (!original)
      throw new EngineError(EngineErrorCode.Unknown, `sync: missing original of ${key}`);
    return original.shown;
  }

  /** The annotation `ref` names as the document holds it now, in page space; `null` when it is gone. */
  read(ref: AnnotationRef): Annotation | null {
    const written = this.writtenByRef.get(annotationKey(ref));
    if (written) return written;
    let pageAnnotations: Annotation[];
    try {
      // Read one target directly. Further lookups before the next write share a page read.
      if (this.singleRead && !this.pages.has(ref.page.objectNumber)) {
        this.singleRead = false;
        const row = new RawAnnotationReader(this.runtime, this.session, this.fonts).readOne(
          ref,
          this.signal,
        );
        const annotation = pageAnnotationOf(row, this.boxOf(ref.page), this.boxOf);
        this.writtenByRef.set(annotationKey(ref), annotation);
        return annotation;
      }
      pageAnnotations = this.pageOf(ref.page.objectNumber);
    } catch (error) {
      // A page that is gone holds nothing.
      if (EngineError.is(error) && error.code === EngineErrorCode.NotFound) return null;
      throw error;
    }
    const wanted = annotationKey(ref);
    return pageAnnotations.find((annotation) => annotationKey(annotation.ref) === wanted) ?? null;
  }

  /** The annotation `ref` names now, or as it was when it was last in the document. */
  readOrLastKnown(ref: AnnotationRef): Annotation | null {
    return this.read(ref) ?? this.table.lastKnownOf(ref)?.annotation ?? null;
  }

  /** The ids of the bytes beside an annotation the document shows, or showed when it was last in it. */
  resourcesOf(annotation: Annotation): SyncRecord['resources'] {
    if (!ANNOTATION_RESOURCE_ROLES[annotation.subtype]) return {};
    if (!this.read(annotation.ref)) return this.table.lastKnownOf(annotation.ref)?.resources ?? {};
    return this.resources.of(annotation);
  }

  /** The key the document shows `ref` under; `null` when it shows another annotation under that key, or none. */
  shownKeyOf(ref: AnnotationRef): string | null {
    const key = this.table.keyOfRef(ref);
    if (!key) return null;
    const text = encodeSyncKey(key);
    const shown = this.table.refOfKey(text);
    return shown && annotationKey(shown) === annotationKey(ref) ? text : null;
  }

  /** `annotation` as a record carries it. */
  shownOfAnnotation(annotation: Annotation): SyncShown {
    return {
      data: syncAnnotationOf(
        annotation,
        (ref) => (this.shownKeyOf(ref) ? this.table.keyOfRef(ref) : null),
        (ref) => this.readOrLastKnown(ref),
      ),
      resources: this.resourcesOf(annotation),
    };
  }

  /** A write changed `page`: read it again. */
  forget(page: number): void {
    this.prior = undefined;
    this.writtenByRef.clear();
    this.pages.delete(page);
    this.shown.clear();
    // A batch compares each update against the PDF left by the previous write.
    // Give that comparison a fresh single read instead of listing the page again.
    this.singleRead = true;
  }

  private pageOf(page: number): Annotation[] {
    let annotations = this.pages.get(page);
    if (!annotations) {
      const read = new RawAnnotationReader(this.runtime, this.session, this.fonts).listOne(
        page,
        this.signal,
        'annotations',
      ).annotations;
      annotations = read.map((annotation) =>
        pageAnnotationOf(annotation, this.boxOf(annotation.ref.page), this.boxOf),
      );
      this.pages.set(page, annotations);
    }
    return annotations;
  }
}

/**
 * What the bytes beside the records may reach: no limit. A local write
 * keeps the limits its own job checks, and a snapshot is not cut off. The
 * largest whole number a read passes on exactly, for the reads that hand
 * their limit to the engine.
 */
export const UNLIMITED: BundleLimits = Object.freeze({
  bundleBytes: Number.MAX_SAFE_INTEGER,
  manifestBytes: Number.MAX_SAFE_INTEGER,
  items: Number.MAX_SAFE_INTEGER,
  pages: Number.MAX_SAFE_INTEGER,
  resources: Number.MAX_SAFE_INTEGER,
  resourceBytes: Number.MAX_SAFE_INTEGER,
  imagePixels: Number.MAX_SAFE_INTEGER,
});
