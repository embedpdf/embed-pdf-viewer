/**
 * The widgets' reads: each page's widgets (from the form's widget rows), the
 * ones it shows for the form layer to paint (and the painter's scene of each,
 * `services/looks.ts`), the fill projection with the session's fill permission
 * folded in and the box an armed stamp's preview sits in, and the widget hit test.
 */
import { memoByKey } from '@embedpdf/core';
import {
  toPageRef,
  type AnnotationRef,
  type PageRef,
  type WidgetAnnotation,
} from '@embedpdf/engine-core/runtime';

import type { FormWidgetAnchor } from '../contract';
import type { FormHostCapability } from '../host-contract';
import {
  pageWidgetsOf,
  shownOnScreen,
  widgetAt,
  widgetRowOf,
  type Box,
  type ShownWidget,
  type WidgetHit,
} from '../model';
import type { FormContext, FormServices } from '../services';
import { widgetObjectOf } from './fields';
import { fillItems, type FormWidgetItem } from './fill-items';

const NO_WIDGETS: readonly FormWidgetItem[] = Object.freeze([]);

const NOTHING_SHOWN: readonly ShownWidget[] = Object.freeze([]);

export function createWidgetReads(
  ctx: FormContext,
  {
    fields,
    rights,
    looks,
    pictures,
    design,
    siblings,
    cursor,
    tabOrder,
    groups,
    purposes,
  }: Pick<
    FormServices,
    | 'fields'
    | 'rights'
    | 'looks'
    | 'pictures'
    | 'design'
    | 'siblings'
    | 'cursor'
    | 'tabOrder'
    | 'groups'
    | 'purposes'
  >,
) {
  /** Every page's widgets come with the form: one read for the document. */
  const loadWidgets = (_page: PageRef): Promise<void> => fields.settled();

  const widgetsOn = memoByKey(
    (pageObjectNumber: number) => [fields.view()],
    (pageObjectNumber, index) => pageWidgetsOf(index, pageObjectNumber),
  );

  /** The widget under a page point. */
  const getWidgetAt = (
    pageArgument: PageRef | number,
    point: { x: number; y: number },
  ): WidgetHit | null => {
    const page = ctx.getPage(pageArgument)?.ref;
    if (!page) return null;
    return widgetAt(fields.view(), widgetsOn(page.objectNumber), point);
  };

  /**
   * The widget an armed stamp's preview sits in on a page, by its object number, or `null`: what
   * the annotation plugin's ghost says it goes into (`into`, which the signature plugin sets
   * while its mark hovers a field it goes into). That box shows no placeholder under the preview.
   */
  const previewedWidgetOn = (pageObjectNumber: number): number | null => {
    const into = siblings.annotation()?.getImageGhost(toPageRef(pageObjectNumber))?.into;
    return into ? widgetObjectOf(into) : null;
  };

  // A field the user may not fill in (a signature field: sign), or one the
  // `fillable` setting leaves out, has its widgets `disabled`, the same flag a
  // field's read-only flag sets, so the controls never offer a write the
  // engine would refuse, nor one the app turned off.
  const widgetsOfPage = memoByKey(
    (pageObjectNumber: number) => [
      fields.view(),
      widgetsOn(pageObjectNumber),
      previewedWidgetOn(pageObjectNumber),
      rights.key(),
      ctx.settings().get().fillable,
      tabOrder.rows(),
      groups.list(),
      ctx.settings().get().fields.tint,
      ctx.settings().get().fields.tintColor,
      ctx.settings().get().fields.anyoneTintColor,
      groups.anyoneLabel(),
      purposes.list(),
      purposes.signingDateHint(),
    ],
    (pageObjectNumber, index, widgets, previewedWidget): readonly FormWidgetItem[] =>
      fillItems(index, pageObjectNumber, widgets, rights.mayFillByHand, rights.mayFillOrSign, {
        groupPositionOf: tabOrder.groupPositionOf,
        groupLookOf: groups.lookOf,
        tintOf: groups.tintOf,
        anyoneLabel: groups.anyoneLabel(),
        purposeLabelOf: purposes.labelOf,
        signingDateHint: purposes.signingDateHint(),
        previewedWidget,
      }),
  );

  /** The page's content box (`{0, 0, width, height}`), for page-bound placement. */
  const getPageBox = (page: PageRef): Box | null => {
    const size = ctx.getPage(page)?.size;
    return size ? { x: 0, y: 0, width: size.width, height: size.height } : null;
  };

  // One anchor per widget row: a row stays the same object until its widget changes.
  const anchors = new WeakMap<WidgetAnnotation, FormWidgetAnchor>();
  const getWidgetAnchor = (widget: AnnotationRef): FormWidgetAnchor | null => {
    const row = widgetRowOf(fields.view(), widgetObjectOf(widget));
    if (!row) return null;
    // Lent to the annotation plugin, a widget is where its drag has it.
    if (design.lending()) return siblings.annotation()?.getAnnotationAnchor(row.ref) ?? null;
    if (!shownOnScreen(row)) return null;
    let anchor = anchors.get(row);
    if (!anchor) anchors.set(row, (anchor = { page: row.page, bounds: row.rect }));
    return anchor;
  };

  return {
    getPageBox,
    api: {
      listWidgets: (pageArgument) => {
        const page = ctx.getPage(pageArgument)?.ref;
        return page ? widgetsOfPage(page.objectNumber) : NO_WIDGETS;
      },
      listShownWidgets: (pageArgument) => {
        const page = ctx.getPage(pageArgument)?.ref;
        return page ? looks.listShownWidgets(page.objectNumber) : NOTHING_SHOWN;
      },
      getAppearanceEpoch: pictures.epoch,
      renderAppearances: pictures.render,
      getWidgetPainting: looks.getWidgetPainting,
      getTextEditorLayout: looks.getTextEditorLayout,
      getWidgetFontCss: looks.getWidgetFontCss,
      ensureLoaded: loadWidgets,
      getWidgetAt,
      getPageBox,
      getWidgetAnchor,
      isWidgetFocused: (widget) => cursor.focused()?.widget === widgetObjectOf(widget),
    } satisfies Partial<FormHostCapability>,
  };
}
