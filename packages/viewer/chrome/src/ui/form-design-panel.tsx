/**
 * The form designer's sidebar (`form-design`, which `form:design` opens): what the form's
 * fields are. With no field selected it lists them by page, and a click selects one and
 * scrolls to it; with one selected it shows its settings and, for a radio group or a checkbox,
 * its buttons, with a + that adds one next in line (`form.addWidget`) and, for a radio group,
 * a copy of the whole group (`form.duplicate`); and, in a document of several pages, a range of
 * pages to repeat it on (`form.repeat`). How a field looks is the style panel's.
 */
import { AnnotationToken, useAnnotationState } from '@embedpdf/react/annotation';
import {
  FormToken,
  type FormField,
  type FormFieldKind,
  type WidgetAnnotation,
} from '@embedpdf/react/form';
import { useT } from '@embedpdf/react/i18n';
import { InteractionToken } from '@embedpdf/react/interaction';
import { useOptionalCapability, useOptionalSelector, usePageList } from '@embedpdf/react/runtime';
import { useStage } from '@embedpdf/react/stage';
import { useEffect, useId, useMemo, useState } from 'react';

import { FORM_DESIGN_TOOL } from '../config/commands';
import { FieldSettings } from './field-settings';
import { Icon } from './icons';

/** Each kind's icon and name, as its field tool shows them. */
const FAMILIES: Readonly<Partial<Record<FormFieldKind, { icon: string; labelKey: string }>>> = {
  text: { icon: 'formTextfield', labelKey: 'commands.form.textfield' },
  checkbox: { icon: 'formCheckbox', labelKey: 'commands.form.checkbox' },
  radio: { icon: 'formRadio', labelKey: 'commands.form.radio' },
  combobox: { icon: 'formSelect', labelKey: 'commands.form.select' },
  listbox: { icon: 'formListbox', labelKey: 'commands.form.listbox' },
  pushbutton: { icon: 'formButton', labelKey: 'commands.form.button' },
  signature: { icon: 'signature', labelKey: 'commands.form.signature' },
};

const NO_FIELDS: readonly FormField[] = [];
const NO_WIDGETS: readonly WidgetAnnotation[] = [];

/** A widget's object number, the key its rows and its selection share. */
const numberOf = (widget: WidgetAnnotation): number =>
  widget.ref.kind === 'objectNumber' ? widget.ref.objectNumber : -1;

/** The form's own actions: select a widget and show it, design on first if it was off. */
function useFormDesign() {
  const annotation = useOptionalCapability(AnnotationToken);
  const interaction = useOptionalCapability(InteractionToken);
  const stage = useStage();
  const designing = useOptionalSelector(FormToken, (form) => form.isDesigning(), false);
  return {
    select(widget: WidgetAnnotation) {
      // The widgets are lent only while a form is designed.
      if (!designing) interaction?.activateTool(FORM_DESIGN_TOOL);
      annotation?.selection.select([widget.ref]);
      // Where the widget stands: a turned one's `box` is its frame before the turn.
      stage.reveal(widget.page, { rect: widget.rect });
    },
    /** Several widgets as the selection (a group just copied), so one drag moves them all. */
    selectAll(widgets: readonly WidgetAnnotation[]) {
      const [first] = widgets;
      if (!first) return;
      if (!designing) interaction?.activateTool(FORM_DESIGN_TOOL);
      annotation?.selection.select(widgets.map((widget) => widget.ref));
      stage.reveal(first.page, { rect: first.rect });
    },
    clear() {
      annotation?.selection.select([]);
    },
  };
}

/** How far a copy lands from its original, in page points: Duplicate's own step. */
const COPY_STEP = 10;

export function FormDesignPanel() {
  const form = useOptionalCapability(FormToken);
  const selected = useOptionalSelector(
    FormToken,
    (capability) => capability.getSelectedField(),
    null,
  );
  if (!form) return null;
  return selected ? <SelectedField field={selected} /> : <FieldList />;
}

