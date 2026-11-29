/**
 * A field's settings, as the form plugin describes them (`getFieldSettings`),
 * written with `form.update()`: the form designer's sidebar shows them for the
 * selected field. Nothing here knows a field kind: the description says what
 * to draw.
 */
import {
  FormToken,
  type FormField,
  type FormFieldPatch,
  type FormFieldSetting,
  type FormGroup,
} from '@embedpdf/react/form';
import { useT } from '@embedpdf/react/i18n';
import { useOptionalCapability, useOptionalSelector } from '@embedpdf/react/runtime';
import { useEffect, useState } from 'react';

import { useLabel } from './labels';
import { TooltipButton } from './tooltip';

const inputClass = 'border-border bg-surface text-fg w-full rounded-md border px-2 py-1.5 text-sm';

const NO_GROUPS: readonly FormGroup[] = Object.freeze([]);

/**
 * The settings the sidebar draws. The form plugin also describes what a field is for (its
 * purpose), the shape of its value (its format) and who fills it in, whole (its assignment,
 * anyone included); the sidebar leaves those three out until the viewer has its own way to set
 * them, so it shows what it showed, the field's group among it.
 */
const NOT_DRAWN: ReadonlySet<string> = new Set(['purpose', 'format', 'assignment']);
const drawn = (spec: FormFieldSetting): boolean => !NOT_DRAWN.has(spec.key);

/** One option of a dropdown or a list, as its settings hold it. */
interface Option {
  readonly label: string;
  readonly value: string;
}

/** The field's settings, each with the control its description names. */
export function FieldSettings({ field }: { field: FormField }) {
  const form = useOptionalCapability(FormToken);
  const settings = useOptionalSelector(
    FormToken,
    (capability) => capability.getFieldSettings(field.ref),
    null,
  );
  const groups = useOptionalSelector(FormToken, (capability) => capability.listGroups(), NO_GROUPS);
  if (!form || !settings || !form.canDesign()) return null;
  const write = (patch: Record<string, unknown>) =>
    void form.update(field.ref, patch as FormFieldPatch).catch(() => undefined);
  // A group's id shows as who the group is, where the app says.
  const groupLabel = (id: string) => groups.find((group) => group.id === id)?.label ?? id;

  return (
    <div>
      {settings.properties.filter(drawn).map((spec) => (
        <SettingControl
          key={`${spec.key}:${spec.control}`}
          fieldKey={JSON.stringify(field.ref)}
          spec={spec}
          value={settings.values[spec.key]}
          onChange={(value) => write({ [spec.key]: value })}
          {...(spec.key === 'groupId' ? { optionLabel: groupLabel } : {})}
        />
      ))}
    </div>
  );
}

