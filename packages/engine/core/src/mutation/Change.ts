import type { AnnotationListMutationMeta } from './AnnotationListMutationMeta';
import type {
  AttachmentCreateResult,
  AttachmentDeleteResult,
  AttachmentRestoreResult,
} from './AttachmentMutationResults';
import type {
  AnnotationCreateResult,
  AnnotationDeleteResult,
  AnnotationReorderResult,
  AnnotationUpdateResult,
} from './AnnotationMutationResults';
import type { CustomMetadataUpdateResult } from './CustomMetadataUpdateResult';
import type {
  FormCalculationsReorderResult,
  FormFieldCreateResult,
  FormFieldDeleteResult,
  FormFieldUpdateResult,
  FormMutationMeta,
  FormResetResult,
  FormSetValueResult,
  FormWidgetDeleteResult,
  FormWidgetLinkResult,
  FormWidgetRestoreResult,
  FormWidgetsReorderResult,
  FormWidgetUpdateResult,
} from './FormMutationResults';
import type {
  AnnotationPosition,
  FieldPosition,
  OutlinePosition,
  PagePosition,
} from './ListPosition';
import type { MetadataUpdateResult } from './MetadataUpdateResult';
import type { MutationMeta } from './MutationMeta';
import type {
  OutlineCreateResult,
  OutlineDeleteResult,
  OutlineMoveResult,
  OutlineRestoreResult,
  OutlineUpdateResult,
} from './OutlineMutationResults';
import type { PageDeleteResult } from './PageDeleteResult';
import type { PageInsertBlankSpec } from './PageInsertBlankInput';
import type { PageInsertResult } from './PageInsertResult';
import type { PageReorderResult } from './PageReorderResult';
import type { PageRestoreResult } from './PageRestoreResult';
import type { PageRotateResult } from './PageRotateResult';
import type { PageScaleResult } from './PageScaleResult';
import type { Annotation, AnnotationDraft, AnnotationPatch } from '../annotation/kinds';
import type { WidgetAnnotation, WidgetPatch } from '../annotation/kinds/widget';
import type { AnnotationActor } from '../auth/scope/types';
import {
  annotationResourceBuffers,
  hasAnnotationResources,
  resolveAnnotationResources,
  resolvePictureBytes,
  withFileFromResource,
  type AnnotationResources,
  type ResourceBytes,
  type WireAnnotationResources,
} from '../annotation/resources';
import type { AttachmentFileBase, AttachmentRef } from '../dto/Attachment';
import type { CustomMetadataPatch } from '../dto/CustomMetadataPatch';
import type { OutlineItemDraft, OutlineItemPatch } from '../dto/DocumentOutline';
import type { PdfMeasure } from '../dto/Measure';
import type { MetadataPatch } from '../dto/MetadataPatch';
import type { SerializedEngineError } from '../errors/EngineError';
import type { FormFieldDraft, WidgetPlacement } from '../forms/draft';
import type { FormFieldDisplay } from '../forms/effects';
import type { FormField } from '../forms/field';
import type { FormFieldPatch } from '../forms/patch';
import type { FormFieldValue } from '../forms/value';
import type { PdfRotation } from '../geometry/primitives';
import type { AnnotationRef } from '../identity/AnnotationRef';
import type { FormFieldRef } from '../identity/FormFieldRef';
import type { OutlineItemRef } from '../identity/OutlineItemRef';
import type { PageRef } from '../identity/PageRef';
import type { Coordinates, PageCoordinates } from '../pageSpace/coordinates';
import { resolveSignatureAppearance, signatureAppearanceBytes } from '../signature/appearance';
import type { SignatureAppearance } from '../signature/types';
import type { WireAnnotationBundle } from '../transfer/AnnotationBundle';
import type { AnnotationCopyResult } from '../transfer/annotationCopy';
import type { AnnotationImportResult } from '../transfer/annotationImport';
import type { WireFormBundle } from '../transfer/FormBundle';
import type { FormCopyResult } from '../transfer/formCopy';
import type { FormImportResult, FormValuesImportResult } from '../transfer/formImport';
import type { FormRepeatAs, FormRepeatResult } from '../transfer/formRepeat';
import type { BundleImportPages } from '../transfer/bundle';
import type { BundleLimits } from '../transfer/bundleLimits';

