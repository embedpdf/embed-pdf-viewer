import type { DocumentEventInit } from './DocumentEvent';
import { deletedAnnotationsOf } from '../mutation/AnnotationMutationResults';
import { deletedAttachmentOf } from '../mutation/AttachmentMutationResults';
import { isSkippedItem, type ChangeItem, type ChangeResult } from '../mutation/Change';
import { deletedFieldOf, formResetFacts } from '../mutation/FormMutationResults';
import { deletedOutlineItemsOf } from '../mutation/OutlineMutationResults';
import { annotationImportFacts } from '../transfer/annotationImport';
import { formImportFacts, formValuesImportFacts } from '../transfer/formImport';

/**
 * The events a change publishes: each op's events as its single verb
 * publishes them, in op order. An op an undo left alone entirely publishes
 * nothing. The publisher stamps them all with the change's `opId`.
 */
export function changeEvents(result: ChangeResult): DocumentEventInit[] {
  return result.items.flatMap(itemEvents);
}

function itemEvents(item: ChangeItem): DocumentEventInit[] {
  if (isSkippedItem(item)) return [];
  switch (item.type) {
    case 'annotations.create': {
      const { type: _type, ...result } = item;
      return [{ type: 'annotations.created', ...result }];
    }
    case 'annotations.update': {
      const { type: _type, skipped: _skipped, ...result } = item;
      return [{ type: 'annotations.updated', ...result }];
    }
    case 'annotations.delete': {
      const { type: _type, ...result } = item;
      return [{ type: 'annotations.deleted', deleted: deletedAnnotationsOf(result), ...result }];
    }
    case 'annotations.reorder': {
      const { type: _type, ...result } = item;
      return [{ type: 'annotations.reordered', ...result }];
    }
    case 'annotations.restore': {
      const { type: _type, ...result } = item;
      return [{ type: 'annotations.restored', ...result }];
    }
    case 'annotations.import':
    case 'annotations.copy': {
      // One `annotations.created` per annotation made, as their creates publish.
      const { type: _type, ...result } = item;
      return annotationImportFacts(result).map((fact) => ({
        type: 'annotations.created' as const,
        ...fact,
      }));
    }
    case 'forms.import':
    case 'forms.copy': {
      // One `forms.created` per field made, as their creates publish.
      const { type: _type, ...result } = item;
      return formImportFacts(result).map((fact) => ({ type: 'forms.created' as const, ...fact }));
    }
    case 'forms.repeat': {
      const { type: _type, as, dropped: _dropped, undone, ...result } = item;
      // As fields, one `forms.created` per field made, as a copy publishes;
      // once undone, one `forms.deleted` per field that went.
      if (as === 'fields') {
        const facts = formImportFacts({ ...result, refMap: [], dropped: [] });
        return undone
          ? facts.map(({ field, widgets: _widgets, ...gone }) => ({
              type: 'forms.deleted' as const,
              deleted: field.ref,
              ...gone,
            }))
          : facts.map((fact) => ({ type: 'forms.created' as const, ...fact }));
      }
      // As boxes, one event for the field: its new widgets' rows, or, once
      // undone, that they went. None when no page got anything.
      const [field] = result.fields;
      if (!field) return [];
      const link = { field, widgets: result.widgets, meta: result.meta };
      return [
        undone
          ? { type: 'forms.widgetRemoved' as const, ...link }
          : { type: 'forms.widgetAdded' as const, ...link },
      ];
    }
    case 'forms.importValues': {
      const { type: _type, ...result } = item;
      return formValuesImportFacts(result).map((fact) => ({
        type: 'forms.valueSet' as const,
        ...fact,
      }));
    }
    case 'forms.setValue': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.valueSet', ...result }];
    }
    case 'forms.reset': {
      const { type: _type, skipped: _skipped, ...result } = item;
      return formResetFacts(result).map((fact) => ({ type: 'forms.valueSet' as const, ...fact }));
    }
    case 'forms.setDisplay':
    case 'forms.setAppearanceText':
    case 'forms.setSignatureAppearance':
    case 'forms.setButtonImage': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.updated', ...result }];
    }
    case 'forms.update': {
      const { type: _type, skipped: _skipped, ...result } = item;
      return [{ type: 'forms.updated', ...result }];
    }
    case 'forms.create': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.created', ...result }];
    }
    case 'forms.delete': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.deleted', deleted: deletedFieldOf(result), ...result }];
    }
    case 'forms.restore': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.restored', ...result }];
    }
    case 'forms.addWidget': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.widgetAdded', ...result }];
    }
    case 'forms.removeWidget': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.widgetRemoved', ...result }];
    }
    case 'forms.deleteWidget': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.widgetDeleted', ...result }];
    }
    case 'forms.restoreWidget': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.widgetRestored', ...result }];
    }
    case 'forms.reorderWidgets': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.widgetsReordered', ...result }];
    }
    case 'forms.reorderCalculations': {
      const { type: _type, ...result } = item;
      return [{ type: 'forms.calculationsReordered', ...result }];
    }
    case 'forms.updateWidget': {
      const { type: _type, skipped: _skipped, ...result } = item;
      return [{ type: 'forms.widgetUpdated', ...result }];
    }
    case 'metadata.update': {
      const { type: _type, skipped: _skipped, ...result } = item;
      return [{ type: 'metadata.updated', ...result }];
    }
    case 'metadata.updateCustom': {
      const { type: _type, skipped: _skipped, ...result } = item;
      return [{ type: 'metadata.customUpdated', ...result }];
    }
    case 'outline.create': {
      const { type: _type, ...result } = item;
      return [{ type: 'outline.created', ...result }];
    }
    case 'outline.update': {
      const { type: _type, skipped: _skipped, ...result } = item;
      return [{ type: 'outline.updated', ...result }];
    }
    case 'outline.move': {
      const { type: _type, ...result } = item;
      return [{ type: 'outline.moved', ...result }];
    }
    case 'outline.delete': {
      const { type: _type, ...result } = item;
      return [{ type: 'outline.deleted', deleted: deletedOutlineItemsOf(result), ...result }];
    }
    case 'outline.restore': {
      const { type: _type, ...result } = item;
      return [{ type: 'outline.restored', ...result }];
    }
    case 'pages.rotate': {
      const { type: _type, ...result } = item;
      return [{ type: 'pages.rotated', ...result }];
    }
    case 'pages.setScale': {
      const { type: _type, ...result } = item;
      return [{ type: 'pages.scaleSet', ...result }];
    }
    case 'pages.reorder': {
      const { type: _type, ...result } = item;
      return [{ type: 'pages.reordered', ...result }];
    }
    case 'pages.delete': {
      const { type: _type, ...result } = item;
      return [{ type: 'pages.deleted', ...result }];
    }
    case 'pages.insertBlank':
    case 'pages.insert':
    case 'pages.copy': {
      const { type: _type, ...result } = item;
      return [{ type: 'pages.inserted', ...result }];
    }
    case 'pages.restore': {
      const { type: _type, ...result } = item;
      return [{ type: 'pages.restored', ...result }];
    }
    case 'attachments.create': {
      const { type: _type, ...result } = item;
      return [{ type: 'attachments.created', ...result }];
    }
    case 'attachments.delete': {
      const { type: _type, ...result } = item;
      return [{ type: 'attachments.deleted', deleted: deletedAttachmentOf(result), ...result }];
    }
    case 'attachments.restore': {
      const { type: _type, ...result } = item;
      return [{ type: 'attachments.restored', ...result }];
    }
  }
}
