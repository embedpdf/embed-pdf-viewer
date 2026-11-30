import { describe, expect, it, vi } from 'vitest';
import {
  createKernel,
  toPageRef,
  type DocumentHandle,
  type Engine,
  type PageLayout,
} from '@embedpdf/core';
import {
  pageSpaceBoxesOf,
  type FormField,
  type FormFieldRef,
  type FormSnapshot,
} from '@embedpdf/engine-core/runtime';
import { interactionPlugin } from '@embedpdf/plugin-interaction';

import { formPlugin } from '../../src/form.plugin';
import { FormToken } from '../../src/host-contract';

/**
 * The text someone is typing in a field waits in the plugin until blur or Enter commits it. A
 * download commits it first, so the file has what the user sees, and so does a signing, with
 * `commitDraftTexts()`. A draft leaves when the form takes it, when the person types something
 * else or gives the edit up, or, for a box that was left, when its field takes another value:
 * text the form refuses stays, and so does text whose write failed with the cursor in the box.
 */

const box = { left: 0, bottom: 0, right: 600, top: 800 };
const page = {
  index: 0,
  ref: toPageRef(1),
  label: null,
  size: { width: 600, height: 800 },
  rotation: 0,
  userUnit: 1,
  boxes: pageSpaceBoxesOf({ media: box, crop: box, bleed: box, trim: box, art: box }),
  pdfCropBox: box,
} as PageLayout;

const NAME: FormFieldRef = { kind: 'objectNumber', objectNumber: 5 };
/** A date field: text that is no date is refused by the field's own check. */
const BORN: FormFieldRef = { kind: 'objectNumber', objectNumber: 6 };

/** What makes the date field another field than the name. */
const BORN_FIELD = {
  ref: BORN,
  name: 'born',
  widgets: [{ objectNumber: 10, page: toPageRef(1) }],
  format: { kind: 'date', pattern: 'dd/mm/yyyy' },
} as Partial<FormField>;

const textField = (value: string, about: Partial<FormField> = {}): FormField =>
  ({
    ref: NAME,
    name: 'name',
    kind: 'text',
    origin: 'acroform',
    readOnly: false,
    required: false,
    noExport: false,
    alternateName: null,
    mappingName: null,
    createdBy: null,
    createdAt: null,
    filledBy: null,
    filledByName: null,
    filledAt: null,
    importedBy: null,
    widgets: [{ objectNumber: 9, page: toPageRef(1) }],
    value,
    valueEntry: { kind: 'scalar', value },
    defaultValue: '',
    maxLength: null,
    multiline: false,
    password: false,
    comb: false,
    ...about,
  }) as unknown as FormField;

const snapshot: FormSnapshot = {
  formKind: 'acroform',
  needsAppearances: false,
  widgets: [],
  fields: [textField(''), textField('', BORN_FIELD)],
  calculationOrder: [],
};