/**
 * One user action, applied as one transaction (`doc.apply`): its ops in
 * order, all of them or none; or the reverse of an earlier change.
 *
 * A change is one entry everywhere: one audit row, one burst of events that
 * share `origin.tx`, and one undo step. `R` is how resources travel: what a
 * caller passes (`AnnotationResources`), or bytes on the wire.
 */
export type Change<C extends Coordinates = PageCoordinates, R = AnnotationResources> =
  | { readonly ops: readonly ChangeOp<C, R>[] }
  /**
   * The reverse of the change this names (its `opId`), as the engine
   * recorded it when that change ran. It applies where the document still
   * shows what that change set, and lists what it left alone (`skipped`).
   */
  | { readonly undoOf: string };

/**
 * One op of a change: exactly the parameters of its single verb. A create
 * that names its object number (from `doc.objectNumbers`) can be referred to
 * by later ops of the same change, by its final ref.
 *
 * `expect` says what the op assumes the document holds now, in the shape of
 * what it writes: an update's `expect` is a patch of the values the fields
 * must have. When the document doesn't match, the whole change is refused
 * with `ChangeConflict`. Without it, the last write wins.
 * A reorder takes none: its position names a neighbour, so it keeps its
 * meaning when other rows came and went.
 */
export type ChangeOp<C extends Coordinates = PageCoordinates, R = AnnotationResources> =
  | {
      readonly type: 'annotations.create';
      readonly page: PageRef;
      readonly data: AnnotationDraft<C>;
      readonly objectNumber?: number;
      readonly resources?: R;
    }
  | {
      readonly type: 'annotations.update';
      readonly ref: AnnotationRef;
      readonly patch: AnnotationPatch<C>;
      readonly resources?: R;
      readonly expect?: AnnotationPatch<C>;
    }
  | {
      readonly type: 'annotations.delete';
      readonly ref: AnnotationRef;
      readonly expect?: AnnotationPatch<C>;
    }
  | {
      /** Stacking order: the annotations go together to `position` among the page's annotations. */
      readonly type: 'annotations.reorder';
      readonly page: PageRef;
      readonly refs: readonly AnnotationRef[];
      readonly position: AnnotationPosition;
    }
  | {
      /**
       * Copies of annotations of this document (`doc.annotations.copy`):
       * each on its own page or on `page`, moved by `offset`, which is in
       * page points from the top-left in either space. `objectNumbers`
       * names each copy, in the order of `refs`.
       */
      readonly type: 'annotations.copy';
      readonly refs: readonly AnnotationRef[];
      readonly page?: PageRef;
      readonly offset?: { readonly x: number; readonly y: number };
      readonly objectNumbers?: readonly number[];
    }
  | {
      readonly type: 'forms.setValue';
      readonly field: FormFieldRef;
      readonly value: FormFieldValue;
      readonly expect?: FormFieldValue;
    }
  | {
      readonly type: 'forms.setDisplay';
      readonly field: FormFieldRef;
      readonly display: FormFieldDisplay;
    }
  | {
      readonly type: 'forms.setAppearanceText';
      readonly field: FormFieldRef;
      readonly text: string;
    }
  | {
      readonly type: 'forms.reset';
      /** The fields to reset; every field without it. */
      readonly fields?: readonly FormFieldRef[];
    }
  | {
      readonly type: 'forms.create';
      readonly draft: FormFieldDraft<C>;
      readonly objectNumber?: number;
      /** The object numbers its widgets get, in `draft.widgets` order. */
      readonly widgetObjectNumbers?: readonly number[];
    }
  | {
      /**
       * Copies of fields of this document (`doc.forms.copy`): each a new
       * field with its source's widgets, on their own pages or on `page`,
       * moved by `offset`, which is in page points from the top-left in
       * either space. `widgets` names the widgets to copy when it isn't
       * every one of the fields'. `values` (default `true`) gives each copy
       * its source's value. `objectNumbers` names the copies: for each field
       * in order, its own number, then one for each of its widgets copied.
       */
      readonly type: 'forms.copy';
      readonly fields: readonly FormFieldRef[];
      readonly widgets?: readonly AnnotationRef[];
      readonly page?: PageRef;
      readonly offset?: { readonly x: number; readonly y: number };
      readonly values?: boolean;
      readonly objectNumbers?: readonly number[];
    }
  | {
      /**
       * A field shown at the same place on more pages (`doc.forms.repeat`):
       * on every page for `'all'`, read when the op is applied, or on the
       * pages named. `as` says what each page gets, one more widget of the
       * field (`'boxes'`) or a new field (`'fields'`); left out, it follows
       * what the field holds. `objectNumbers` names the copies: as boxes
       * one for each new widget, then one more for a field whose dictionary
       * is its widget's too; as fields, for each page the new field's own,
       * then one for each of its widgets.
       */
      readonly type: 'forms.repeat';
      readonly field: FormFieldRef;
      readonly pages: 'all' | readonly PageRef[];
      readonly as?: FormRepeatAs;
      readonly objectNumbers?: readonly number[];
    }
  | {
      readonly type: 'forms.update';
      readonly field: FormFieldRef;
      readonly patch: FormFieldPatch;
      readonly expect?: FormFieldPatch;
    }
  | {
      readonly type: 'forms.delete';
      readonly field: FormFieldRef;
      readonly expect?: FormFieldPatch;
    }
  | {
      readonly type: 'forms.addWidget';
      readonly field: FormFieldRef;
      readonly placement: WidgetPlacement<C>;
      readonly objectNumber?: number;
      /** The number the widget split off a merged field gets, when the field is merged. */
      readonly splitObjectNumber?: number;
    }
  | {
      readonly type: 'forms.removeWidget';
      readonly field: FormFieldRef;
      readonly widget: AnnotationRef;
    }
  | {
      /** The widget leaves its page, and its field when it has one. */
      readonly type: 'forms.deleteWidget';
      readonly widget: AnnotationRef;
      readonly expect?: WidgetPatch<C>;
    }
  | {
      /** The calculation order: the fields go together to `position` in it. */
      readonly type: 'forms.reorderCalculations';
      readonly fields: readonly FormFieldRef[];
      readonly position: FieldPosition;
    }
  | {
      /** Stacking order: the widgets go together to `position` among the page's widgets. */
      readonly type: 'forms.reorderWidgets';
      readonly page: PageRef;
      readonly widgets: readonly AnnotationRef[];
      readonly position: AnnotationPosition;
    }
  | {
      /** A widget's place and look: what `annotations.update` takes for a widget. */
      readonly type: 'forms.updateWidget';
      readonly widget: AnnotationRef;
      readonly patch: WidgetPatch<C>;
      readonly expect?: WidgetPatch<C>;
    }
  | {
      /** A mark drawn into a signature field without signing; `null` takes it out. */
      readonly type: 'forms.setSignatureAppearance';
      readonly field: FormFieldRef;
      readonly appearance: SignatureAppearance | null;
    }
  | {
      /**
       * A push button's image (a PNG, a JPEG or a one-page PDF), in every
       * widget of the field; `null` takes it out.
       */
      readonly type: 'forms.setButtonImage';
      readonly field: FormFieldRef;
      readonly image: ResourceBytes | null;
    }
  | {
      readonly type: 'metadata.update';
      readonly patch: MetadataPatch;
      readonly expect?: MetadataPatch;
    }
  | {
      readonly type: 'metadata.updateCustom';
      readonly patch: CustomMetadataPatch;
    }
  | {
      /**
       * A new outline item under `parent` (`null`: the top level), at
       * `position` among its children: at the end when left out.
       */
      readonly type: 'outline.create';
      readonly parent: OutlineItemRef | null;
      readonly position?: OutlinePosition;
      readonly data: OutlineItemDraft<C['destination']>;
      readonly objectNumber?: number;
    }
  | {
      readonly type: 'outline.update';
      readonly ref: OutlineItemRef;
      readonly patch: OutlineItemPatch<C['destination']>;
      readonly expect?: OutlineItemPatch<C['destination']>;
    }
  | {
      /**
       * The items go together, in the order given and each with the items
       * under it, under `parent` (`null`: the top level), at `position` among
       * its children.
       */
      readonly type: 'outline.move';
      readonly refs: readonly OutlineItemRef[];
      readonly parent: OutlineItemRef | null;
      readonly position: OutlinePosition;
    }
  | {
      /** The item goes, with the items under it. */
      readonly type: 'outline.delete';
      readonly ref: OutlineItemRef;
      readonly expect?: OutlineItemPatch<C['destination']>;
    }
  | {
      /** Every page gets `rotation`, its display rotation from now on. */
      readonly type: 'pages.rotate';
      readonly pages: readonly PageRef[];
      readonly rotation: PdfRotation;
    }
  | {
      /**
       * Every page gets `measure` as its own scale: the one viewport the
       * engine writes, over the visible page. `null` removes it. Other
       * viewports stay as they are. `measure` is in page space (its origin):
       * each page takes it on its own visible box.
       */
      readonly type: 'pages.setScale';
      readonly pages: readonly PageRef[];
      readonly measure: PdfMeasure | null;
    }
  | {
      /** The pages go together, in the order given, to `position`. */
      readonly type: 'pages.reorder';
      readonly pages: readonly PageRef[];
      readonly position: PagePosition;
    }
  | {
      /** The pages go, with their annotations. A document keeps at least one page. */
      readonly type: 'pages.delete';
      readonly pages: readonly PageRef[];
    }
  | {
      /**
       * `spec.count` blank pages at `position` (the end when left out), each at
       * the number `objectNumbers` gives it, in order, when it gives one.
       */
      readonly type: 'pages.insertBlank';
      readonly spec: PageInsertBlankSpec;
      readonly position?: PagePosition;
      readonly objectNumbers?: readonly number[];
    }
  | {
      /**
       * Every page of the PDF `source`, copied in at `position` (the end when
       * left out), each at the number `objectNumbers` gives it, in order, when
       * it gives one.
       */
      readonly type: 'pages.insert';
      readonly source: Uint8Array;
      readonly position?: PagePosition;
      readonly objectNumbers?: readonly number[];
    }
  | {
      /**
       * A copy of each of `pages`, in the order given, at `position` (the end
       * when left out), each at the number `objectNumbers` gives it, in order,
       * when it gives one. The copies bring the pages' annotations, and their
       * form fields as fields of their own (a name the document uses gets a
       * free one, as an insert's do).
       */
      readonly type: 'pages.copy';
      readonly pages: readonly PageRef[];
      readonly position?: PagePosition;
      readonly objectNumbers?: readonly number[];
    }
  | {
      /**
       * A file embedded in the document (`/EmbeddedFiles`), under its name:
       * the name is its key, and a name another file has is refused.
       */
      readonly type: 'attachments.create';
      readonly file: AttachmentFileBase;
      /** Its bytes, as the `file` resource. */
      readonly resources: R;
    }
  | { readonly type: 'attachments.delete'; readonly ref: AttachmentRef };

