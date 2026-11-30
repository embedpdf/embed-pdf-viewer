import { pdfOf, sealedPdfOf, SIGNATURE_SLOT } from './pdfOf';
import type { ConformanceTestRunner } from './runMetadataConformance';
import type { WidgetAnnotation } from '../annotation/kinds/widget';
import type { Identity } from '../auth/scope/types';
import type { PdfActionWrite } from '../dto/PdfAction';
import type { DocumentHandle } from '../engine/DocumentHandle';
import type { Engine } from '../engine/Engine';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { DocumentEvent } from '../events/DocumentEvent';
import type { FormFieldDraft } from '../forms/draft';
import type { FormField } from '../forms/field';
import type { FormFieldPatch } from '../forms/patch';
import { IMPORT_ICON_SCRIPT } from '../forms/takesImage';
import type { PageBox } from '../geometry/pageSpace';
import { annotationKey } from '../identity/annotationKey';
import type { FormFieldRef } from '../identity/FormFieldRef';
import { toPageRef } from '../identity/PageRef';

/**
 * A fact about a push button, the same on every engine: whether it takes an
 * image. An image field is a push button whose press runs Acrobat's
 * import-icon script (`event.target.buttonImportIcon()`) and nothing else,
 * as each widget's activation action (`/A`) or on mouse up (`/AA /U`).
 *
 *   - a read works the fact out from each widget's press: a button that
 *     only shows an image, or whose press does anything else, is a button;
 *   - a create and an update write it: `true` writes the script as each
 *     widget's activation action, as Acrobat writes it, and `false` takes it
 *     off where the press is exactly it. It is form design
 *     (`doc.forms.modify`) and takes no `doc.forms.script`;
 *   - an author's action is never overwritten, and one write has one author
 *     for each press;
 *   - it follows the field to a new place, through a save, an undo, a copy
 *     and an import, and a field a signature locked keeps what it has.
 *
 * It runs on {@link IMAGE_FIELD_PDF} and, for what a signature allows, on
 * {@link IMAGE_FIELD_SIGNED_PDF}.
 */

/** The bands of the stamp fixtures, 30 x 10, as a form XObject: a logo. */
const ICON_CONTENT = '1 0 0 rg 0 0 10 10 re f 0 1 0 rg 10 0 10 10 re f 0 0 1 rg 20 0 10 10 re f';
/** An icon-only button's look: the icon, three times its size. */
const ICON_LOOK = 'q 3 0 0 3 0 0 cm /FRM Do Q';

/** A script action as a file holds it. */
const script = (source: string) => `<< /S /JavaScript /JS (${source}) >>`;
/** The press of an image field, as Acrobat 26 writes it. */
const IMPORTS = script('event.target.buttonImportIcon();');
/** Another script. */
const BEEPS = script('app.beep(0);');

const BUTTON = '/FT /Btn /Ff 65536';
const ICON_ONLY = '/MK << /TP 1 >>';

/** A field of the fixture: its name and the rest of its dictionary. A push button when `family` is left out. */
interface FixtureField {
  readonly name: string;
  readonly family?: string;
  readonly extra?: string;
  /** Its widgets' dictionaries, when it has kids in place of being one with its widget. */
  readonly kids?: readonly string[];
}

/** The object number of the fixture's first field; the logo and its look come before it. */
const FIRST_FIELD = 7;

const FIXTURE_FIELDS: readonly FixtureField[] = [
  // An image field exactly as Acrobat's image field tool writes one: icon
  // only, with the script as its activation action.
  { name: 'Image10_af_image', extra: `${ICON_ONLY} /A ${IMPORTS}` },
  // The same press on mouse up, as another writer puts it.
  { name: 'on_mouse_up', extra: `${ICON_ONLY} /AA << /U ${IMPORTS} >>` },
  // The call with space wherever a script allows it, and no semicolon.
  {
    name: 'spaced_script',
    extra: `${ICON_ONLY} /A ${script(' event . target . buttonImportIcon ( ) ')}`,
  },
  // Other events of the widget say nothing either way.
  {
    name: 'other_events',
    extra: `${ICON_ONLY} /A ${IMPORTS} /AA << /E ${BEEPS} /Fo ${BEEPS} /D ${BEEPS} >>`,
  },
  // A logo: icon only, a picture, and no action.
  { name: 'logo', extra: '/MK << /TP 1 /I 5 0 R >> /AP << /N 6 0 R >>' },
  // An icon-only button that submits the form.
  {
    name: 'submit_icon',
    extra: `${ICON_ONLY} /A << /S /SubmitForm /F << /FS /URL /F (https://forms.example/submit) >> >>`,
  },
  { name: 'other_script', extra: `${ICON_ONLY} /A ${BEEPS}` },
  // The import script with one more statement.
  {
    name: 'more_statements',
    extra: `${ICON_ONLY} /A ${script('event.target.buttonImportIcon(); app.beep(0);')}`,
  },
  // The import script with an action after it.
  {
    name: 'chained',
    extra: `${ICON_ONLY} /A << /S /JavaScript /JS (event.target.buttonImportIcon();) /Next ${BEEPS} >>`,
  },
  // The script on both events of a press.
  { name: 'both_events', extra: `${ICON_ONLY} /A ${IMPORTS} /AA << /U ${IMPORTS} >>` },
  // Two widgets, one with the script and one without.
  { name: 'mixed_boxes', kids: [`${ICON_ONLY} /A ${IMPORTS}`, ICON_ONLY] },
  // Two widgets, both with it.
  {
    name: 'two_boxes',
    kids: [`${ICON_ONLY} /A ${IMPORTS}`, `${ICON_ONLY} /AA << /U ${IMPORTS} >>`],
  },
  { name: 'plain_button', extra: '/MK << /CA (Go) >>' },
  { name: 'text_field', family: '/FT /Tx' },
];