/** A document whose value writes wait until the test lets them land, or fail when it says so. */
async function boot() {
  const log: string[] = [];
  const listeners = new Set<(event: unknown) => void>();
  const writes: Array<() => void> = [];
  /** How many of the next writes fail, as when the connection drops. */
  const failing = { next: 0 };
  const handle = {
    id: 'd',
    events: {
      subscribe: (listener: (event: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      lastServerSequence: () => null,
    },
    pages: { list: () => Promise.resolve({ pageCount: 1, labels: [], pages: [page] }) },
    security: { allows: () => true, allowsField: () => true },
    forms: {
      list: () => Promise.resolve(snapshot),
    },
    apply: (
      change: { ops: Array<{ field: { objectNumber?: number }; value: { value: string } }> },
      { opId }: { opId: string },
    ) =>
      new Promise((resolve, reject) =>
        writes.push(() => {
          const { value } = change.ops[0]!.value;
          const about = change.ops[0]!.field.objectNumber === 6 ? BORN_FIELD : {};
          if (failing.next > 0) {
            failing.next -= 1;
            log.push(`failed:${value}`);
            reject(new Error('the connection dropped'));
            return;
          }
          log.push(`write:${value}`);
          const meta = {
            affectedPages: [],
            cacheDelta: null,
            changedFields: [],
            changedWidgets: [],
          };
          // Like both real engines: the event is published before the promise settles.
          const event = {
            type: 'forms.valueSet',
            origin: { kind: 'local', transaction: { id: opId, index: 0, count: 1 } },
            field: textField(value, about),
            widgets: [],
            meta,
          };
          listeners.forEach((listener) => listener(event));
          resolve({ items: [], meta: { ...meta, opId, undoable: true } });
        }),
      ),
    download: vi.fn(async () => {
      log.push('download');
      return new Uint8Array([1]);
    }),
    // Calls' facts and working sets change nothing here: the same document.
    with() {
      return this;
    },
    setWorkingSet: () => {},
    close: () => Promise.resolve(),
  } as unknown as DocumentHandle;
  const engine = {
    open: () => Promise.resolve(handle),
    destroy: () => Promise.resolve(),
  } as unknown as Engine;
  const kernel = createKernel({ engine, plugins: [interactionPlugin(), formPlugin()] });
  await kernel.start();
  await kernel.documents.open({ kind: 'bytes', id: 'd', bytes: new Uint8Array() });
  await tick();
  return { kernel, form: kernel.capability(FormToken, 'd'), writes, log, failing };
}

const tick = () => new Promise((resolve) => setTimeout(resolve));

describe('the text being typed in a field', () => {
  it('is written before a download reads the file', async () => {
    const { kernel, form, writes, log } = await boot();
    form.draftText(NAME, 'Ada Lovelace'); // typing: nothing is written yet
    expect(writes).toHaveLength(0);

    const saving = kernel.documents.download('d');
    await tick();
    expect(writes).toHaveLength(1); // the download committed the draft
    expect(log).toEqual([]);

    writes[0]!();
    await saving;
    expect(log).toEqual(['write:Ada Lovelace', 'download']);
    await kernel.destroy();
  });

  it('is written once on commit, and a discarded draft is never written', async () => {
    const { kernel, form, writes } = await boot();
    form.draftText(NAME, 'Ada');
    const committed = form.commitDraftText(NAME);
    await tick();
    writes[0]!();
    await expect(committed).resolves.not.toBeNull(); // written
    await expect(form.commitDraftText(NAME)).resolves.toBeNull(); // nothing left to write

    form.draftText(NAME, 'Grace');
    form.discardDraftText(NAME); // Escape
    await kernel.documents.download('d');
    expect(writes).toHaveLength(1);
    await kernel.destroy();
  });

  it('every draft is written at once on request, and there is nothing to write without one', async () => {
    const { kernel, form, writes, log } = await boot();
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    expect(writes).toHaveLength(0);

    form.draftText(NAME, 'Ada Lovelace'); // typing: nothing is written yet
    const committed = form.commitDraftTexts();
    await tick();
    expect(writes).toHaveLength(1);
    writes[0]!();
    const results = await committed;
    expect(results.map((result) => [result.field.name, result.status])).toEqual([
      ['name', 'applied'],
    ]);
    expect(log).toEqual(['write:Ada Lovelace']);
    // The draft is gone: leaving the box writes nothing more.
    await expect(form.commitDraftText(NAME)).resolves.toBeNull();
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    await kernel.destroy();
  });
});

describe('typed text the form refuses', () => {
  const told = (results: readonly { field: FormField; status: string }[]) =>
    results.map((result) => [result.field.name, result.status]);

  it('stays a draft with the cursor in the box: commitDraftTexts() asks the form again each time', async () => {
    const { kernel, form, writes } = await boot();
    let refusals = 0;
    form.onValidationRejected(() => (refusals += 1));
    form.draftText(BORN, 'not a date');
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    // The cursor may still be in the box: the text is still what it shows, and a rule may
    // take it by now.
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    expect(refusals).toBe(2);
    expect(writes).toHaveLength(0);
    await kernel.destroy();
  });

  it('stays once the box is left: it is told whenever a signing asks, and not written again', async () => {
    const { kernel, form, writes } = await boot();
    let refusals = 0;
    form.onValidationRejected(() => (refusals += 1));
    form.draftText(BORN, 'not a date');
    await expect(form.commitDraftText(BORN)).resolves.toMatchObject({ status: 'rejected' });
    expect(refusals).toBe(1);
    // Long after the write ended: a press on a button arrives as a click well after the box
    // lost the cursor.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    // Told, not asked: nobody is looking at that text any more.
    expect(refusals).toBe(1);
    // Leaving the box once more is the person's own act: the form is asked again.
    await expect(form.commitDraftText(BORN)).resolves.toMatchObject({ status: 'rejected' });
    expect(refusals).toBe(2);
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    // Until the edit is given up.
    form.discardDraftText(BORN);
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    await expect(form.commitDraftText(BORN)).resolves.toBeNull();
    expect(refusals).toBe(2);
    expect(writes).toHaveLength(0);
    await kernel.destroy();
  });

  it('is asked about by a download once, and left in its box after', async () => {
    const { kernel, form, log } = await boot();
    let refusals = 0;
    form.onValidationRejected(() => (refusals += 1));
    form.draftText(BORN, 'not a date');
    await kernel.documents.download('d');
    expect(refusals).toBe(1);
    // A second download, as an app that saves on a timer makes: the form is not asked again.
    await kernel.documents.download('d');
    expect(refusals).toBe(1);
    expect(log).toEqual(['download', 'download']);
    // The text is still typed text: a signing asks, and leaving the box asks.
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    expect(refusals).toBe(2);
    await kernel.destroy();
  });

  it('is gone once the edit is given up', async () => {
    const { kernel, form, writes } = await boot();
    form.draftText(BORN, 'not a date');
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    form.discardDraftText(BORN); // Escape
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    await expect(form.commitDraftText(BORN)).resolves.toBeNull();
    expect(writes).toHaveLength(0);
    await kernel.destroy();
  });

  it('is told to commitDraftTexts() when a box that was just left started the write', async () => {
    const { kernel, form } = await boot();
    form.draftText(BORN, 'not a date');
    // A press on a button: the box loses the cursor first, then the button's call runs.
    const leaving = form.commitDraftText(BORN);
    const asked = form.commitDraftTexts();
    expect(told(await asked)).toEqual([['born', 'rejected']]);
    await expect(leaving).resolves.toMatchObject({ status: 'rejected' });
    // And after it: the refusal is kept, not caught while the write happens to be on its way.
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    await kernel.destroy();
  });

  it('is kept when its box is left while someone else is already writing the text', async () => {
    const { kernel, form } = await boot();
    form.draftText(BORN, 'not a date');
    // A signing, or a download, started the write: from its first step the form shows the
    // typed text, which is what the box being left would read as the field's value.
    const asked = form.commitDraftTexts();
    const leaving = form.commitDraftText(BORN);
    expect(told(await asked)).toEqual([['born', 'rejected']]);
    await expect(leaving).resolves.toMatchObject({ status: 'rejected' });
    // The form took the text back: that is no other value for the field.
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    await kernel.destroy();
  });

  it('is kept when its box is left once more while a signing asks', async () => {
    const { kernel, form } = await boot();
    form.draftText(BORN, 'not a date');
    await expect(form.commitDraftText(BORN)).resolves.toMatchObject({ status: 'rejected' });
    // A box that kept the text is left again, and the signing asks in the same moment.
    const leaving = form.commitDraftText(BORN);
    const asked = form.commitDraftTexts();
    expect(told(await asked)).toEqual([['born', 'rejected']]);
    await expect(leaving).resolves.toMatchObject({ status: 'rejected' });
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    await kernel.destroy();
  });

  it('is nobody’s once its field takes another value, and not while that value is only on its way', async () => {
    const { kernel, form, writes } = await boot();
    form.draftText(BORN, 'not a date');
    await expect(form.commitDraftText(BORN)).resolves.toMatchObject({ status: 'rejected' });
    // A date picked from a calendar beside the field: written, and not confirmed yet.
    const picked = form.setValue(BORN, { value: '01/02/2000' });
    await tick();
    expect(writes).toHaveLength(1);
    // It may still be refused, and the field then holds what it held: the edit is not over.
    expect(told(await form.commitDraftTexts())).toEqual([['born', 'rejected']]);
    writes[0]!();
    await expect(picked).resolves.toMatchObject({ status: 'applied' });
    // The field holds the picked date, the box shows it, and the refused text is gone.
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    await expect(form.commitDraftText(BORN)).resolves.toBeNull();
    await kernel.destroy();
  });
});

describe('typed text whose write fails', () => {
  it('stays a draft with the cursor in the box, and is written by the next call', async () => {
    const { kernel, form, writes, log, failing } = await boot();
    form.draftText(NAME, 'Ada Lovelace');
    failing.next = 1;
    const first = form.commitDraftTexts();
    await tick();
    writes[0]!();
    await expect(first).rejects.toMatchObject({ name: 'PluginError' });
    // The box still shows the text: nothing took it, so it is still to write.
    const second = form.commitDraftTexts();
    await tick();
    expect(writes).toHaveLength(2);
    writes[1]!();
    expect((await second).map((result) => result.status)).toEqual(['applied']);
    expect(log).toEqual(['failed:Ada Lovelace', 'write:Ada Lovelace']);
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    await kernel.destroy();
  });

  it('is written again by the next download too', async () => {
    const { kernel, form, writes, log, failing } = await boot();
    form.draftText(NAME, 'Ada Lovelace');
    failing.next = 1;
    const first = kernel.documents.download('d');
    await tick();
    writes[0]!();
    await first;
    const second = kernel.documents.download('d');
    await tick();
    writes[1]!();
    await second;
    expect(log).toEqual(['failed:Ada Lovelace', 'download', 'write:Ada Lovelace', 'download']);
    await kernel.destroy();
  });

  it('is gone when its box was left: the box puts the field’s value back', async () => {
    const { kernel, form, writes, failing } = await boot();
    form.draftText(NAME, 'Ada Lovelace');
    failing.next = 1;
    const leaving = form.commitDraftText(NAME);
    await tick();
    writes[0]!();
    await expect(leaving).rejects.toMatchObject({ name: 'PluginError' });
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    await expect(form.commitDraftText(NAME)).resolves.toBeNull();
    expect(writes).toHaveLength(1);
    await kernel.destroy();
  });
});

describe('a draft whose write is on its way', () => {
  it('is written once, whoever asks meanwhile, and everyone gets that write', async () => {
    const { kernel, form, writes, log } = await boot();
    form.draftText(NAME, 'Ada');
    const first = form.commitDraftTexts();
    const second = form.commitDraftTexts();
    const leaving = form.commitDraftText(NAME); // the box is left meanwhile
    await tick();
    expect(writes).toHaveLength(1);
    writes[0]!();
    expect((await first).map((result) => result.status)).toEqual(['applied']);
    expect((await second).map((result) => result.status)).toEqual(['applied']);
    await expect(leaving).resolves.toMatchObject({ status: 'applied' });
    expect(log).toEqual(['write:Ada']);
    await expect(form.commitDraftTexts()).resolves.toEqual([]);
    await kernel.destroy();
  });

  it('is waited for by commitDraftTexts() when a box that was just left started it', async () => {
    const { kernel, form, writes, log } = await boot();
    form.draftText(NAME, 'Ada');
    const leaving = form.commitDraftText(NAME);
    let answered = false;
    const asked = form.commitDraftTexts().then((results) => {
      answered = true;
      return results;
    });
    await tick();
    expect(writes).toHaveLength(1);
    expect(answered).toBe(false);
    writes[0]!();
    expect((await asked).map((result) => result.status)).toEqual(['applied']);
    await leaving;
    expect(log).toEqual(['write:Ada']);
    await kernel.destroy();
  });

  it('leaves what is typed meanwhile as another draft', async () => {
    const { kernel, form, writes, log } = await boot();
    form.draftText(NAME, 'Ada');
    const asked = form.commitDraftTexts();
    await tick();
    form.draftText(NAME, 'Ada Lovelace'); // typed on while the first text is written
    writes[0]!();
    await asked;
    const leaving = form.commitDraftText(NAME);
    await tick();
    writes[1]!();
    await expect(leaving).resolves.toMatchObject({ status: 'applied' });
    expect(log).toEqual(['write:Ada', 'write:Ada Lovelace']);
    await kernel.destroy();
  });
});