function SettingControl({
  fieldKey,
  spec,
  value,
  onChange,
  optionLabel = (option) => option,
}: {
  /** The field it edits: a draft starts over when the selection moves to another field. */
  fieldKey: string;
  spec: FormFieldSetting;
  value: unknown;
  onChange: (value: unknown) => void;
  /** What a choice's option shows as: the option itself, unless the setting's values have names. */
  optionLabel?: (option: string) => string;
}) {
  const t = useT();
  const label = useLabel();
  switch (spec.control) {
    case 'flag':
      return (
        <label className="text-fg mb-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value === true}
            onChange={(event) => onChange(event.target.checked)}
          />
          {label(spec)}
        </label>
      );
    case 'text': {
      // A trimmed text is written without the white space at its ends, and as none when
      // nothing is left, and one with a limit stops there: the description says so, and
      // `update()` refuses anything else.
      const trimmed = 'trimmed' in spec;
      return (
        <Setting label={label(spec)}>
          <CommittedInput
            key={fieldKey}
            value={typeof value === 'string' ? value : ''}
            {...('maxLength' in spec ? { maxLength: spec.maxLength } : {})}
            {...(trimmed ? { fit: (text: string) => text.trim() } : {})}
            onCommit={(text) => onChange(trimmed && text === '' ? null : text)}
          />
        </Setting>
      );
    }
    case 'number':
      return (
        <Setting label={label(spec)}>
          <CommittedInput
            key={fieldKey}
            type="number"
            min={spec.min}
            placeholder={t('demo.fieldNone')}
            value={typeof value === 'number' ? String(value) : ''}
            onCommit={(text) => onChange(text === '' ? null : Math.max(spec.min, Number(text)))}
          />
        </Setting>
      );
    case 'choice':
      return spec.free ? (
        <Setting label={label(spec)}>
          <CommittedInput
            key={fieldKey}
            list={`${fieldKey}-choices`}
            value={typeof value === 'string' ? value : ''}
            onCommit={onChange}
          />
          <datalist id={`${fieldKey}-choices`}>
            {spec.options.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        </Setting>
      ) : (
        <Setting label={label(spec)}>
          <select
            className={inputClass}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => onChange(event.target.value === '' ? null : event.target.value)}
          >
            <option value="">{t('demo.fieldNone')}</option>
            {spec.options.map((option) => (
              <option key={option} value={option}>
                {optionLabel(option)}
              </option>
            ))}
          </select>
        </Setting>
      );
    case 'choices': {
      const chosen = new Set(Array.isArray(value) ? (value as string[]) : []);
      return (
        <Setting label={label(spec)}>
          {spec.options.map((option) => (
            <label key={option} className="text-fg mb-1 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={chosen.has(option)}
                onChange={(event) =>
                  onChange(
                    spec.options.filter((each) =>
                      each === option ? event.target.checked : chosen.has(each),
                    ),
                  )
                }
              />
              {option}
            </label>
          ))}
        </Setting>
      );
    }
    case 'options':
      return (
        <Setting label={label(spec)}>
          <OptionsEditor
            key={fieldKey}
            options={Array.isArray(value) ? (value as Option[]) : []}
            onCommit={onChange}
          />
        </Setting>
      );
  }
}

function Setting({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="mb-3">
      <span className="text-fg mb-1 block text-sm font-medium">{label}</span>
      {children}
    </section>
  );
}

/**
 * A text input that writes on blur or Enter, and keeps what's typed until then. `fit` says what
 * is written of what was typed (the text without the white space at its ends, say): the input
 * shows that once it is written, and what it held when nothing changed.
 */
function CommittedInput({
  value,
  onCommit,
  fit,
  ...input
}: {
  value: string;
  onCommit: (value: string) => void;
  fit?: (typed: string) => string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  const commit = () => {
    if (draft === null) return;
    const text = fit ? fit(draft) : draft;
    if (text === value) {
      // Nothing to write; what was typed around it goes.
      if (fit) setDraft(null);
      return;
    }
    if (fit) setDraft(text);
    onCommit(text);
  };
  return (
    <input
      {...input}
      className={inputClass}
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === 'Enter' && commit()}
    />
  );
}

/** A dropdown's or list's options, each a label and a value; written as a whole on each edit. */
function OptionsEditor({
  options,
  onCommit,
}: {
  options: readonly Option[];
  onCommit: (options: Option[]) => void;
}) {
  const t = useT();
  const rows = options.map((option) => ({ label: option.label, value: option.value }));
  const replace = (at: number, row: Option | null) =>
    onCommit(
      row === null
        ? rows.filter((_, index) => index !== at)
        : rows.map((each, index) => (index === at ? row : each)),
    );
  return (
    <div>
      {rows.map((row, at) => (
        <div key={`${at}:${row.value}`} className="mb-1 flex gap-1">
          <CommittedInput
            aria-label={t('demo.fieldOptionLabel')}
            value={row.label}
            onCommit={(label) => replace(at, { ...row, label })}
          />
          <CommittedInput
            aria-label={t('demo.fieldOptionValue')}
            value={row.value}
            onCommit={(value) => replace(at, { ...row, value })}
          />
          <TooltipButton
            label={t('demo.fieldOptionRemove')}
            className="text-fg-muted hover:text-fg px-1"
            onClick={() => replace(at, null)}
          >
            ×
          </TooltipButton>
        </div>
      ))}
      <button
        type="button"
        className="text-accent text-sm"
        onClick={() => {
          const label = `Option ${rows.length + 1}`;
          onCommit([...rows, { label, value: label }]);
        }}
      >
        {t('demo.fieldOptionAdd')}
      </button>
    </div>
  );
}