/** What each push button of the fixture reads. */
const FIXTURE_FACTS: Readonly<Record<string, boolean>> = {
  Image10_af_image: true,
  on_mouse_up: true,
  spaced_script: true,
  other_events: true,
  logo: false,
  submit_icon: false,
  other_script: false,
  more_statements: false,
  chained: false,
  both_events: false,
  mixed_boxes: false,
  two_boxes: true,
  plain_button: false,
};

const ACRO_FORM_DEFAULTS =
  '/DA (/Helv 10 Tf 0 g) ' +
  '/DR << /Font << /Helv << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>';

/**
 * One page of push buttons, each 90 x 30 in the left column, that differ in
 * what their press does: an image field as Acrobat writes one, the script
 * on mouse up, spaced out, and beside other events; a logo, a submit
 * button, another script, the script with more after it, and on both
 * events; buttons with two widgets; a plain button and a text field. The
 * right column is free for what a test places.
 */
export const IMAGE_FIELD_PDF = (() => {
  const objects: string[] = [];
  const refs: string[] = [];
  const annots: string[] = [];
  let next = FIRST_FIELD;
  let row = 0;
  const widget = (entries: string) => {
    const top = 770 - row++ * 34;
    return `/Type /Annot /Subtype /Widget /Rect [40 ${top - 30} 130 ${top}] /F 4 /P 3 0 R ${entries}`;
  };
  for (const field of FIXTURE_FIELDS) {
    const own = next++;
    refs.push(`${own} 0 R`);
    const base = `${field.family ?? BUTTON} /T (${field.name}) /DA (/Helv 0 Tf 0 g)`;
    if (!field.kids) {
      annots.push(`${own} 0 R`);
      objects.push(`<< ${base} ${widget(field.extra ?? '')} >>`);
      continue;
    }
    const kids = field.kids.map(() => next++);
    objects.push(`<< ${base} /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] >>`);
    field.kids.forEach((entries, at) => {
      annots.push(`${kids[at]} 0 R`);
      objects.push(`<< /Parent ${own} 0 R ${widget(entries)} >>`);
    });
  }
  return pdfOf([
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${refs.join(' ')}] ${ACRO_FORM_DEFAULTS} >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R ' +
      `/Resources << >> /Annots [${annots.join(' ')}] >>`,
    '<< /Length 0 >>\nstream\n\nendstream',
    `<< /Type /XObject /Subtype /Form /BBox [0 0 30 10] /Resources << >> /Length ${ICON_CONTENT.length} >>\nstream\n${ICON_CONTENT}\nendstream`,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 90 30] /Resources << /XObject << /FRM 5 0 R >> >> /Length ${ICON_LOOK.length} >>\nstream\n${ICON_LOOK}\nendstream`,
    ...objects,
  ]);
})();

/** A signature's contents no engine judges on a read: a few bytes of DER. */
const SEALING_CMS = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);

/**
 * One page a signature seals: the signed field `signed`, whose `/Lock`
 * names `locked_image` and `locked_button`, and four push buttons: an image
 * field and a button the signature froze, and an image field and a button
 * it covers and leaves open.
 */
export const IMAGE_FIELD_SIGNED_PDF = (() => {
  const button = (name: string, top: number, extra: string) =>
    `<< /Type /Annot /Subtype /Widget ${BUTTON} /T (${name}) /Rect [40 ${top - 30} 130 ${top}] ` +
    `/F 4 /P 3 0 R /DA (/Helv 0 Tf 0 g) ${ICON_ONLY}${extra} >>`;
  return sealedPdfOf(
    [
      '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R 7 0 R 8 0 R] ' +
        `/SigFlags 3 ${ACRO_FORM_DEFAULTS} >> >>`,
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 10 0 R /Resources << >> ' +
        '/Annots [4 0 R 5 0 R 6 0 R 7 0 R 8 0 R] >>',
      '<< /Type /Annot /Subtype /Widget /FT /Sig /T (signed) /Rect [330 646 530 690] /F 4 ' +
        '/P 3 0 R /V 9 0 R ' +
        '/Lock << /Type /SigFieldLock /Action /Include /Fields [(locked_image) (locked_button)] >> >>',
      button('locked_image', 770, ` /A ${IMPORTS}`),
      button('locked_button', 730, ''),
      button('open_image', 690, ` /A ${IMPORTS}`),
      button('open_button', 650, ''),
      `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ${SIGNATURE_SLOT} >>`,
      '<< /Length 0 >>\nstream\n\nendstream',
    ],
    SEALING_CMS,
  );
})();

/** A page with no form: where a bundle is imported. */
const BLANK_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << >> >>',
  '<< /Length 0 >>\nstream\n\nendstream',
]);

/** The tokens the suite opens its fixtures with. */
export const IMAGE_FIELD_TOKENS = {
  everything: ['*'],
  /** Designs the form, and writes no script. */
  designer: ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read', 'doc.forms.modify'],
  /** Fills the form in. */
  filler: ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read', 'doc.forms.fill'],
  /** Reads the form. */
  reader: ['doc.open', 'doc.render', 'doc.forms.read'],
} as const satisfies Record<string, readonly string[]>;

export type ImageFieldToken = keyof typeof IMAGE_FIELD_TOKENS;

export interface ImageFieldConformanceOptions {
  label: string;
  makeEngine: () => Promise<Engine> | Engine;
  /** Open a fresh copy of `bytes` (default {@link IMAGE_FIELD_PDF}) with `scope`, acting for `identity`. */
  open: (
    engine: Engine,
    scope: readonly string[],
    identity: Identity,
    bytes?: Uint8Array,
  ) => Promise<DocumentHandle>;
}

const PAGE = toPageRef(3);
const named = (name: string): FormFieldRef => ({ kind: 'fqn', name });
/** A free box in the right column. */
const box = (row: number): PageBox => ({ x: 300, y: 40 + row * 40, width: 90, height: 30 });

/** The press an image field's widget reads: the script, alone, as its activation action. */
const IMPORT_PRESS = {
  activate: {
    root: { type: 'javascript', subtype: 'JavaScript', script: IMPORT_ICON_SCRIPT, next: [] },
    incomplete: false,
    warnings: [],
  },
};

/** An action a designer writes without the right to write scripts. */
const NEXT_PAGE: PdfActionWrite = { type: 'named', name: 'NextPage' };

/** Every object of a saved file by its number, the last one written winning. */
const objectsOf = (pdf: Uint8Array): Map<number, string> => {
  const text = new TextDecoder('latin1').decode(pdf);
  const objects = new Map<number, string>();
  for (const match of text.matchAll(/(\d+) 0 obj\s*([\s\S]*?)\s*endobj/g)) {
    objects.set(Number(match[1]), match[2]!);
  }
  return objects;
};

export function runImageFieldConformance(
  runner: ConformanceTestRunner,
  options: ImageFieldConformanceOptions,
): void {
  const { describe, test, beforeAll, afterAll, expect } = runner;

  describe(`image field conformance: ${options.label}`, () => {
    let engine: Engine;

    beforeAll(async () => {
      engine = await options.makeEngine();
    });

    afterAll(async () => {
      if (engine) await engine.destroy();
    });

    const as = async (
      token: ImageFieldToken,
      body: (doc: DocumentHandle) => Promise<void>,
      bytes?: Uint8Array,
    ) => {
      const doc = await options.open(engine, IMAGE_FIELD_TOKENS[token], {}, bytes);
      try {
        await body(doc);
      } finally {
        await doc.close();
      }
    };

    const refusal = (attempt: Promise<unknown>): Promise<unknown> =>
      attempt.then(
        () => null,
        (error: unknown) => error,
      );
    const codeOf = (error: unknown) =>
      EngineError.is(error) ? error.code : error === null ? 'resolved' : String(error);
    /** The code a write is refused with, or `'resolved'`. */
    const refused = async (attempt: Promise<unknown>) => codeOf(await refusal(attempt));
    /** A write refused over `takesImage`: its code and the member it names. */
    const refusedFact = async (attempt: Promise<unknown>) => {
      const error = await refusal(attempt);
      return [codeOf(error), EngineError.is(error) ? error.details?.field : undefined];
    };
    const OVER_THE_FACT = [EngineErrorCode.InvalidArg, 'takesImage'];

    /** A field's `takesImage`; `undefined` for a kind that has none. */
    const factOf = (field: FormField) =>
      field.kind === 'pushbutton' ? field.takesImage : undefined;
    const read = (doc: DocumentHandle, name: string) => doc.forms.get(named(name));
    /** Every push button's fact, by the field's name. */
    const factsOf = async (doc: DocumentHandle) =>
      Object.fromEntries(
        (await doc.forms.list()).fields.flatMap((field) =>
          field.kind === 'pushbutton' ? [[field.name, field.takesImage]] : [],
        ),
      );

    /** The rows of every widget of field `name`, in the field's order. */
    const rowsOf = async (doc: DocumentHandle, name: string): Promise<WidgetAnnotation[]> => {
      const { fields, widgets } = await doc.forms.list();
      const field = fields.find((f) => f.name === name);
      if (!field) throw new Error(`no field '${name}'`);
      return field.widgets.map((widget) => {
        const row = widgets.find((w) => annotationKey(w.ref) === annotationKey(widget.ref!));
        if (!row) throw new Error(`no row for a widget of '${name}'`);
        return row;
      });
    };
    /** Each widget's actions, in the field's order: `null` for a widget with none. */
    const pressesOf = async (doc: DocumentHandle, name: string) =>
      (await rowsOf(doc, name)).map((row) => row.actions);

    const update = (doc: DocumentHandle, name: string, patch: FormFieldPatch) =>
      doc.apply({ ops: [{ type: 'forms.update', field: named(name), patch }] });
    /** A patch as untyped code could send it: what the types refuse and the engine must too. */
    const loose = (patch: Record<string, unknown>) => patch as FormFieldPatch;

    /** A new image field with a widget per row given, icon only. */
    const imageField = async (doc: DocumentHandle, name: string, rows: readonly number[]) =>
      (
        await doc.forms.create({
          kind: 'pushbutton',
          name,
          takesImage: true,
          widgets: rows.map((row) => ({ page: PAGE, box: box(row), layout: 'image' })),
        })
      ).field;

    /* ── reading ──────────────────────────────────────────────────────────── */

    test("a push button reads the fact from its widgets' press, as Acrobat decides it", async () => {
      await as('reader', async (doc) => {
        expect(await factsOf(doc)).toEqual(FIXTURE_FACTS);
        // Another kind has no such fact.
        expect(factOf(await read(doc, 'text_field'))).toBe(undefined);
        expect('takesImage' in (await read(doc, 'text_field'))).toBe(false);
      });
    });

    test('the fact and the picture are two facts: a logo holds one and takes none', async () => {
      await as('reader', async (doc) => {
        const logo = await read(doc, 'logo');
        expect(logo).toMatchObject({ kind: 'pushbutton', hasImage: true, takesImage: false });
        expect((await rowsOf(doc, 'logo'))[0]!.layout).toBe('image');
        // An image field nobody filled in yet takes one and holds none.
        expect(await read(doc, 'Image10_af_image')).toMatchObject({
          hasImage: false,
          takesImage: true,
        });
        expect((await rowsOf(doc, 'Image10_af_image'))[0]!.layout).toBe('image');
      });
    });

    /* ── writing ──────────────────────────────────────────────────────────── */

    test('a create writes the script on every widget, and it survives a save', async () => {
      let saved: Uint8Array | null = null;
      let widgetNumbers: number[] = [];
      await as('designer', async (doc) => {
        const field = await imageField(doc, 'photo', [0, 1]);
        expect(field).toMatchObject({ kind: 'pushbutton', hasImage: false, takesImage: true });
        expect(await pressesOf(doc, 'photo')).toEqual([IMPORT_PRESS, IMPORT_PRESS]);
        widgetNumbers = field.widgets.map((widget) => widget.objectNumber);
        // Left out or `false`, a button is a button.
        for (const [name, takesImage] of [
          ['plain_1', undefined],
          ['plain_2', false],
        ] as const) {
          const { field: plain } = await doc.forms.create({
            kind: 'pushbutton',
            name,
            ...(takesImage === undefined ? {} : { takesImage }),
            widgets: [{ page: PAGE, box: box(2), layout: 'image' }],
          });
          expect(factOf(plain)).toBe(false);
          expect(await pressesOf(doc, name)).toEqual([null]);
        }
        saved = await doc.download();
      });
      await as(
        'reader',
        async (doc) => {
          expect(await factsOf(doc)).toEqual({
            ...FIXTURE_FACTS,
            photo: true,
            plain_1: false,
            plain_2: false,
          });
          expect(await pressesOf(doc, 'photo')).toEqual([IMPORT_PRESS, IMPORT_PRESS]);
        },
        saved!,
      );
      // In the file: each widget's `/A` is one JavaScript action with the script
      // Acrobat writes, and nothing else.
      const objects = objectsOf(saved!);
      for (const number of widgetNumbers) {
        const action = /\/A (\d+) 0 R/.exec(objects.get(number) ?? '');
        expect(action === null).toBe(false);
        const dictionary = (objects.get(Number(action![1])) ?? '').replace(/\s+/g, '');
        expect(dictionary.includes('/S/JavaScript')).toBe(true);
        expect(dictionary.includes('/JS(event.target.buttonImportIcon\\(\\);)')).toBe(true);
        expect(dictionary.includes('/Next')).toBe(false);
        expect((objects.get(number) ?? '').includes('/AA')).toBe(false);
      }
    });

    test('an update makes a button an image field, and one already is no change', async () => {
      let saved: Uint8Array | null = null;
      await as('designer', async (doc) => {
        const made = await doc.forms.update(named('plain_button'), { takesImage: true });
        expect(factOf(made.field)).toBe(true);
        expect(await pressesOf(doc, 'plain_button')).toEqual([IMPORT_PRESS]);
        // The logo keeps its picture: the fact says nothing of it.
        const logo = await doc.forms.update(named('logo'), { takesImage: true });
        expect(logo.field).toMatchObject({ hasImage: true, takesImage: true });
        // A field that is one already keeps its press as it stands: on mouse up.
        const before = await pressesOf(doc, 'on_mouse_up');
        const same = await doc.forms.update(named('on_mouse_up'), { takesImage: true });
        expect(factOf(same.field)).toBe(true);
        expect(await pressesOf(doc, 'on_mouse_up')).toEqual(before);
        expect(Object.keys(before[0] ?? {})).toEqual(['mouseUp']);
        // Its other events stay as they are.
        const others = await pressesOf(doc, 'other_events');
        await doc.forms.update(named('other_events'), { takesImage: true });
        expect(await pressesOf(doc, 'other_events')).toEqual(others);
        // A widget without the script gets it, and the widget that has it keeps its own.
        const mixed = await doc.forms.update(named('mixed_boxes'), { takesImage: true });
        expect(factOf(mixed.field)).toBe(true);
        expect(await pressesOf(doc, 'mixed_boxes')).toEqual([IMPORT_PRESS, IMPORT_PRESS]);
        // A write that leaves it out keeps it.
        const kept = await doc.forms.update(named('plain_button'), { required: true });
        expect([factOf(kept.field), kept.field.required]).toEqual([true, true]);
        saved = await doc.download();
      });
      await as(
        'reader',
        async (doc) => {
          expect(await factsOf(doc)).toEqual({
            ...FIXTURE_FACTS,
            plain_button: true,
            logo: true,
            mixed_boxes: true,
          });
        },
        saved!,
      );
    });

    test('false takes the script off where the press is exactly it, and leaves any other action alone', async () => {
      let saved: Uint8Array | null = null;
      await as('designer', async (doc) => {
        for (const name of ['Image10_af_image', 'on_mouse_up', 'spaced_script', 'two_boxes']) {
          const off = await doc.forms.update(named(name), { takesImage: false });
          expect(factOf(off.field)).toBe(false);
          expect((await pressesOf(doc, name)).every((actions) => actions === null)).toBe(true);
        }
        // The other events of a widget stay: only its press goes.
        const others = await doc.forms.update(named('other_events'), { takesImage: false });
        expect(factOf(others.field)).toBe(false);
        expect(Object.keys((await pressesOf(doc, 'other_events'))[0] ?? {}).sort()).toEqual([
          'cursorEnter',
          'focus',
          'mouseDown',
        ]);
        // A press that is another action, or the script and more, is not the engine's to remove.
        for (const name of ['submit_icon', 'other_script', 'more_statements', 'chained']) {
          const before = await pressesOf(doc, name);
          const off = await doc.forms.update(named(name), { takesImage: false });
          expect(factOf(off.field)).toBe(false);
          expect(await pressesOf(doc, name)).toEqual(before);
          expect(before[0] === null).toBe(false);
        }
        // The script on both events is not exactly it either: it stays.
        const both = await pressesOf(doc, 'both_events');
        await doc.forms.update(named('both_events'), { takesImage: false });
        expect(await pressesOf(doc, 'both_events')).toEqual(both);
        // Of two widgets, the one whose press is exactly the script loses it.
        await doc.forms.update(named('mixed_boxes'), { takesImage: false });
        expect(await pressesOf(doc, 'mixed_boxes')).toEqual([null, null]);
        saved = await doc.download();
      });
      await as(
        'reader',
        async (doc) => {
          expect(Object.values(await factsOf(doc)).some(Boolean)).toBe(false);
        },
        saved!,
      );
    });

    test('it follows the image: putting one in and taking it out leaves the fact', async () => {
      await as('designer', async (doc) => {
        // An image field made a button keeps the picture it holds.
        await doc.forms.update(named('logo'), { takesImage: true });
        const off = await doc.forms.update(named('logo'), { takesImage: false });
        expect(off.field).toMatchObject({ hasImage: true, takesImage: false });
      });
    });

    /* ── refusals ─────────────────────────────────────────────────────────── */

    test("true is refused while a widget's press runs another action, which is never overwritten", async () => {
      await as('everything', async (doc) => {
        for (const name of [
          'submit_icon',
          'other_script',
          'more_statements',
          'chained',
          'both_events',
        ]) {
          const before = await pressesOf(doc, name);
          expect(await refusedFact(doc.forms.update(named(name), { takesImage: true }))).toEqual(
            OVER_THE_FACT,
          );
          expect(await refusedFact(update(doc, name, { takesImage: true }))).toEqual(OVER_THE_FACT);
          expect(await pressesOf(doc, name)).toEqual(before);
          expect(factOf(await read(doc, name))).toBe(false);
        }
        // One widget in the way refuses the whole write: the free widget stays free.
        const { field } = await doc.forms.create({
          kind: 'pushbutton',
          name: 'half',
          widgets: [
            { page: PAGE, box: box(0), layout: 'image' },
            { page: PAGE, box: box(1), layout: 'image', actions: { activate: NEXT_PAGE } },
          ],
        });
        expect(await refusedFact(doc.forms.update(field.ref, { takesImage: true }))).toEqual(
          OVER_THE_FACT,
        );
        expect((await pressesOf(doc, 'half'))[0]).toBe(null);
        // With the action gone, it is free.
        const [, second] = await rowsOf(doc, 'half');
        await doc.forms.updateWidget(second!.ref, { actions: { activate: null } });
        expect(factOf((await doc.forms.update(field.ref, { takesImage: true })).field)).toBe(true);
      });
    });

    test('a button with no widget has nowhere to keep it', async () => {
      await as('designer', async (doc) => {
        const { field } = await doc.forms.create({ kind: 'pushbutton', name: 'no_box' });
        expect([factOf(field), field.widgets.length]).toEqual([false, 0]);
        expect(await refusedFact(doc.forms.update(field.ref, { takesImage: true }))).toEqual(
          OVER_THE_FACT,
        );
        // It takes `false`, and has nothing to change.
        expect(factOf((await doc.forms.update(field.ref, { takesImage: false })).field)).toBe(
          false,
        );
        // Placed, it can be one.
        await doc.forms.addWidget(field.ref, { page: PAGE, box: box(0), layout: 'image' });
        expect(factOf((await doc.forms.update(field.ref, { takesImage: true })).field)).toBe(true);
        expect(
          await refusedFact(
            doc.forms.create({ kind: 'pushbutton', name: 'never_made', takesImage: true }),
          ),
        ).toEqual(OVER_THE_FACT);
        expect(await refused(doc.forms.get(named('never_made')))).toBe(EngineErrorCode.NotFound);
      });
    });

    test('one write has one author for each press: the fact beside a press action is refused', async () => {
      await as('everything', async (doc) => {
        const presses = [
          { activate: NEXT_PAGE },
          { mouseUp: NEXT_PAGE },
          { activate: null },
          { activate: { type: 'javascript', script: IMPORT_ICON_SCRIPT } as PdfActionWrite },
        ];
        for (const takesImage of [true, false]) {
          for (const actions of presses) {
            const draft: FormFieldDraft = {
              kind: 'pushbutton',
              name: 'never_made',
              takesImage,
              widgets: [{ page: PAGE, box: box(0), layout: 'image', actions }],
            };
            expect(await refusedFact(doc.forms.create(draft))).toEqual(OVER_THE_FACT);
          }
        }
        expect(await refused(doc.forms.get(named('never_made')))).toBe(EngineErrorCode.NotFound);
        // Another event of the widget is no press: it goes beside the fact.
        const { field } = await doc.forms.create({
          kind: 'pushbutton',
          name: 'with_focus',
          takesImage: true,
          widgets: [{ page: PAGE, box: box(0), layout: 'image', actions: { focus: NEXT_PAGE } }],
        });
        expect(factOf(field)).toBe(true);
        expect(Object.keys((await pressesOf(doc, 'with_focus'))[0] ?? {}).sort()).toEqual([
          'activate',
          'focus',
        ]);
      });
    });

    test('it goes on a push button only, as true or false', async () => {
      await as('everything', async (doc) => {
        for (const takesImage of [true, false]) {
          expect(await refused(doc.forms.update(named('text_field'), loose({ takesImage })))).toBe(
            EngineErrorCode.InvalidArg,
          );
          expect(await refused(update(doc, 'text_field', loose({ takesImage })))).toBe(
            EngineErrorCode.InvalidArg,
          );
          const draft = {
            kind: 'text',
            name: 'never_made',
            takesImage,
          } as unknown as FormFieldDraft;
          expect(await refused(doc.forms.create(draft))).toBe(EngineErrorCode.InvalidArg);
        }
        for (const takesImage of ['yes', 1, null, {}]) {
          expect(
            await refused(doc.forms.update(named('plain_button'), loose({ takesImage }))),
          ).toBe(EngineErrorCode.InvalidArg);
        }
        expect(factOf(await read(doc, 'plain_button'))).toBe(false);
        expect(await refused(doc.forms.get(named('never_made')))).toBe(EngineErrorCode.NotFound);
      });
    });

    /* ── rights ───────────────────────────────────────────────────────────── */

    test('it takes form design and no right to write scripts, which the script itself still takes', async () => {
      await as('designer', async (doc) => {
        // The fact: form design is enough.
        expect(factOf(await imageField(doc, 'photo', [0]))).toBe(true);
        // The same script, written as an action, is a script.
        const scripted = await refusal(
          doc.forms.create({
            kind: 'pushbutton',
            name: 'never_made',
            widgets: [
              {
                page: PAGE,
                box: box(1),
                actions: { activate: { type: 'javascript', script: IMPORT_ICON_SCRIPT } },
              },
            ],
          }),
        );
        expect(codeOf(scripted)).toBe(EngineErrorCode.Forbidden);
        expect((scripted as EngineError).details).toMatchObject({ required: 'doc.forms.script' });
      });
      await as('filler', async (doc) => {
        const writes: (() => Promise<unknown>)[] = [
          () => doc.forms.update(named('plain_button'), { takesImage: true }),
          () => doc.forms.update(named('Image10_af_image'), { takesImage: false }),
          () => update(doc, 'plain_button', { takesImage: true }),
        ];
        for (const write of writes) {
          const error = await refusal(write());
          expect(codeOf(error)).toBe(EngineErrorCode.Forbidden);
          expect((error as EngineError).details).toMatchObject({ required: 'doc.forms.modify' });
        }
        expect(factOf(await read(doc, 'Image10_af_image'))).toBe(true);
      });
    });

    /* ── a new place ─────────────────────────────────────────────────────── */

    test('a widget added to an image field gets the script too, and to a button none', async () => {
      await as('designer', async (doc) => {
        const added = await doc.forms.addWidget(named('Image10_af_image'), {
          page: PAGE,
          box: box(0),
          layout: 'image',
        });
        expect(factOf(added.field)).toBe(true);
        expect(await pressesOf(doc, 'Image10_af_image')).toEqual([IMPORT_PRESS, IMPORT_PRESS]);
        // A button's new widget has no press.
        const plain = await doc.forms.addWidget(named('logo'), { page: PAGE, box: box(1) });
        expect(factOf(plain.field)).toBe(false);
        expect(await pressesOf(doc, 'logo')).toEqual([null, null]);
        // A widget that names a press of its own keeps it, and the field is a button with it.
        const own = await doc.forms.addWidget(named('on_mouse_up'), {
          page: PAGE,
          box: box(2),
          actions: { activate: NEXT_PAGE },
        });
        expect(factOf(own.field)).toBe(false);
      });
    });

    /* ── undo ─────────────────────────────────────────────────────────────── */

    test('it is one change: an undo takes the script off again, and its undo puts it back', async () => {
      await as('designer', async (doc) => {
        const events: DocumentEvent[] = [];
        const stop = doc.events.subscribe((event) => {
          if (event.type.startsWith('forms.')) events.push(event);
        });
        await doc.forms.update(named('mixed_boxes'), { takesImage: true }, { opId: 'fact-1' });
        stop();
        expect(events.map((event) => event.type)).toEqual(['forms.updated']);
        expect(factOf(await read(doc, 'mixed_boxes'))).toBe(true);

        const undo = await doc.apply({ undoOf: 'fact-1' });
        expect(undo.items.map((item) => item.type)).toEqual(['forms.update']);
        expect(factOf(await read(doc, 'mixed_boxes'))).toBe(false);
        expect(await pressesOf(doc, 'mixed_boxes')).toEqual([IMPORT_PRESS, null]);
        await doc.apply({ undoOf: undo.meta.opId });
        expect(factOf(await read(doc, 'mixed_boxes'))).toBe(true);
        expect(await pressesOf(doc, 'mixed_boxes')).toEqual([IMPORT_PRESS, IMPORT_PRESS]);

        // Taking it off, undone: the press comes back where it was, on mouse up.
        const before = await pressesOf(doc, 'on_mouse_up');
        await doc.forms.update(named('on_mouse_up'), { takesImage: false }, { opId: 'fact-2' });
        await doc.apply({ undoOf: 'fact-2' });
        expect(factOf(await read(doc, 'on_mouse_up'))).toBe(true);
        expect(await pressesOf(doc, 'on_mouse_up')).toEqual(before);

        // A create and an added widget, undone.
        await doc.apply(
          {
            ops: [
              {
                type: 'forms.create',
                draft: {
                  kind: 'pushbutton',
                  name: 'photo',
                  takesImage: true,
                  widgets: [{ page: PAGE, box: box(0), layout: 'image' }],
                },
              },
            ],
          },
          { opId: 'fact-3' },
        );
        expect(factOf(await read(doc, 'photo'))).toBe(true);
        await doc.apply({ undoOf: 'fact-3' });
        expect(await refused(doc.forms.get(named('photo')))).toBe(EngineErrorCode.NotFound);
        await doc.forms.addWidget(
          named('Image10_af_image'),
          { page: PAGE, box: box(1), layout: 'image' },
          { opId: 'fact-4' },
        );
        await doc.apply({ undoOf: 'fact-4' });
        expect(await pressesOf(doc, 'Image10_af_image')).toEqual([IMPORT_PRESS]);
        expect(factOf(await read(doc, 'Image10_af_image'))).toBe(true);
      });
    });

    test('an update expects the fact, and an undo that can no longer hold leaves it alone', async () => {
      await as('everything', async (doc) => {
        const expects = (takesImage: boolean) =>
          doc.apply({
            ops: [
              {
                type: 'forms.update',
                field: named('plain_button'),
                patch: { required: true },
                expect: { takesImage },
              },
            ],
          });
        expect(await refused(expects(true))).toBe(EngineErrorCode.ChangeConflict);
        expect(await refused(expects(false))).toBe('resolved');

        // Made a button, then given another press: the undo can't put the script back.
        await doc.forms.update(named('Image10_af_image'), { takesImage: false }, { opId: 'off' });
        const [row] = await rowsOf(doc, 'Image10_af_image');
        await doc.forms.updateWidget(row!.ref, { actions: { activate: NEXT_PAGE } });
        const undo = await doc.apply({ undoOf: 'off' });
        expect(undo.items.length).toBe(1);
        expect(factOf(await read(doc, 'Image10_af_image'))).toBe(false);
        expect(Object.keys((await pressesOf(doc, 'Image10_af_image'))[0] ?? {})).toEqual([
          'activate',
        ]);
      });
    });

    /* ── copies and bundles ───────────────────────────────────────────────── */

    test('a copy is an image field too, with or without the right to write scripts', async () => {
      for (const token of ['designer', 'everything'] as const) {
        await as(token, async (doc) => {
          const copied = await doc.forms.copy([named('Image10_af_image'), named('on_mouse_up')], {
            offset: { x: 260, y: 0 },
          });
          expect(copied.dropped).toEqual([]);
          expect(copied.fields.map((field) => [field.name, factOf(field)])).toEqual([
            ['Image10_af_image_2', true],
            ['on_mouse_up_2', true],
          ]);
          expect(await pressesOf(doc, 'Image10_af_image_2')).toEqual([IMPORT_PRESS]);
          // A button's copy is a button, and its action comes along when it may.
          const logo = await doc.forms.copy([named('logo')], { offset: { x: 260, y: 0 } });
          expect(logo.fields.map((field) => factOf(field))).toEqual([false]);
        });
      }
      // Without the right, a script that is not the fact is left out and listed.
      await as('designer', async (doc) => {
        const copied = await doc.forms.copy([named('more_statements'), named('mixed_boxes')], {
          offset: { x: 260, y: 0 },
        });
        expect(copied.fields.map((field) => factOf(field))).toEqual([false, false]);
        expect(copied.dropped.map((drop) => [drop.field, drop.reason])).toEqual([
          ['actions.activate', 'script-not-allowed'],
          ['actions.activate', 'script-not-allowed'],
        ]);
        // One widget of a button, copied alone, is what that widget makes it.
        const [scripted] = await rowsOf(doc, 'mixed_boxes');
        const one = await doc.forms.copy([named('mixed_boxes')], {
          widgets: [scripted!.ref],
          offset: { x: 260, y: 40 },
        });
        expect(one.dropped).toEqual([]);
        expect(one.fields.map((field) => factOf(field))).toEqual([true]);
      });
    });

    test('an export carries the fact, and an import makes an image field without the right to write scripts', async () => {
      let bundle: Awaited<ReturnType<DocumentHandle['forms']['export']>> | null = null;
      const names = ['Image10_af_image', 'on_mouse_up', 'two_boxes', 'logo', 'mixed_boxes'];
      const expected = {
        Image10_af_image: true,
        on_mouse_up: true,
        two_boxes: true,
        logo: false,
        mixed_boxes: false,
      };
      await as('designer', async (doc) => {
        bundle = await doc.forms.export({ fields: names.map(named) });
      });
      const exported = bundle!;
      expect(
        Object.fromEntries(exported.fields.map(({ data }) => [data.name, factOf(data)])),
      ).toEqual(expected);

      let saved: Uint8Array | null = null;
      await as(
        'designer',
        async (doc) => {
          const imported = await doc.forms.import(exported, { attribution: 'stamp' });
          expect(
            Object.fromEntries(imported.fields.map((field) => [field.name, factOf(field)])),
          ).toEqual(expected);
          // The one script that is no fact, on a button with a widget without it, is left out and listed.
          expect(imported.dropped.map((drop) => [drop.field, drop.reason])).toEqual([
            ['actions.activate', 'script-not-allowed'],
          ]);
          // The script is written once on each widget, as its activation action.
          expect(await pressesOf(doc, 'Image10_af_image')).toEqual([IMPORT_PRESS]);
          expect(await pressesOf(doc, 'on_mouse_up')).toEqual([IMPORT_PRESS]);
          expect(await pressesOf(doc, 'two_boxes')).toEqual([IMPORT_PRESS, IMPORT_PRESS]);
          expect(await pressesOf(doc, 'mixed_boxes')).toEqual([null, null]);
          saved = await doc.download();
        },
        BLANK_PDF,
      );
      await as(
        'reader',
        async (doc) => {
          expect(await factsOf(doc)).toEqual(expected);
        },
        saved!,
      );
      // With the right, each press comes along as it stands, and reads the same.
      await as(
        'everything',
        async (doc) => {
          const imported = await doc.forms.import(exported);
          expect(imported.dropped).toEqual([]);
          expect(
            Object.fromEntries(imported.fields.map((field) => [field.name, factOf(field)])),
          ).toEqual(expected);
          expect(Object.keys((await pressesOf(doc, 'on_mouse_up'))[0] ?? {})).toEqual(['mouseUp']);
          expect(await pressesOf(doc, 'mixed_boxes')).toEqual([IMPORT_PRESS, null]);
        },
        BLANK_PDF,
      );
    });

    /* ── signatures ───────────────────────────────────────────────────────── */

    test('a field a signature locked keeps what it has, and an open one is written', async () => {
      await as(
        'everything',
        async (doc) => {
          expect(await factsOf(doc)).toEqual({
            locked_image: true,
            locked_button: false,
            open_image: true,
            open_button: false,
          });
          for (const [name, takesImage] of [
            ['locked_image', false],
            ['locked_image', true],
            ['locked_button', true],
            ['locked_button', false],
          ] as const) {
            expect(await refused(doc.forms.update(named(name), { takesImage }))).toBe(
              EngineErrorCode.ProtectedDocument,
            );
            expect(await refused(update(doc, name, { takesImage }))).toBe(
              EngineErrorCode.ProtectedDocument,
            );
          }
          expect(
            await refused(doc.forms.addWidget(named('locked_image'), { page: PAGE, box: box(0) })),
          ).toBe(EngineErrorCode.ProtectedDocument);
          expect(
            factOf((await doc.forms.update(named('open_image'), { takesImage: false })).field),
          ).toBe(false);
          expect(
            factOf((await doc.forms.update(named('open_button'), { takesImage: true })).field),
          ).toBe(true);
          expect(await factsOf(doc)).toEqual({
            locked_image: true,
            locked_button: false,
            open_image: false,
            open_button: true,
          });
        },
        IMAGE_FIELD_SIGNED_PDF,
      );
    });

    test('on a field a signature covers and leaves open, it is judged as any change of the design', async () => {
      /** What the signature makes of field `open_button` after `patch`: the verdict. */
      const judged = async (patch: FormFieldPatch) => {
        let verdict: string | null = null;
        await as(
          'everything',
          async (doc) => {
            await doc.forms.update(named('open_button'), patch);
            const analysis = await doc.signatures.analyze({
              since: { signatureIndex: 0 },
              until: 'working-copy',
            });
            verdict = analysis.verdict;
          },
          IMAGE_FIELD_SIGNED_PDF,
        );
        return verdict;
      };
      expect(await judged({ takesImage: true })).toBe(await judged({ purpose: 'photo' }));
      expect(await judged({ takesImage: true })).toBe('forbidden');
    });
  });
}
