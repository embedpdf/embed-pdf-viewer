/**
 * Install the curated Acrobat object model into an isolated JavaScript realm.
 *
 * This function must remain self-contained: no imports and no closed-over
 * values. The sandbox ships `installAcroJs.toString()` into QuickJS, while
 * tests execute the same source in a Node VM. Types disappear at build time.
 */
export function installAcroJs(globalObject: Record<string, unknown>): void {
  type AnyRecord = Record<string, unknown>;
  /** One field of the form, kept from run to run: a `Field` a script keeps stays that field. */
  type FieldRecord = {
    /** Its place in the form, or -1 once the form has it no more. */
    index: number;
    input: AnyRecord;
    /** What the field holds as the host says; a run starts from it and writes to the other. */
    originalValue: unknown;
    value: unknown;
    originalDisplay: string;
    display: string;
    /** What scripts hold of it, made when one first asks. */
    wrapper: AnyRecord | null;
  };
  type AnnotationRecord = {
    input: AnyRecord;
    /** Writable-key snapshots: original vs current — effects are the diff. */
    original: AnyRecord;
    current: AnyRecord;
    wrapper: AnyRecord;
  };
  type RunState = {
    input: AnyRecord;
    annots: AnnotationRecord[];
    annotsByPage: Map<number, AnnotationRecord[]>;
    annotPages: Set<number>;
    annotsCoverDocument: boolean;
    event: AnyRecord;
    resetRefs: AnyRecord[];
    resetKeys: Set<string>;
    uiEffects: AnyRecord[];
    diagnostics: AnyRecord[];
    randomState: number;
    maxEffects: number;
  };

  const host = globalObject as AnyRecord;
  const NativeDate = Date;
  let state: RunState | null = null;

  // The form stays here between runs: each run says only what changed in it since the last one,
  // so what a script costs does not grow with the form.
  let fields: FieldRecord[] = [];
  let fieldsByName = new Map<string, FieldRecord>();
  let fieldsByRef = new Map<string, FieldRecord>();
  /** The fields this run's script wrote to: the next run starts without what it wrote. */
  const written = new Set<FieldRecord>();

  const cloneValue = (value: unknown): unknown =>
    Array.isArray(value) ? value.map((item) => String(item)) : value;
  const sameValue = (left: unknown, right: unknown): boolean => {
    if (Array.isArray(left) && Array.isArray(right)) {
      return left.length === right.length && left.every((item, index) => item === right[index]);
    }
    return left === right;
  };
  const refKey = (ref: unknown): string => {
    const value = ref as AnyRecord | null | undefined;
    return value?.kind === 'objectNumber'
      ? `obj:${String(value.objectNumber)}`
      : `fqn:${String(value?.name ?? '')}`;
  };
  const diagnostic = (code: string, message: string): void => {
    state?.diagnostics.push({ code, message });
  };
  const blocked = (api: string): undefined => {
    diagnostic('blocked-network', `${api} is blocked by the scripting policy`);
    return undefined;
  };

  // ── values and amounts ────────────────────────────────────────────────

  /** What a field holds for a value a script gives it: text, or a list box's several texts. */
  const heldValue = (value: unknown): unknown =>
    Array.isArray(value)
      ? cloneValue(value)
      : value === null || value === undefined
        ? null
        : String(value);
  /**
   * A held value as a script reads it. As in Acrobat, text that is a plain number reads as a
   * number and `true` or `false` as a boolean, so adding two fields adds their amounts. Any
   * other text stays text (`1,234.50`, `1e3`, `5.`), and an empty field reads as an empty string.
   */
  const readValue = (value: unknown): unknown => {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'string') return cloneValue(value);
    if (value === 'true' || value === 'false') return value === 'true';
    if (!/^\s*[+-]?(\d+(\.\d+)?|\.\d+)$/.test(value)) return value;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  };
  /** An event's value as its script reads it: always text, but for a list box's several values. */
  const eventText = (value: unknown): unknown =>
    Array.isArray(value) ? cloneValue(value) : String(value ?? '');

  /**
   * How an amount is written, by the `sepStyle` of the AF functions: what stands between its
   * thousands, and what starts its decimals.
   */
  const AMOUNT_STYLES = [
    [',', '.'],
    ['', '.'],
    ['.', ','],
    ['', ','],
    ["'", '.'],
  ];
  /**
   * The plain number (`1234.5`) that `text` writes in a style, or `null` when it writes none in
   * it. In a style with a decimal comma, and in the Swiss one, a single point or comma starts
   * the decimals, as Acrobat reads it there: a field holds its number with a point, whatever it
   * shows. Thousands may be grouped with the style's separator, or with its neighbour's for a
   * style that shows none.
   */
  const plainNumberOf = (text: string, style: number): string | null => {
    const comma = style === 2 || style === 3;
    const swiss = style === 4;
    const group = swiss ? "['\u2019]" : comma ? '\\.' : ',';
    const point = swiss || comma ? '[.,]' : '\\.';
    const plain = new RegExp(`^[+-]?(\\d+(${point}\\d*)?|${point}\\d+)$`);
    const grouped = new RegExp(`^[+-]?\\d{1,3}(${group}\\d{3})+(${comma ? ',' : point}\\d*)?$`);
    const digits = plain.test(text)
      ? text
      : grouped.test(text)
        ? text.replace(new RegExp(group, 'g'), '')
        : null;
    return digits && digits.replace(',', '.').replace(/\.$/, '');
  };
  /**
   * The number a value says, or `null` when it says none. What is no part of an amount, such as
   * a currency or a unit, is left out. Text that reads two ways, such as `1,234`, is read in
   * `style`; text that isn't written in `style` is read in the one it is written in.
   */
  const numberIn = (value: unknown, style = 0): number | null => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const text = String(value ?? '').trim();
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return Number(text);
    const amount = text.replace(/[^0-9.,'\u2019+-]/g, '');
    for (const written of [style, 0, 2, 4]) {
      const plain = plainNumberOf(amount, written);
      if (plain !== null) return Number(plain);
    }
    return null;
  };
  /**
   * `value` (not negative) with that many decimals. Halves round up on the digits the number is
   * written with, as Acrobat rounds them: 1.005 is 1.01, though its binary value is just below.
   */
  const toPlaces = (value: number, places: number): string => {
    const shifted = Number(`${value}e${places}`);
    return shifted <= Number.MAX_SAFE_INTEGER
      ? Number(`${Math.round(shifted)}e-${places}`).toFixed(places)
      : value.toFixed(places);
  };
  /** An amount (not negative) written in a style. */
  const amountText = (value: number, decimals: unknown, style: unknown): string => {
    const places = Math.max(0, Math.min(10, Math.trunc(Number(decimals)) || 0));
    const [group, point] = AMOUNT_STYLES[Math.trunc(Number(style))] ?? AMOUNT_STYLES[1];
    const [whole, fraction] = toPlaces(value, places).split('.');
    return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, group)}${
      fraction === undefined ? '' : `${point}${fraction}`
    }`;
  };

  const displayToCode = (display: string): number =>
    display === 'hidden' ? 1 : display === 'noPrint' ? 2 : display === 'noView' ? 3 : 0;
  const codeToDisplay = (code: unknown): string =>
    Number(code) === 1
      ? 'hidden'
      : Number(code) === 2
        ? 'noPrint'
        : Number(code) === 3
          ? 'noView'
          : 'visible';
  const eventName = (kind: string): string =>
    kind === 'widget-activate'
      ? 'Mouse Up'
      : kind === 'field-keystroke'
        ? 'Keystroke'
        : kind === 'field-validate'
          ? 'Validate'
          : kind === 'field-calculate'
            ? 'Calculate'
            : kind === 'field-format'
              ? 'Format'
              : 'Open';

  const doc: AnyRecord = {};

  /** Give a field a value within this run. A field the form has no more takes none. */
  const hold = (record: FieldRecord, value: unknown): void => {
    if (record.index < 0) return;
    record.value = heldValue(value);
    written.add(record);
  };
  const makeField = (record: FieldRecord): AnyRecord => {
    const wrapper: AnyRecord = {};
    Object.defineProperties(wrapper, {
      name: { enumerable: true, get: () => record.input.name },
      type: { enumerable: true, get: () => record.input.kind },
      value: {
        enumerable: true,
        get: () => readValue(record.value),
        set: (value: unknown) => hold(record, value),
      },
      valueAsString: {
        enumerable: true,
        get: () =>
          Array.isArray(record.value) ? record.value.join(',') : String(record.value ?? ''),
      },
      defaultValue: { enumerable: true, get: () => readValue(record.input.defaultValue) },
      readonly: {
        enumerable: true,
        get: () => Boolean(record.input.readOnly),
        set: () => {
          diagnostic('unsupported-api', 'Field.readonly writes are not supported in v1');
        },
      },
      required: {
        enumerable: true,
        get: () => Boolean(record.input.required),
        set: () => {
          diagnostic('unsupported-api', 'Field.required writes are not supported in v1');
        },
      },
      display: {
        enumerable: true,
        get: () => displayToCode(record.display),
        set: (value: unknown) => {
          if (record.index < 0) return;
          record.display = codeToDisplay(value);
          written.add(record);
        },
      },
      page: {
        enumerable: true,
        get: () => {
          const pages = record.input.pages as number[] | undefined;
          if (!pages) return undefined;
          return pages.length > 1 ? [...pages] : (pages[0] ?? -1);
        },
      },
      source: { enumerable: false, get: () => doc },
    });
    wrapper.setFocus = () => {
      state?.uiEffects.push({ type: 'focusField', field: String(record.input.name) });
    };
    return wrapper;
  };

  const wrapperOf = (record: FieldRecord): AnyRecord => (record.wrapper ??= makeField(record));
  const getField = (name: unknown): AnyRecord | null => {
    const record = state && fieldsByName.get(String(name));
    return record ? wrapperOf(record) : null;
  };

  // ── the annots plane (curated; self-contained twins of src/color.ts and
  //    types.ts ANNOT_WRITABLE_KEYS — parity tests pin them) ───────────────
  const ANNOT_WRITABLE: Record<string, string[]> = {
    square: ['strokeColor', 'fillColor', 'opacity', 'width', 'borderStyle', 'dash', 'rect'],
    circle: ['strokeColor', 'fillColor', 'opacity', 'width', 'borderStyle', 'dash', 'rect'],
    polygon: ['strokeColor', 'fillColor', 'opacity', 'width', 'borderStyle', 'dash', 'rect'],
    polyline: ['strokeColor', 'fillColor', 'opacity', 'width', 'borderStyle', 'dash', 'rect'],
    line: ['strokeColor', 'fillColor', 'opacity', 'width', 'borderStyle', 'dash', 'rect'],
    ink: ['strokeColor', 'opacity', 'width', 'rect'],
    'free-text': ['strokeColor', 'fillColor', 'opacity', 'rect'],
    highlight: ['strokeColor', 'opacity'],
    underline: ['strokeColor', 'opacity'],
    squiggly: ['strokeColor', 'opacity'],
    strikeout: ['strokeColor', 'opacity'],
    caret: ['strokeColor', 'opacity'],
    text: ['strokeColor', 'opacity', 'rect'],
    stamp: ['rect'],
    'file-attachment': ['strokeColor', 'opacity'],
  };
  const ANNOT_FLAG_KEYS = ['hidden', 'print', 'readOnly', 'locked', 'noView', 'toggleNoView'];
  const ACROBAT_TYPE: Record<string, string> = {
    square: 'Square',
    circle: 'Circle',
    line: 'Line',
    polygon: 'Polygon',
    polyline: 'PolyLine',
    ink: 'Ink',
    'free-text': 'FreeText',
    highlight: 'Highlight',
    underline: 'Underline',
    squiggly: 'Squiggly',
    strikeout: 'StrikeOut',
    text: 'Text',
    stamp: 'Stamp',
    caret: 'Caret',
    'file-attachment': 'FileAttachment',
  };
  const isColorArray = (value: unknown): boolean => {
    if (!Array.isArray(value) || value.length === 0) return false;
    const counts: Record<string, number> = { T: 0, G: 1, RGB: 3, CMYK: 4 };
    const expected = counts[String(value[0])];
    return (
      expected !== undefined &&
      value.length === expected + 1 &&
      value.slice(1).every((part) => typeof part === 'number' && isFinite(Number(part)))
    );
  };
  const colorToRgbTriple = (value: unknown): number[] | null => {
    const color = value as unknown[];
    const space = String(color[0]);
    if (space === 'T') return null;
    if (space === 'G') return [Number(color[1]), Number(color[1]), Number(color[1])];
    if (space === 'RGB') return [Number(color[1]), Number(color[2]), Number(color[3])];
    const cyan = Number(color[1]);
    const magenta = Number(color[2]);
    const yellow = Number(color[3]);
    const black = Number(color[4]);
    return [
      1 - Math.min(1, cyan + black),
      1 - Math.min(1, magenta + black),
      1 - Math.min(1, yellow + black),
    ];
  };
  const sameAnnotValue = (left: unknown, right: unknown): boolean => {
    if (Array.isArray(left) && Array.isArray(right)) {
      return left.length === right.length && left.every((item, index) => item === right[index]);
    }
    return left === right;
  };
  const cloneAnnotValue = (value: unknown): unknown => (Array.isArray(value) ? [...value] : value);

  const makeAnnot = (record: AnnotationRecord): AnyRecord => {
    const input = record.input;
    const subtype = String(input.subtype);
    const writable = ANNOT_WRITABLE[subtype] ?? [];
    const wrapper: AnyRecord = {};
    const stage = (key: string, value: unknown, validate: (value: unknown) => boolean): void => {
      // Flags and contents are writable on every script-addressable subtype;
      // appearance keys follow the per-subtype matrix.
      if (key !== 'contents' && ANNOT_FLAG_KEYS.indexOf(key) < 0 && writable.indexOf(key) < 0) {
        diagnostic(
          'unsupported-api',
          `Annot.${key} is not writable on subtype '${subtype}' (write ignored)`,
        );
        return;
      }
      if (input.opaqueBody && ANNOT_FLAG_KEYS.indexOf(key) < 0 && key !== 'contents') {
        diagnostic(
          'unsupported-api',
          `Annot.${key}: '${subtype}' has an opaque appearance (write ignored)`,
        );
        return;
      }
      if (!validate(value)) {
        diagnostic('invalid-field-value', `Annot.${key}: invalid value (write ignored)`);
        return;
      }
      record.current[key] = cloneAnnotValue(value);
    };
    const prop = (key: string, validate: (value: unknown) => boolean): PropertyDescriptor => ({
      enumerable: true,
      get: () => cloneAnnotValue(record.current[key]),
      set: (value: unknown) => stage(key, value, validate),
    });
    const isNum = (value: unknown) => typeof value === 'number' && isFinite(value);
    const isBool = (value: unknown) => typeof value === 'boolean';
    Object.defineProperties(wrapper, {
      name: { enumerable: true, get: () => String(input.name ?? '') },
      type: { enumerable: true, get: () => ACROBAT_TYPE[subtype] ?? subtype },
      page: { enumerable: true, get: () => Number(input.page ?? 0) },
      author: { enumerable: true, get: () => String(input.author ?? '') },
      subject: { enumerable: true, get: () => String(input.subject ?? '') },
      strokeColor: prop('strokeColor', isColorArray),
      fillColor: prop('fillColor', isColorArray),
      opacity: prop('opacity', (value) => isNum(value) && Number(value) >= 0 && Number(value) <= 1),
      width: prop('width', (value) => isNum(value) && Number(value) >= 0),
      style: prop('borderStyle', (value) => value === 'S' || value === 'D'),
      dash: prop('dash', (value) => Array.isArray(value) && value.every(isNum)),
      rect: prop(
        'rect',
        (value) => Array.isArray(value) && value.length === 4 && value.every(isNum),
      ),
      contents: prop('contents', (value) => typeof value === 'string'),
      hidden: prop('hidden', isBool),
      print: prop('print', isBool),
      readOnly: prop('readOnly', isBool),
      lock: prop('locked', isBool),
      noView: prop('noView', isBool),
      toggleNoView: prop('toggleNoView', isBool),
      doc: { enumerable: false, get: () => doc },
    });
    wrapper.getProps = () => {
      const out: AnyRecord = {};
      for (const key of Object.keys(record.current))
        out[key] = cloneAnnotValue(record.current[key]);
      return out;
    };
    wrapper.setProps = (props: unknown) => {
      const source = (props ?? {}) as AnyRecord;
      for (const key of Object.keys(source)) {
        const alias = key === 'style' ? 'borderStyle' : key === 'lock' ? 'locked' : key;
        void alias;
        (wrapper as AnyRecord)[key] = source[key];
      }
    };
    return wrapper;
  };

  /** Acrobat takes arguments in order, or one object that names them. */
  const namesArguments = (value: unknown): value is AnyRecord =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const getAnnots = (pageOrArgs?: unknown): AnyRecord[] | null => {
    if (!state) return null;
    const nPage = namesArguments(pageOrArgs) ? pageOrArgs.nPage : pageOrArgs;
    if (nPage === undefined || nPage === null) {
      if (!state.annotsCoverDocument) {
        diagnostic(
          'unsupported-api',
          'getAnnots: whole-document search is limited to the prefetched pages (compatibility deviation)',
        );
      }
      return state.annots.length ? state.annots.map((record) => record.wrapper) : null;
    }
    const page = Math.trunc(Number(nPage));
    if (!state.annotPages.has(page)) {
      diagnostic(
        'unsupported-api',
        `getAnnots: page ${String(nPage)} is outside the prefetched annots plane (compatibility deviation)`,
      );
      return null;
    }
    const records = state.annotsByPage.get(page) ?? [];
    return records.length ? records.map((record) => record.wrapper) : null;
  };
  const getAnnot = (pageOrArgs: unknown, name?: unknown): AnyRecord | null => {
    const { nPage, cName } = namesArguments(pageOrArgs)
      ? pageOrArgs
      : { nPage: pageOrArgs, cName: name };
    // Only `getAnnots` searches the whole document when it gets no page. A name counts on its page,
    // so an annotation of another page is never the answer.
    if (nPage === undefined || nPage === null) {
      diagnostic('unsupported-api', 'getAnnot: it needs the number of a page');
      return null;
    }
    const records = getAnnots(nPage);
    if (!records) return null;
    for (const wrapper of records) {
      if (String((wrapper as AnyRecord).name) === String(cName)) return wrapper;
    }
    return null;
  };
  doc.getAnnots = getAnnots;
  doc.getAnnot = getAnnot;

  Object.defineProperties(doc, {
    documentFileName: {
      enumerable: true,
      get: () => String((state?.input.document as AnyRecord | undefined)?.fileName ?? ''),
    },
    numFields: { enumerable: true, get: () => fields.length },
    pageNum: {
      enumerable: true,
      get: () => Number((state?.input.document as AnyRecord | undefined)?.pageNumber ?? 0),
      set: (value: unknown) => {
        const pageIndex = Math.trunc(Number(value));
        if (Number.isFinite(pageIndex)) state?.uiEffects.push({ type: 'goToPage', pageIndex });
      },
    },
  });
  doc.getField = getField;
  doc.getNthFieldName = (index: unknown) =>
    String(fields[Math.trunc(Number(index))]?.input.name ?? '');
  doc.resetForm = (names?: unknown) => {
    if (!state) return;
    const requested =
      names === undefined
        ? fields
        : (Array.isArray(names) ? names : [names])
            .map((name) => fieldsByName.get(String(name)))
            .filter((field): field is FieldRecord => field !== undefined);
    for (const field of requested) {
      hold(field, field.input.defaultValue);
      const key = refKey(field.input.ref);
      if (!state.resetKeys.has(key)) {
        state.resetKeys.add(key);
        state.resetRefs.push(field.input.ref as AnyRecord);
      }
    }
  };
  doc.print = () => state?.uiEffects.push({ type: 'print' });
  // Acrobat's doc.submitForm: positional (cURL, bFDF, bEmpty, aFields) or a
  // single argument object ({cURL, aFields, bEmpty, cSubmitAs, bGet}). It
  // emits a submit intent — resolution (Table 239/240 semantics) and the
  // sink chain (embedder handler → the document's home → blocked) live
  // outside the VM; nothing here touches a network.
  doc.submitForm = (cUrlOrArgs?: unknown, bFDF?: unknown, bEmpty?: unknown, aFields?: unknown) => {
    if (!state) return;
    const args: AnyRecord =
      cUrlOrArgs !== null && typeof cUrlOrArgs === 'object'
        ? (cUrlOrArgs as AnyRecord)
        : { cURL: cUrlOrArgs, bFDF, bEmpty, aFields };
    const names = Array.isArray(args.aFields)
      ? (args.aFields as unknown[]).map((name) => String(name))
      : null;
    const submitAs =
      args.cSubmitAs === undefined ? undefined : String(args.cSubmitAs).toUpperCase();
    const format =
      submitAs === 'FDF'
        ? 'fdf'
        : submitAs === 'XFDF'
          ? 'xfdf'
          : submitAs === 'HTML'
            ? 'html'
            : submitAs === 'PDF'
              ? 'pdf'
              : args.bFDF === false
                ? 'html'
                : undefined;
    state.uiEffects.push({
      type: 'submitForm',
      url: args.cURL === undefined || args.cURL === null ? null : String(args.cURL),
      fieldNames: names,
      includeEmpty: Boolean(args.bEmpty),
      ...(format === undefined ? {} : { format }),
      ...(args.bGet === undefined ? {} : { method: args.bGet ? 'get' : 'post' }),
    });
  };
  doc.mailDoc = () => blocked('mailDoc');
  doc.getURL = () => blocked('getURL');

  const app = {
    // Viewer identity — the properties Adobe's ubiquitous version-check
    // boilerplate (`!ADBE::…VersChk…` name-tree scripts) branches on. Honest
    // values for an emulated modern-Reader-level environment, so those
    // scripts take their "viewer is current" paths instead of tripping over
    // `undefined`. Deliberately no `xfa_installed`: we never claim XFA.
    platform: 'WIN',
    language: 'ENU',
    viewerType: 'Reader',
    viewerVariation: 'Reader',
    viewerVersion: 21,
    formsVersion: 21,
    alert: (message: unknown, icon?: unknown, _type?: unknown, title?: unknown): number => {
      state?.uiEffects.push({
        type: 'alert',
        message: String(message),
        icon: Number.isFinite(Number(icon)) ? Number(icon) : 0,
        ...(title === undefined ? {} : { title: String(title) }),
      });
      return 1;
    },
    beep: () => diagnostic('unsupported-api', 'app.beep is not supported in v1'),
    response: () => {
      diagnostic('unsupported-api', 'app.response is not supported in v1');
      return null;
    },
    launchURL: () => blocked('app.launchURL'),
    // Acrobat's contract when a viewer component (e.g. the XFA plugin) is not
    // available is `undefined` — never a throw. A web viewer has no
    // installable components, so "not available" is always the truthful
    // answer; Adobe's XFA-check boilerplate calls this after its upgrade nag.
    findComponent: (): undefined => {
      diagnostic('unsupported-api', 'app.findComponent: no installable components in this viewer');
      return undefined;
    },
  };

  const pad = (value: number, length = 2): string => String(value).padStart(length, '0');
  const monthShort = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const monthLong = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const printd = (format: unknown, inputDate: unknown): string => {
    const environment = (state?.input.environment ?? {}) as AnyRecord;
    const date =
      inputDate && typeof (inputDate as AnyRecord).getTime === 'function'
        ? new NativeDate(Number((inputDate as { getTime(): number }).getTime()))
        : new NativeDate(Number(environment.nowMs ?? 0));
    const local = new NativeDate(
      date.getTime() + Number(environment.utcOffsetMinutes ?? 0) * 60000,
    );
    const year = local.getUTCFullYear();
    const month = local.getUTCMonth();
    const day = local.getUTCDate();
    const hour = local.getUTCHours();
    const minute = local.getUTCMinutes();
    const second = local.getUTCSeconds();
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    const tokens: Record<string, string> = {
      yyyy: String(year),
      yy: pad(year % 100),
      mmmm: monthLong[month],
      mmm: monthShort[month],
      mm: pad(month + 1),
      m: String(month + 1),
      dd: pad(day),
      d: String(day),
      HH: pad(hour),
      hh: pad(hour12),
      h: String(hour12),
      H: String(hour),
      MM: pad(minute),
      M: String(minute),
      ss: pad(second),
      tt: hour < 12 ? 'am' : 'pm',
    };
    // Single pass, longest tokens first; replacements are never re-scanned, so
    // an emitted 'am'/'pm' cannot collide with the month token.
    return String(format).replace(
      /yyyy|mmmm|mmm|yy|mm|dd|HH|hh|MM|ss|tt|m|d|H|h|M/g,
      (token) => tokens[token],
    );
  };
  const util = {
    printd,
    printf: (format: unknown, ...values: unknown[]): string => {
      let index = 0;
      return String(format).replace(/%(?:,?\d*(?:\.\d+)?)?[dfs]/g, (token) => {
        const value = values[index++];
        if (token.endsWith('s')) return String(value ?? '');
        if (token.endsWith('d')) return String(Math.trunc(numberIn(value) ?? 0));
        const precision = /\.(\d+)/.exec(token)?.[1];
        return (numberIn(value) ?? 0).toFixed(precision ? Number(precision) : 0);
      });
    },
  };

  const showField = (record: FieldRecord, value: unknown, display: unknown): void => {
    record.value = record.originalValue = cloneValue(value);
    record.display = record.originalDisplay = String(display ?? 'visible');
  };
  /** Take the whole form: a field it had before stays the record scripts may hold. */
  const loadForm = (inputs: AnyRecord[]): void => {
    const known = fieldsByRef;
    for (const record of known.values()) record.index = -1;
    fields = inputs.map((input, index) => {
      const record: FieldRecord = known.get(refKey(input.ref)) ?? {
        index,
        input,
        originalValue: null,
        value: null,
        originalDisplay: 'visible',
        display: 'visible',
        wrapper: null,
      };
      record.index = index;
      record.input = input;
      showField(record, input.value, input.display);
      return record;
    });
    fieldsByName = new Map(fields.map((record) => [String(record.input.name), record]));
    fieldsByRef = new Map(fields.map((record) => [refKey(record.input.ref), record]));
  };

  const begin = (input: AnyRecord, budget?: AnyRecord): void => {
    for (const record of written) showField(record, record.originalValue, record.originalDisplay);
    written.clear();
    if (input.fields) loadForm(input.fields as AnyRecord[]);
    for (const { index, value, display } of (input.changedFields as AnyRecord[] | undefined) ?? [])
      showField(fields[Number(index)], value, display);
    const annots: AnnotationRecord[] = ((input.annots as AnyRecord[] | undefined) ?? []).map(
      (annotation) => {
        const writableSnapshot = (): AnyRecord => ({
          strokeColor: cloneAnnotValue(annotation.strokeColor ?? ['T']),
          fillColor: cloneAnnotValue(annotation.fillColor ?? ['T']),
          opacity: Number(annotation.opacity ?? 1),
          width: Number(annotation.width ?? 1),
          borderStyle: String(annotation.borderStyle ?? 'S'),
          dash: cloneAnnotValue(annotation.dash ?? []),
          rect: cloneAnnotValue(annotation.rect ?? [0, 0, 0, 0]),
          contents: String(annotation.contents ?? ''),
          hidden: Boolean(annotation.hidden),
          print: Boolean(annotation.print),
          readOnly: Boolean(annotation.readOnly),
          locked: Boolean(annotation.locked),
          noView: Boolean(annotation.noView),
          toggleNoView: Boolean(annotation.toggleNoView),
        });
        const record: AnnotationRecord = {
          input: annotation,
          original: writableSnapshot(),
          current: writableSnapshot(),
          wrapper: {},
        };
        record.wrapper = makeAnnot(record);
        return record;
      },
    );
    const annotsByPage = new Map<number, AnnotationRecord[]>();
    for (const record of annots) {
      const page = Number(record.input.page ?? 0);
      const bucket = annotsByPage.get(page);
      if (bucket) bucket.push(record);
      else annotsByPage.set(page, [record]);
    }
    const eventInput = (input.event ?? {}) as AnyRecord;
    const target = fieldsByRef.get(refKey(eventInput.target));
    const source = fieldsByRef.get(refKey(eventInput.source));
    const initialValue = eventText(
      eventInput.value !== undefined ? eventInput.value : target?.value,
    );
    const eventType =
      eventInput.type !== undefined
        ? String(eventInput.type)
        : eventInput.kind === 'name-tree-boot'
          ? 'Doc'
          : 'Field';
    const event: AnyRecord = {
      // Explicit type/name (action-driven runs, from trigger provenance)
      // beat the kind-derived defaults (the K/V/C/F pipeline path).
      name:
        eventInput.name !== undefined
          ? String(eventInput.name)
          : eventName(String(eventInput.kind ?? '')),
      type: eventType,
      // Doc-typed events target the Doc object (Acrobat's WillSave
      // boilerplate does `event.target.getField(...)`); field targets win
      // when present (a widget-anchored run).
      target: target ? wrapperOf(target) : eventType === 'Doc' ? doc : null,
      targetName: String(target?.input.name ?? ''),
      source: source ? wrapperOf(source) : { source: doc },
      value: initialValue,
      change: String(eventInput.change ?? ''),
      selStart: Math.max(0, Math.trunc(Number(eventInput.selStart ?? 0))),
      selEnd: Math.max(0, Math.trunc(Number(eventInput.selEnd ?? 0))),
      willCommit: Boolean(eventInput.willCommit),
      modifier: Boolean(eventInput.modifier),
      shift: Boolean(eventInput.shift),
      rc: true,
    };
    state = {
      input,
      annots,
      annotsByPage,
      annotPages: new Set(
        ((input.annotPages as unknown[] | undefined) ?? []).map((page) => Math.trunc(Number(page))),
      ),
      annotsCoverDocument: Boolean(input.annotsCoverDocument),
      event,
      resetRefs: [],
      resetKeys: new Set(),
      uiEffects: [],
      diagnostics: [],
      randomState: Number((input.environment as AnyRecord | undefined)?.randomSeed ?? 1) >>> 0,
      maxEffects: Math.max(1, Math.trunc(Number(budget?.maxEffects ?? 256))),
    };
    host.event = event;
    host.identity = { ...((input.identity as AnyRecord | undefined) ?? {}) };
  };

  const formValue = (field: FieldRecord, value: unknown): AnyRecord | null => {
    const kind = String(field.input.kind);
    if (kind === 'text') return { value: String(value ?? '') };
    if (kind === 'checkbox' || kind === 'radio') {
      // A toggle's script value is its export value, 'Off' when clear.
      return {
        value:
          value === null || value === undefined || String(value) === 'Off' ? null : String(value),
      };
    }
    if (kind === 'combobox') {
      const selected = Array.isArray(value) ? value[0] : value;
      const text = selected === null || selected === undefined ? '' : String(selected);
      return { value: text === '' ? null : text };
    }
    if (kind === 'listbox') {
      if (Array.isArray(value)) return { selectedValues: value.map(String) };
      return {
        selectedValues:
          value === null || value === undefined || value === '' ? [] : [String(value)],
      };
    }
    diagnostic(
      'invalid-field-value',
      `field '${String(field.input.name)}' cannot accept a scripted value`,
    );
    return null;
  };

  /** An event's value as the host takes it: what isn't a value there is given as its text. */
  const outputValue = (value: unknown): unknown => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'boolean' || Number.isFinite(value)) return value;
    try {
      return heldValue(value);
    } catch {
      return null;
    }
  };
  const eventOutput = (): AnyRecord => ({
    rc: Boolean(state?.event.rc),
    value: outputValue(state?.event.value),
    change: String(state?.event.change ?? ''),
    selStart: Math.max(0, Math.trunc(Number(state?.event.selStart ?? 0))),
    selEnd: Math.max(0, Math.trunc(Number(state?.event.selEnd ?? 0))),
  });

  const finish = (): AnyRecord => {
    if (!state) throw new Error('AcroJS run state was not initialized');
    const eventInput = state.input.event as AnyRecord;
    const target = fieldsByRef.get(refKey(eventInput.target));
    const kind = String(eventInput.kind ?? '');
    if (target && kind === 'field-calculate') hold(target, state.event.value);

    const formEffects: AnyRecord[] = [];
    if (state.resetRefs.length > 0) formEffects.push({ kind: 'reset', refs: [...state.resetRefs] });
    for (const field of [...written].sort((left, right) => left.index - right.index)) {
      const key = refKey(field.input.ref);
      // A reset effect is replayed before the value effects below, so reset
      // fields start from their default rather than the transaction input.
      // This preserves reset -> rewrite-to-original sequences.
      const valueBaseline = state.resetKeys.has(key)
        ? field.input.defaultValue
        : field.originalValue;
      if (!sameValue(field.value, valueBaseline)) {
        const value = formValue(field, field.value);
        if (value) formEffects.push({ kind: 'setValue', ref: field.input.ref, value });
      }
      if (field.display !== field.originalDisplay) {
        formEffects.push({ kind: 'setDisplay', ref: field.input.ref, display: field.display });
      }
    }
    if (target && kind === 'field-format') {
      formEffects.push({
        kind: 'setAppearanceText',
        ref: target.input.ref,
        text: String(state.event.value ?? ''),
      });
    }
    // Annot effects: the canonical per-annot diff, exactly the fields model —
    // last write wins per key, ordered by the input plane's annot order.
    const annotEffects: AnyRecord[] = [];
    for (const record of state.annots) {
      const patch: AnyRecord = {};
      const flags: AnyRecord = {};
      for (const key of Object.keys(record.current)) {
        if (sameAnnotValue(record.current[key], record.original[key])) continue;
        if (ANNOT_FLAG_KEYS.indexOf(key) >= 0) flags[key] = record.current[key];
        else patch[key] = cloneAnnotValue(record.current[key]);
      }
      if (Object.keys(flags).length > 0) patch.flags = flags;
      if (Object.keys(patch).length > 0) annotEffects.push({ ref: record.input.ref, patch });
    }

    if (state.uiEffects.length > state.maxEffects) {
      return {
        event: eventOutput(),
        formEffects: [],
        annotEffects: [],
        uiEffects: [],
        diagnostics: [...state.diagnostics],
        error: {
          kind: 'budget',
          message: `script asked for ${state.uiEffects.length} effects; limit is ${state.maxEffects}`,
        },
      };
    }
    return {
      event: eventOutput(),
      formEffects,
      annotEffects,
      uiEffects: [...state.uiEffects],
      diagnostics: [...state.diagnostics],
    };
  };

  const failed = (error: unknown): AnyRecord => ({
    event: eventOutput(),
    formEffects: [],
    annotEffects: [],
    uiEffects: [],
    diagnostics: [...(state?.diagnostics ?? [])],
    error: {
      kind: 'exception',
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
    },
  });

  const evaluate = (source: string): unknown => {
    // Indirect eval is deliberate: name-tree declarations must persist in the
    // isolated realm's global scope for later field events.
    return (0, eval)(source);
  };

  const boot = (sources: unknown, input: unknown, budget?: unknown): AnyRecord => {
    begin(input as AnyRecord, budget as AnyRecord | undefined);
    try {
      for (const source of (sources as unknown[]) ?? []) evaluate(String(source));
      return finish();
    } catch (error) {
      return failed(error);
    }
  };
  const run = (source: unknown, input: unknown, budget?: unknown): AnyRecord => {
    begin(input as AnyRecord, budget as AnyRecord | undefined);
    try {
      evaluate(String(source));
      return finish();
    } catch (error) {
      return failed(error);
    }
  };

  // PDF scripts share this realm, but they must not replace the host-owned
  // transaction boundary for later events in the same document.
  Object.defineProperties(host, {
    __acrojsBoot: { configurable: false, writable: false, value: boot },
    __acrojsRun: { configurable: false, writable: false, value: run },
  });

  host.app = app;
  host.util = util;
  host.display = Object.freeze({ visible: 0, hidden: 1, noPrint: 2, noView: 3 });
  // The standard Acrobat color object: constants + convert/equal with the
  // documented G/RGB/CMYK vectors (self-contained twin of src/color.ts).
  host.color = Object.freeze({
    transparent: Object.freeze(['T']),
    black: Object.freeze(['G', 0]),
    white: Object.freeze(['G', 1]),
    gray: Object.freeze(['G', 0.5]),
    ltGray: Object.freeze(['G', 0.75]),
    dkGray: Object.freeze(['G', 0.25]),
    red: Object.freeze(['RGB', 1, 0, 0]),
    green: Object.freeze(['RGB', 0, 1, 0]),
    blue: Object.freeze(['RGB', 0, 0, 1]),
    cyan: Object.freeze(['CMYK', 1, 0, 0, 0]),
    magenta: Object.freeze(['CMYK', 0, 1, 0, 0]),
    yellow: Object.freeze(['CMYK', 0, 0, 1, 0]),
    convert: (value: unknown, space: unknown): unknown[] => {
      if (!isColorArray(value)) return ['T'];
      const target = String(space);
      const rgb = colorToRgbTriple(value);
      if (target === 'T' || rgb === null) return ['T'];
      if (target === 'G') return ['G', 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]];
      if (target === 'RGB') return ['RGB', rgb[0], rgb[1], rgb[2]];
      if (target === 'CMYK') {
        const black = 1 - Math.max(rgb[0], rgb[1], rgb[2]);
        return ['CMYK', 1 - rgb[0] - black, 1 - rgb[1] - black, 1 - rgb[2] - black, black];
      }
      return ['T'];
    },
    equal: (left: unknown, right: unknown): boolean => {
      if (!isColorArray(left) || !isColorArray(right)) return false;
      const leftRgb = colorToRgbTriple(left);
      const rightRgb = colorToRgbTriple(right);
      if (leftRgb === null || rightRgb === null) return leftRgb === rightRgb;
      return leftRgb.every((component, index) => Math.abs(component - rightRgb[index]) < 1e-6);
    },
  });
  host.getField = getField;
  host.getNthFieldName = doc.getNthFieldName;
  host.getAnnots = getAnnots;
  host.getAnnot = getAnnot;
  host.resetForm = doc.resetForm;
  host.print = doc.print;
  host.submitForm = doc.submitForm;
  host.mailDoc = doc.mailDoc;
  host.getURL = doc.getURL;
  Object.defineProperties(host, {
    documentFileName: { configurable: true, get: () => doc.documentFileName },
    numFields: { configurable: true, get: () => doc.numFields },
    pageNum: {
      configurable: true,
      get: () => doc.pageNum,
      set: (value: unknown) => {
        doc.pageNum = value;
      },
    },
  });

  class FixedDate extends NativeDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) {
        super(Number(((state?.input.environment ?? {}) as AnyRecord).nowMs ?? 0));
      } else if (args.length === 1) {
        super(args[0] as string | number);
      } else {
        super(
          Number(args[0]),
          Number(args[1]),
          Number(args[2] ?? 1),
          Number(args[3] ?? 0),
          Number(args[4] ?? 0),
          Number(args[5] ?? 0),
          Number(args[6] ?? 0),
        );
      }
    }
    static override now(): number {
      return Number(((state?.input.environment ?? {}) as AnyRecord).nowMs ?? 0);
    }
  }
  host.Date = FixedDate;

  const math = host.Math as Math | undefined;
  if (math) {
    math.random = () => {
      if (!state) return 0;
      state.randomState = (1664525 * state.randomState + 1013904223) >>> 0;
      return state.randomState / 0x100000000;
    };
  }

  host.AFSimple_Calculate = (operation: unknown, names: unknown): void => {
    const requested = Array.isArray(names) ? names : String(names).split(',');
    const values = requested.map((name) => numberIn(getField(String(name).trim())?.value) ?? 0);
    const op = String(operation).toUpperCase();
    const value =
      values.length === 0
        ? 0
        : op === 'PRD'
          ? values.reduce((left, right) => left * right, 1)
          : op === 'AVG'
            ? values.reduce((left, right) => left + right, 0) / values.length
            : op === 'MIN'
              ? Math.min(...values)
              : op === 'MAX'
                ? Math.max(...values)
                : values.reduce((left, right) => left + right, 0);
    if (!state) return;
    // Six decimals, as Acrobat keeps them: 0.1 and 0.2 are 0.3. Beyond what a double holds
    // exactly there is nothing left to round.
    const scaled = value * 1e6;
    state.event.value =
      Math.abs(scaled) <= Number.MAX_SAFE_INTEGER ? Math.round(scaled) / 1e6 : value;
  };
  /** The amount a format shows, or `null` once the event shows what stands for no amount. */
  const shownAmount = (style: unknown, none: number | null): number | null => {
    const text = String(state!.event.value ?? '');
    const value = numberIn(state!.event.value, Math.trunc(Number(style)));
    if (value !== null) return value;
    // Digits that write no amount, such as a date, stay as they are.
    if (/\d/.test(text)) return null;
    if (none === null) state!.event.value = '';
    return none;
  };
  host.AFNumber_Format = (
    decimals: unknown,
    separatorStyle: unknown,
    negativeStyle: unknown,
    _currencyStyle: unknown,
    currency: unknown,
    prepend: unknown,
  ): void => {
    if (!state) return;
    const value = shownAmount(separatorStyle, null);
    if (value === null) return;
    const digits = amountText(Math.abs(value), decimals, separatorStyle);
    const symbol = String(currency ?? '');
    const amount = prepend ? `${symbol}${digits}` : `${digits}${symbol}`;
    // Styles 1 and 3 are red in Acrobat. The text drawn here has the field's own color, so a
    // negative amount of style 1, which Acrobat tells by its color alone, keeps its minus.
    const bracketed = Number(negativeStyle) === 2 || Number(negativeStyle) === 3;
    state.event.value = value >= 0 ? amount : bracketed ? `(${amount})` : `-${amount}`;
  };
  host.AFPercent_Format = (decimals: unknown, separatorStyle: unknown): void => {
    if (!state) return;
    // An empty field shows 0%, as in Acrobat.
    const value = shownAmount(separatorStyle, 0);
    if (value === null) return;
    const percent = Number(`${Math.abs(value)}e2`);
    const digits = amountText(
      Number.isFinite(percent) ? percent : Math.abs(value) * 100,
      decimals,
      separatorStyle,
    );
    state.event.value = `${value < 0 ? '-' : ''}${digits}%`;
  };
  // ── Acrobat AF support library ─────────────────────────────────────────
  // Deterministic subset of Acrobat's AFxxx forms helpers. Everything reads
  // only the injected environment; keystroke helpers validate the committed
  // value (this pipeline runs K once, on commit, as a full replacement).

  const DATE_FORMATS = [
    'm/d',
    'm/d/yy',
    'mm/dd/yy',
    'mm/yy',
    'd-mmm',
    'd-mmm-yy',
    'dd-mmm-yy',
    'yy-mm-dd',
    'mmm-yy',
    'mmmm-yy',
    'mmm d, yyyy',
    'mmmm d, yyyy',
    'm/d/yy h:MM tt',
    'm/d/yy HH:MM',
  ];
  const TIME_FORMATS = ['HH:MM', 'h:MM tt', 'HH:MM:ss', 'h:MM:ss tt'];

  const rejectWithAlert = (message: string): void => {
    if (!state) return;
    state.uiEffects.push({ type: 'alert', message, icon: 0 });
    state.event.rc = false;
  };
  const formatMismatch = (): void =>
    rejectWithAlert(
      `The value entered does not match the format of the field [ ${String(
        state?.event.targetName ?? '',
      )} ]`,
    );
  const dateMismatch = (format: unknown): void =>
    rejectWithAlert(
      `Invalid date/time: please ensure that the date/time exists. Field [ ${String(
        state?.event.targetName ?? '',
      )} ] should match format ${String(format ?? '')}`,
    );

  const mergeChange = (eventObject?: unknown): string => {
    const event = (eventObject ?? state?.event ?? {}) as AnyRecord;
    const value = String(event.value ?? '');
    if (event.willCommit) return value;
    const start = Math.max(0, Math.trunc(Number(event.selStart ?? 0)));
    const end = Math.max(start, Math.trunc(Number(event.selEnd ?? 0)));
    return value.slice(0, start) + String(event.change ?? '') + value.slice(end);
  };
  host.AFMergeChange = mergeChange;

  /** As in Acrobat, a single comma starts the decimals: nothing says which style the text has. */
  const makeNumber = (value: unknown): number | null => numberIn(value, 2);
  host.AFMakeNumber = makeNumber;

  host.AFExtractNums = (value: unknown): string[] | null => {
    const matches = String(value ?? '').match(/\d+/g);
    return matches && matches.length > 0 ? [...matches] : null;
  };

  /**
   * Take the text a number field is given: refuse what writes no number in the field's style,
   * and hold the rest as a plain number (`1.234,50` as `1234.50`). Scripts, sums and other PDF
   * viewers read it then, whatever the style it was typed in.
   */
  const takeNumberText = (text: string, style: unknown): void => {
    const written = text.trim();
    if (written === '') return;
    const plain = plainNumberOf(written, Math.trunc(Number(style)));
    if (plain === null) formatMismatch();
    else state!.event.value = plain;
  };
  host.AFNumber_Keystroke = (
    _decimals: unknown,
    separatorStyle: unknown,
    _negativeStyle: unknown,
    _currencyStyle: unknown,
    currency: unknown,
  ): void => {
    if (!state || !state.event.willCommit) return;
    const proposed = mergeChange(state.event);
    takeNumberText(currency ? proposed.split(String(currency)).join('') : proposed, separatorStyle);
  };
  host.AFPercent_Keystroke = (_decimals: unknown, separatorStyle: unknown): void => {
    if (!state || !state.event.willCommit) return;
    takeNumberText(mergeChange(state.event).replace(/%\s*$/, ''), separatorStyle);
  };

  const digitsOf = (value: unknown): string => String(value ?? '').replace(/\D/g, '');
  const afSpecialFormat = (psf: unknown): void => {
    if (!state) return;
    const digits = digitsOf(state.event.value);
    const kind = Math.trunc(Number(psf));
    let formatted = String(state.event.value ?? '');
    if (kind === 0) formatted = digits.slice(0, 5);
    else if (kind === 1) formatted = `${digits.slice(0, 5)}-${digits.slice(5, 9)}`;
    else if (kind === 2)
      formatted =
        digits.length >= 10
          ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`
          : `${digits.slice(0, 3)}-${digits.slice(3, 7)}`;
    else if (kind === 3)
      formatted = `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5, 9)}`;
    state.event.value = formatted;
  };
  host.AFSpecial_Format = afSpecialFormat;
  host.AFSpecial_Keystroke = (psf: unknown): void => {
    if (!state || !state.event.willCommit) return;
    const merged = mergeChange(state.event);
    if (merged.trim() === '') return;
    const digits = digitsOf(merged).length;
    const kind = Math.trunc(Number(psf));
    const valid =
      kind === 0
        ? digits === 5
        : kind === 1
          ? digits === 9
          : kind === 2
            ? digits === 7 || digits === 10
            : digits === 9;
    if (!valid) formatMismatch();
  };

  host.AFRange_Validate = (
    useGreater: unknown,
    greaterThan: unknown,
    useLess: unknown,
    lessThan: unknown,
  ): void => {
    if (!state) return;
    const value = makeNumber(state.event.value);
    if (value === null) return;
    const hasGreater = Boolean(useGreater);
    const hasLess = Boolean(useLess);
    const low = Number(greaterThan);
    const high = Number(lessThan);
    if ((!hasGreater || value >= low) && (!hasLess || value <= high)) return;
    rejectWithAlert(
      hasGreater && hasLess
        ? `Invalid value: must be greater than or equal to ${low} and less than or equal to ${high}.`
        : hasGreater
          ? `Invalid value: must be greater than or equal to ${low}.`
          : `Invalid value: must be less than or equal to ${high}.`,
    );
  };

  interface WallTime {
    y: number;
    m: number;
    d: number;
    H: number;
    M: number;
    S: number;
  }
  const nowWall = (): WallTime => {
    const env = (state?.input.environment ?? {}) as AnyRecord;
    const local = new NativeDate(
      Number(env.nowMs ?? 0) + Number(env.utcOffsetMinutes ?? 0) * 60000,
    );
    return {
      y: local.getUTCFullYear(),
      m: local.getUTCMonth() + 1,
      d: local.getUTCDate(),
      H: 0,
      M: 0,
      S: 0,
    };
  };
  /** printd adds the environment offset itself, so a wall time converts back. */
  const wallDate = (parts: WallTime): Date => {
    const env = (state?.input.environment ?? {}) as AnyRecord;
    return new NativeDate(
      NativeDate.UTC(parts.y, parts.m - 1, parts.d, parts.H, parts.M, parts.S) -
        Number(env.utcOffsetMinutes ?? 0) * 60000,
    );
  };

  /** Lenient scand-style parse: numbers mapped by the format's token order,
   *  month names accepted, missing parts defaulted like Acrobat's scand:
   *  the year and the month from `today`, the day to the first. It reads
   *  nothing but its arguments. */
  const parseDateFrom = (raw: unknown, format: unknown, today: WallTime): WallTime | null => {
    const text = String(raw ?? '').trim();
    if (text === '') return null;
    const lower = text.toLowerCase();
    let namedMonth: number | null = null;
    for (let index = 0; index < 12; index += 1) {
      if (lower.indexOf(monthShort[index].toLowerCase()) >= 0) {
        namedMonth = index + 1;
        break;
      }
    }
    const timeMatch = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
    let hours = 0;
    let minutes = 0;
    let seconds = 0;
    if (timeMatch) {
      hours = Number(timeMatch[1]);
      minutes = Number(timeMatch[2]);
      seconds = Number(timeMatch[3] ?? 0);
      const marker = String(timeMatch[4] ?? '').toLowerCase();
      if (marker === 'pm' && hours < 12) hours += 12;
      if (marker === 'am' && hours === 12) hours = 0;
      if (hours > 23 || minutes > 59 || seconds > 59) return null;
    }
    const dateText = timeMatch
      ? text.slice(0, timeMatch.index) + text.slice(timeMatch.index + timeMatch[0].length)
      : text;
    const numbers = (dateText.match(/\d+/g) ?? []).map((token) => Number(token));
    const order: Array<'y' | 'm' | 'd'> = [];
    for (const token of String(format ?? '').match(/yyyy|mmmm|mmm|yy|mm|dd|m|d/g) ?? []) {
      const kind = (token[0] === 'y' ? 'y' : token[0] === 'm' ? 'm' : 'd') as 'y' | 'm' | 'd';
      if (order.indexOf(kind) < 0) order.push(kind);
    }
    let year: number | null = null;
    let month: number | null = namedMonth;
    let day: number | null = null;
    let cursor = 0;
    for (const kind of order) {
      if (kind === 'm' && namedMonth !== null) continue;
      if (cursor >= numbers.length) break;
      const value = numbers[cursor];
      cursor += 1;
      if (kind === 'y') year = value;
      else if (kind === 'm') month = value;
      else day = value;
    }
    if (year === null && month === null && day === null && !timeMatch) return null;
    if (year === null) year = today.y;
    else if (year < 100) year = year < 50 ? 2000 + year : 1900 + year;
    if (month === null) month = today.m;
    if (day === null) day = 1;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const probe = new NativeDate(NativeDate.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      return null;
    }
    return { y: year, m: month, d: day, H: hours, M: minutes, S: seconds };
  };
  const parseDateLoose = (raw: unknown, format: unknown): WallTime | null =>
    parseDateFrom(raw, format, nowWall());

  // The same parse for the host, outside any run: what the date keystroke
  // functions accept, with today passed in. It reads no run state and no
  // environment. Installed as the run entries are, so a script cannot
  // replace it.
  Object.defineProperty(host, '__acrojsParseDate', {
    configurable: false,
    writable: false,
    value: (text: unknown, pattern: unknown, today: unknown): AnyRecord | null => {
      const given = (today ?? {}) as AnyRecord;
      const parts = parseDateFrom(text, pattern, {
        y: Number(given.year),
        m: Number(given.month),
        d: Number(given.day),
        H: 0,
        M: 0,
        S: 0,
      });
      return (
        parts && {
          year: parts.y,
          month: parts.m,
          day: parts.d,
          hour: parts.H,
          minute: parts.M,
          second: parts.S,
        }
      );
    },
  });

  const afDateFormatEx = (format: unknown): void => {
    if (!state) return;
    const raw = String(state.event.value ?? '');
    if (raw.trim() === '') return;
    // The field's own format first, as Acrobat reads it: '12/02/2027' under dd/mm/yyyy is
    // 12 February. JavaScript's own parse reads it month first, so it only reads what the
    // format can't, such as an ISO date.
    const parts = parseDateLoose(raw, format);
    const date = parts ? wallDate(parts) : new FixedDate(raw);
    if (Number.isNaN(date.getTime())) return; // unparsable: leave the value untouched
    state.event.value = printd(format, date);
  };
  host.AFDate_FormatEx = afDateFormatEx;
  host.AFDate_Format = (index: unknown): void =>
    afDateFormatEx(DATE_FORMATS[Math.trunc(Number(index))] ?? 'm/d/yy');

  const afDateKeystrokeEx = (format: unknown): void => {
    if (!state || !state.event.willCommit) return;
    const merged = mergeChange(state.event);
    if (merged.trim() === '') return;
    if (!parseDateLoose(merged, format)) dateMismatch(format);
  };
  host.AFDate_KeystrokeEx = afDateKeystrokeEx;
  host.AFDate_Keystroke = (index: unknown): void =>
    afDateKeystrokeEx(DATE_FORMATS[Math.trunc(Number(index))] ?? 'm/d/yy');

  const afTimeFormatEx = (format: unknown): void => {
    if (!state) return;
    const raw = String(state.event.value ?? '');
    if (raw.trim() === '') return;
    const parts = parseDateLoose(raw, format);
    if (!parts) return;
    state.event.value = printd(format, wallDate(parts));
  };
  host.AFTime_FormatEx = afTimeFormatEx;
  host.AFTime_Format = (index: unknown): void =>
    afTimeFormatEx(TIME_FORMATS[Math.trunc(Number(index))] ?? 'HH:MM');
  host.AFTime_Keystroke = (index: unknown): void => {
    if (!state || !state.event.willCommit) return;
    const merged = mergeChange(state.event);
    if (merged.trim() === '') return;
    if (!parseDateLoose(merged, TIME_FORMATS[Math.trunc(Number(index))] ?? 'HH:MM')) {
      dateMismatch(TIME_FORMATS[Math.trunc(Number(index))] ?? 'HH:MM');
    }
  };

  // QuickJS does not provide browser networking, but explicitly shadow these
  // names so a future adapter cannot accidentally inject ambient authority.
  host.fetch = undefined;
  host.XMLHttpRequest = undefined;
  host.WebSocket = undefined;
}

/** The exact self-contained source evaluated in Node parity tests and QuickJS. */
export const PRELUDE_SOURCE = `(${installAcroJs.toString()})(globalThis);`;