/**
 * An import, as the one op of its change: `doc.annotations.import` runs it,
 * so the import is kept under its `opId` with the record that undoes it,
 * like any change. Only the import verb makes one: `doc.apply` takes no
 * import, so writing restored attribution stays the import's.
 */
export interface AnnotationImportOp {
  readonly type: 'annotations.import';
  /** In page space, its resources as bytes. */
  readonly bundle: WireAnnotationBundle;
  readonly pages?: BundleImportPages;
  readonly attribution: 'restore' | 'stamp';
  /**
   * Who `'stamp'` attributes each annotation to, as a create does, and whose
   * user `'restore'` records as `importedBy`.
   */
  readonly actor?: AnnotationActor;
  readonly limits: BundleLimits;
}

/**
 * A form import, as the one op of its change: `doc.forms.import` (the
 * design) or `doc.forms.importValues` (the values). Like an annotation
 * import, only its verb makes one.
 */
export interface FormImportOp {
  readonly type: 'forms.import' | 'forms.importValues';
  /** In page space, its resources as bytes. */
  readonly bundle: WireFormBundle;
  /** A design import's: where each page of the bundle goes. */
  readonly pages?: BundleImportPages;
  readonly attribution: 'restore' | 'stamp';
  /** A design import's: whether each field gets the bundle's value. */
  readonly values?: boolean;
  /**
   * Whom `'stamp'` makes the creator, as `create` does, and whose user
   * `'restore'` records as `importedBy`.
   */
  readonly actor?: AnnotationActor;
  readonly limits: BundleLimits;
  /**
   * A design import's: whether the caller holds `doc.forms.script`, which
   * the verb checked. Without it, scripts, submits and links are left out.
   */
  readonly mayScript?: boolean;
}