/** Every field of the form, by page, in reading order. */
function FieldList() {
  const t = useT();
  const design = useFormDesign();
  const pages = usePageList();
  const form = useOptionalCapability(FormToken);
  const fields = useOptionalSelector(FormToken, (capability) => capability.list(), NO_FIELDS);
  const groups = useMemo(() => {
    const indexOf = new Map(pages.map((page) => [page.ref.objectNumber, page.index]));
    const rows = fields.flatMap((field) => {
      const place = form?.getWidgets(field.ref)[0];
      const index = place ? indexOf.get(place.page.objectNumber) : undefined;
      return place && index !== undefined ? [{ field, place, index }] : [];
    });
    rows.sort(
      (left, right) =>
        left.index - right.index ||
        left.place.rect.y - right.place.rect.y ||
        left.place.rect.x - right.place.rect.x,
    );
    const byPage = new Map<number, typeof rows>();
    for (const row of rows) byPage.set(row.index, [...(byPage.get(row.index) ?? []), row]);
    return [...byPage];
  }, [fields, form, pages]);

  if (groups.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
        <Icon name="formDesign" size={32} className="text-fg-muted" />
        <p className="text-fg-muted text-sm">{t('formDesign.empty')}</p>
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {groups.map(([index, rows]) => (
        <section key={index} className="mb-3">
          <h3 className="text-fg-muted px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide">
            {t('formDesign.page', { params: { page: index + 1 } })}
          </h3>
          <ul className="flex flex-col">
            {rows.map(({ field, place }) => {
              const family = FAMILIES[field.kind];
              return (
                <li key={field.name}>
                  <button
                    type="button"
                    onClick={() => design.select(place)}
                    className="hover:bg-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start"
                  >
                    <Icon
                      name={family?.icon ?? 'formTextfield'}
                      size={16}
                      className="text-fg-muted shrink-0"
                    />
                    <span className="text-fg min-w-0 flex-1 truncate text-sm">{field.name}</span>
                    {family && <span className="sr-only">{t(family.labelKey)}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The selected field: its settings and, for a radio group or a checkbox, its buttons. */
function SelectedField({ field }: { field: FormField }) {
  const t = useT();
  const design = useFormDesign();
  const family = FAMILIES[field.kind];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <button
        type="button"
        onClick={design.clear}
        className="text-accent mb-3 flex items-center gap-1 text-sm"
      >
        <Icon name="chevronLeft" size={14} />
        {t('formDesign.allFields')}
      </button>
      <p className="text-fg mb-4 flex items-center gap-2 text-sm font-semibold">
        <Icon name={family?.icon ?? 'formTextfield'} size={16} className="text-fg-muted shrink-0" />
        <span className="min-w-0 truncate">{field.name}</span>
      </p>
      <p className="text-fg-muted mb-3 text-[11px] font-semibold uppercase tracking-wide">
        {t('demo.fieldSettingsTitle')}
      </p>
      <FieldSettings field={field} />
      {(field.kind === 'radio' || field.kind === 'checkbox') && <Buttons field={field} />}
      <RepeatOnPages field={field} />
    </div>
  );
}

const pageInputClass =
  'border-border bg-surface text-fg w-full rounded-md border px-2 py-1.5 text-sm';

/** What the last repeat did, said under its button: the pages it reached, or why it didn't. */
type RepeatOutcome =
  | { readonly kind: 'done'; readonly from: number; readonly to: number }
  | { readonly kind: 'too-many' }
  | { readonly kind: 'failed' };

/**
 * The selected field on more pages (`form.repeat`): a range of pages, every page to begin
 * with, and one button. What a page gets is the form plugin's to say: one more box of the
 * field, or for an image field a field of its own. Nothing shows for a field that isn't
 * repeated (`form.canRepeat`: a signature field) or in a document of one page.
 */
function RepeatOnPages({ field }: { field: FormField }) {
  const t = useT();
  const id = useId();
  const form = useOptionalCapability(FormToken);
  const count = usePageList().length;
  const canRepeat = useOptionalSelector(
    FormToken,
    (capability) => capability.canRepeat(field.ref),
    false,
  );
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState(String(count));
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<RepeatOutcome | null>(null);
  // Another field, or a document that gained or lost pages: every page again.
  const fieldKey = JSON.stringify(field.ref);
  useEffect(() => {
    setFrom('1');
    setTo(String(count));
    setOutcome(null);
  }, [fieldKey, count]);
  if (!form || !canRepeat || count < 2) return null;

  const first = Number(from);
  const last = Number(to);
  const valid =
    Number.isInteger(first) &&
    Number.isInteger(last) &&
    first >= 1 &&
    last <= count &&
    first <= last;
  const repeat = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setOutcome(null);
    try {
      await form.repeat(field.ref, {
        pages:
          first === 1 && last === count
            ? 'all'
            : Array.from({ length: last - first + 1 }, (_, at) => first - 1 + at),
      });
      setOutcome({ kind: 'done', from: first, to: last });
    } catch (error) {
      // An engine takes only so many pages in one repeat, and names the limit it refused at.
      const limit = (error as { details?: { limit?: unknown } } | null)?.details?.limit;
      setOutcome({ kind: limit === undefined ? 'failed' : 'too-many' });
    } finally {
      setBusy(false);
    }
  };
  const said =
    outcome?.kind === 'done'
      ? t('formDesign.repeated', { params: { from: outcome.from, to: outcome.to } })
      : outcome?.kind === 'too-many'
        ? t('formDesign.repeatTooMany')
        : outcome?.kind === 'failed'
          ? t('formDesign.repeatFailed')
          : '';
  return (
    <section className="border-border-subtle mt-4 border-t pt-4" data-epdf-form-repeat="">
      <p className="text-fg-muted mb-2 text-[11px] font-semibold uppercase tracking-wide">
        {t('formDesign.repeatTitle')}
      </p>
      <div className="mb-2 flex gap-2">
        <label htmlFor={`${id}-from`} className="min-w-0 flex-1">
          <span className="text-fg mb-1 block text-sm font-medium">
            {t('formDesign.repeatFrom')}
          </span>
          <input
            id={`${id}-from`}
            type="number"
            inputMode="numeric"
            min={1}
            max={count}
            step={1}
            className={pageInputClass}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && void repeat()}
          />
        </label>
        <label htmlFor={`${id}-to`} className="min-w-0 flex-1">
          <span className="text-fg mb-1 block text-sm font-medium">{t('formDesign.repeatTo')}</span>
          <input
            id={`${id}-to`}
            type="number"
            inputMode="numeric"
            min={1}
            max={count}
            step={1}
            className={pageInputClass}
            value={to}
            onChange={(event) => setTo(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && void repeat()}
          />
        </label>
      </div>
      <button
        type="button"
        disabled={!valid || busy}
        onClick={() => void repeat()}
        className="text-accent flex items-center gap-1 text-sm disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Icon name="duplicate" size={14} />
        {t('formDesign.repeat')}
      </button>
      <p role="status" className="text-fg-muted mt-2 min-h-5 text-sm">
        {said}
      </p>
    </section>
  );
}

/** A radio group's or a checkbox's buttons, each selectable, and a + for one more. */
function Buttons({ field }: { field: FormField & { kind: 'radio' | 'checkbox' } }) {
  const t = useT();
  const design = useFormDesign();
  const form = useOptionalCapability(FormToken);
  const places = useOptionalSelector(
    FormToken,
    (capability) => capability.getWidgets(field.ref),
    NO_WIDGETS,
  );
  const chosen = useAnnotationState((state) => state.selected);
  const isChosen = (place: WidgetAnnotation) =>
    chosen.some(
      (record) => record.ref.kind === 'objectNumber' && record.ref.objectNumber === numberOf(place),
    );
  const radio = field.kind === 'radio';
  const pages = usePageList();
  const add = async () => {
    if (!form) return;
    const { widget } = await form.addWidget(field.ref);
    design.select(widget);
  };
  // The whole group again, beside this one: right and down, or left or up where that keeps on
  // its page a button that would leave it, as Duplicate places a copy.
  const duplicateGroup = async () => {
    if (!form) return;
    const sizes = new Map(pages.map((page) => [page.ref.objectNumber, page.size]));
    const step = (axis: 'x' | 'y', side: 'width' | 'height'): number => {
      const leaves = places.some((place) => {
        const size = sizes.get(place.page.objectNumber);
        return !!size && place.rect[axis] + place.rect[side] + COPY_STEP > size[side];
      });
      return leaves && places.every((place) => place.rect[axis] - COPY_STEP >= 0)
        ? -COPY_STEP
        : COPY_STEP;
    };
    const { widgets } = await form.duplicate([field.ref], {
      offset: { x: step('x', 'width'), y: step('y', 'height') },
    });
    design.selectAll(widgets);
  };
  return (
    <section className="border-border-subtle mt-4 border-t pt-4">
      <p className="text-fg-muted mb-2 text-[11px] font-semibold uppercase tracking-wide">
        {t(radio ? 'formDesign.buttons' : 'formDesign.boxes')}
      </p>
      <ul className="mb-2 flex flex-col">
        {places.map((place, at) => {
          const widget = field.widgets.find((each) => each.objectNumber === numberOf(place));
          return (
            <li key={numberOf(place)}>
              <button
                type="button"
                aria-pressed={isChosen(place)}
                onClick={() => design.select(place)}
                className={`hover:bg-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm ${
                  isChosen(place) ? 'bg-selected text-accent' : 'text-fg'
                }`}
              >
                <Icon name={radio ? 'formRadio' : 'formCheckbox'} size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {radio && widget && 'exportValue' in widget
                    ? widget.exportValue
                    : t('formDesign.box', { params: { number: at + 1 } })}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => void add().catch(() => undefined)}
        className="text-accent flex items-center gap-1 text-sm"
      >
        <Icon name="plus" size={14} />
        {t(radio ? 'formDesign.addButton' : 'formDesign.addBox')}
      </button>
      {radio && (
        <button
          type="button"
          onClick={() => void duplicateGroup().catch(() => undefined)}
          className="text-accent mt-2 flex items-center gap-1 text-sm"
        >
          <Icon name="duplicate" size={14} />
          {t('formDesign.duplicateGroup')}
        </button>
      )}
    </section>
  );
}