/** An op of a change the engine runs and records: one `doc.apply` takes, or an import. */
export type RecordedOp<C extends Coordinates = PageCoordinates, R = AnnotationResources> =
  | ChangeOp<C, R>
  | AnnotationImportOp
  | FormImportOp;

/** A change as the engine runs and records it: its ops, an import among them, or an undo. */
export type RecordedChange<C extends Coordinates = PageCoordinates, R = AnnotationResources> =
  | { readonly ops: readonly RecordedOp<C, R>[] }
  | { readonly undoOf: string };

/** What an item can be: an op's type, an import's, or a restore (only in an undo). */
export type ChangeItemType =
  | RecordedOp['type']
  | 'annotations.restore'
  | 'forms.restore'
  | 'forms.restoreWidget'
  | 'outline.restore'
  | 'pages.restore'
  | 'attachments.restore';

/**
 * An op an undo left alone entirely: the document no longer showed what the
 * change being undone had set (someone changed it since, replied to it, or
 * deleted it), so nothing was written and no event published. `op` is the
 * item it would have been.
 */
export interface SkippedChangeItem {
  type: 'skipped';
  op: ChangeItemType;
  meta: MutationMeta;
}

/**
 * What one op did: its single verb's result, with the op's `type`; or, in an
 * undo, an op it left alone (`SkippedChangeItem`). An undo's update items list
 * in `skipped` the fields they left alone, and its restore items name what
 * came back.
 */
export type ChangeItem<C extends Coordinates = PageCoordinates> =
  | ({ type: 'annotations.create'; page: PageRef } & AnnotationCreateResult<C>)
  | ({
      type: 'annotations.update';
      page: PageRef;
      /** The fields an undo left alone: they no longer showed what the change had set. */
      skipped?: readonly string[];
    } & AnnotationUpdateResult<C>)
  | ({ type: 'annotations.delete'; page: PageRef } & AnnotationDeleteResult)
  | ({ type: 'annotations.reorder'; page: PageRef } & AnnotationReorderResult)
  | ({ type: 'annotations.copy' } & AnnotationCopyResult<C>)
  /** An import's answer: only `doc.annotations.import` answers one. */
  | ({ type: 'annotations.import' } & AnnotationImportResult<C>)
  /** A form import's answer: only `doc.forms.import` and `doc.forms.importValues` answer one. */
  | ({ type: 'forms.import' } & FormImportResult<C>)
  | ({ type: 'forms.importValues' } & FormValuesImportResult<C>)
  | {
      type: 'annotations.restore';
      page: PageRef;
      /** What came back, in `/Annots` order: the annotation first, then what went with it. */
      annotations: Annotation<C>[];
      meta: AnnotationListMutationMeta;
    }
  | ({ type: 'forms.setValue' } & FormSetValueResult<C>)
  | ({ type: 'forms.setDisplay' } & FormFieldUpdateResult<C>)
  | ({ type: 'forms.setAppearanceText' } & FormFieldUpdateResult<C>)
  | ({
      type: 'forms.reset';
      /** The fields an undo left alone, by name. */
      skipped?: readonly string[];
    } & FormResetResult<C>)
  | ({ type: 'forms.create' } & FormFieldCreateResult<C>)
  | ({ type: 'forms.copy' } & FormCopyResult<C>)
  | ({
      type: 'forms.repeat';
      /**
       * An undo of a repeat: what it made is gone again. As boxes,
       * `meta.changedWidgets` names the widgets that went; as fields,
       * `fields` holds the fields that went, each as it was.
       */
      undone?: boolean;
    } & FormRepeatResult<C>)
  | ({
      type: 'forms.update';
      /** The properties an undo left alone: they no longer showed what the change had set. */
      skipped?: readonly string[];
    } & FormFieldUpdateResult<C>)
  | ({ type: 'forms.delete' } & FormFieldDeleteResult)
  | {
      type: 'forms.restore';
      field: FormField<C>;
      widgets: WidgetAnnotation<C>[];
      meta: FormMutationMeta;
    }
  | ({ type: 'forms.setSignatureAppearance' } & FormFieldUpdateResult<C>)
  | ({ type: 'forms.setButtonImage' } & FormFieldUpdateResult<C>)
  | ({ type: 'forms.addWidget' } & FormWidgetLinkResult<C>)
  | ({ type: 'forms.removeWidget' } & FormWidgetLinkResult<C>)
  | ({ type: 'forms.deleteWidget' } & FormWidgetDeleteResult<C>)
  | ({ type: 'forms.restoreWidget' } & FormWidgetRestoreResult<C>)
  | ({ type: 'forms.reorderWidgets' } & FormWidgetsReorderResult)
  | ({ type: 'forms.reorderCalculations' } & FormCalculationsReorderResult)
  | ({
      type: 'forms.updateWidget';
      /** The fields an undo left alone: they no longer showed what the change had set. */
      skipped?: readonly string[];
    } & FormWidgetUpdateResult<C>)
  | ({
      type: 'metadata.update';
      /** The entries an undo left alone. */
      skipped?: readonly string[];
    } & MetadataUpdateResult)
  | ({
      type: 'metadata.updateCustom';
      /** The keys an undo left alone. */
      skipped?: readonly string[];
    } & CustomMetadataUpdateResult)
  | ({ type: 'outline.create' } & OutlineCreateResult<C['destination']>)
  | ({
      type: 'outline.update';
      /** The fields an undo left alone: they no longer showed what the change had set. */
      skipped?: readonly string[];
    } & OutlineUpdateResult<C['destination']>)
  | ({ type: 'outline.move' } & OutlineMoveResult)
  | ({ type: 'outline.delete' } & OutlineDeleteResult)
  /** An undo of a delete: the items it brought back. */
  | ({ type: 'outline.restore' } & OutlineRestoreResult<C['destination']>)
  | ({
      type: 'pages.rotate';
      /** The pages turned, and the rotation each has now. */
      pages: PageRef[];
      rotation: PdfRotation;
    } & PageRotateResult<C>)
  | ({
      type: 'pages.setScale';
      /** The pages, and the scale each has now. */
      pages: PageRef[];
      measure: PdfMeasure | null;
    } & PageScaleResult<C>)
  | ({ type: 'pages.reorder' } & PageReorderResult<C>)
  | ({
      type: 'pages.delete';
      /** The pages that went, in the order they had. */
      pages: PageRef[];
    } & PageDeleteResult<C>)
  | ({ type: 'pages.insertBlank' } & PageInsertResult<C>)
  | ({ type: 'pages.insert' } & PageInsertResult<C>)
  | ({ type: 'pages.copy' } & PageInsertResult<C>)
  /** An undo of a delete, or a redo of an insert: the pages it brought back. */
  | ({ type: 'pages.restore' } & PageRestoreResult<C>)
  | ({ type: 'attachments.create' } & AttachmentCreateResult)
  | ({ type: 'attachments.delete' } & AttachmentDeleteResult)
  /** An undo of a delete, or a redo of a create: the file it brought back. */
  | ({ type: 'attachments.restore' } & AttachmentRestoreResult)
  | SkippedChangeItem;

/** Whether an item is an op an undo left alone entirely. */
export function isSkippedItem<C extends Coordinates>(
  item: ChangeItem<C>,
): item is SkippedChangeItem {
  return item.type === 'skipped';
}

/**
 * Whether an item wrote to the document: not an op an undo left alone, nor
 * an import that left every row of its bundle out, nor a copy that left
 * every annotation or field out, nor a repeat with no page to go on.
 */
export function itemWrote<C extends Coordinates>(item: ChangeItem<C>): boolean {
  switch (item.type) {
    case 'skipped':
      return false;
    case 'annotations.import':
    case 'annotations.copy':
      return item.annotations.length > 0;
    case 'forms.import':
    case 'forms.importValues':
    case 'forms.copy':
      return item.fields.length > 0;
    case 'forms.repeat':
      // No page that got anything: no field was written.
      return item.meta.changedFields.length > 0;
    default:
      return true;
  }
}

/** What `doc.apply` resolves. */
export interface ChangeResult<C extends Coordinates = PageCoordinates> {
  /** One per op, in op order; for an undo, one per op of the reverse. */
  items: ChangeItem<C>[];
  /**
   * Every page the change touched, the cloud's cache delta, the change's
   * `opId` (what `{ undoOf }` names), whether it can be undone, and what
   * its ops drew with no font (each item's `meta` says it for its op).
   */
  meta: MutationMeta;
}

/** Whether a change is an undo (`{ undoOf }`) rather than a list of ops. */
export function isUndoChange<C extends Coordinates, R>(
  change: RecordedChange<C, R>,
): change is { readonly undoOf: string } {
  return 'undoOf' in change;
}

/**
 * One change's answer from the server (`POST …/changes`): applied with its
 * result, or refused with the error. A change asked again gets the same
 * answer.
 */
export type ChangeAnswer =
  | { readonly opId: string; readonly status: 'applied'; readonly result: ChangeResult }
  | { readonly opId: string; readonly status: 'refused'; readonly error: SerializedEngineError };

/**
 * The object numbers a change's creates name: each must be one its editing
 * session holds. An undo names none; what it restores keeps its numbers.
 */
export function objectNumbersNamedBy<C extends Coordinates, R>(
  change: RecordedChange<C, R>,
): number[] {
  if (isUndoChange(change)) return [];
  const named: number[] = [];
  for (const op of change.ops) {
    switch (op.type) {
      case 'annotations.create':
        if (op.objectNumber !== undefined) named.push(op.objectNumber);
        break;
      case 'annotations.copy':
        named.push(...(op.objectNumbers ?? []));
        break;
      case 'forms.create':
        if (op.objectNumber !== undefined) named.push(op.objectNumber);
        named.push(...(op.widgetObjectNumbers ?? []));
        break;
      case 'forms.copy':
      case 'forms.repeat':
        named.push(...(op.objectNumbers ?? []));
        break;
      case 'forms.addWidget':
        if (op.objectNumber !== undefined) named.push(op.objectNumber);
        if (op.splitObjectNumber !== undefined) named.push(op.splitObjectNumber);
        break;
      case 'outline.create':
        if (op.objectNumber !== undefined) named.push(op.objectNumber);
        break;
      case 'pages.insertBlank':
      case 'pages.insert':
      case 'pages.copy':
        named.push(...(op.objectNumbers ?? []));
        break;
      default:
        break;
    }
  }
  return named;
}

/**
 * The object numbers a change's ops refer to: every `{ kind: 'objectNumber' }`
 * ref anywhere in them, the annotation or field an op writes and the parent
 * a reply names among them. A change that refers to a number only a refused
 * change creates can't apply. An undo refers to none: it names its change.
 */
export function objectNumbersReferencedBy<C extends Coordinates, R>(
  change: RecordedChange<C, R>,
): number[] {
  if (isUndoChange(change)) return [];
  const referenced = new Set<number>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return;
    const record = value as Record<string, unknown>;
    if (record.kind === 'objectNumber' && typeof record.objectNumber === 'number') {
      referenced.add(record.objectNumber);
    }
    for (const field of Object.values(record)) visit(field);
  };
  change.ops.forEach(visit);
  return [...referenced];
}

/**
 * A change with bytes it owns, ready to send: each op's resources copied
 * (`resolveAnnotationResources`), a file attachment's `file` completed from
 * its `File` (`withFileFromResource`), a signature appearance copied.
 * `buffers` lists every copy, for a worker's transfer list. The caller's
 * bytes are only read.
 */
export async function resolveChangeResources(change: Change): Promise<{
  change: Change<PageCoordinates, WireAnnotationResources>;
  buffers: ArrayBuffer[];
}> {
  if (isUndoChange(change)) return { change, buffers: [] };
  const buffers: ArrayBuffer[] = [];
  const ops: ChangeOp<PageCoordinates, WireAnnotationResources>[] = [];
  for (const op of change.ops) {
    switch (op.type) {
      case 'annotations.create': {
        const { resources, ...rest } = op;
        const wire = await resolveAnnotationResources(resources);
        buffers.push(...annotationResourceBuffers(wire));
        ops.push({
          ...rest,
          data: withFileFromResource(op.data, resources),
          ...(hasAnnotationResources(wire) ? { resources: wire } : {}),
        });
        break;
      }
      case 'annotations.update': {
        const { resources, ...rest } = op;
        const wire = await resolveAnnotationResources(resources);
        buffers.push(...annotationResourceBuffers(wire));
        ops.push({ ...rest, ...(hasAnnotationResources(wire) ? { resources: wire } : {}) });
        break;
      }
      case 'forms.setSignatureAppearance': {
        const appearance = await resolveSignatureAppearance(op.appearance);
        const mark = signatureAppearanceBytes(appearance);
        if (mark) buffers.push(mark.bytes.buffer as ArrayBuffer);
        ops.push({ ...op, appearance });
        break;
      }
      case 'forms.setButtonImage': {
        // Checked as a stamp's picture is: bytes that aren't PNG, JPEG or PDF are refused here.
        const image = op.image === null ? null : await resolvePictureBytes(op.image, 'the image');
        if (image) buffers.push(image);
        ops.push({ ...op, image: image ? new Uint8Array(image) : null });
        break;
      }
      case 'pages.insert': {
        const source = op.source.slice();
        buffers.push(source.buffer);
        ops.push({ ...op, source });
        break;
      }
      case 'attachments.create': {
        const wire = await resolveAnnotationResources(op.resources);
        buffers.push(...annotationResourceBuffers(wire));
        ops.push({ ...op, resources: wire });
        break;
      }
      default:
        ops.push(op);
    }
  }
  return { change: { ops }, buffers };
}
