/**
 * An abort can come too late to stop a write: the server made it, and its
 * answer is on its way. The write is in the document then, so the session
 * that made it announces it as any other write, though nobody waits for its
 * answer any more. A prepared signing is the exception: it is cancelled,
 * since nobody could complete it.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDetachedCms, createTestSigner, profileFor } from '@embedpdf/core-signature';
import {
  isAbortError,
  type AbortablePromise,
  type AnnotationBundle,
  type AnnotationRef,
  type DocumentEvent,
  type DocumentHandle,
  type FormBundle,
  type FormFieldRef,
  type PageRef,
  type SignatureCompleteInput,
  type SignaturePrepared,
  type SignatureSubFilter,
} from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  buildDbSeededFixture,
  docScopedToken,
  seedDocument,
  teardownDbSeededFixture,
  type DbSeededFixture,
} from './_helpers/db-seeded-app';
import { cloudEngine } from '../src/index';

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../packages/engine/main/test/fixtures',
);
const fixture = async (name: string) => new Uint8Array(await readFile(resolve(fixtures, name)));

const TENANT = 'aborted-writes-tenant';
const DOC = 'aborted-writes-doc';

const fqn = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const NAME = fqn('name');
const SIG = fqn('sig');
const box = (x: number, y = 40) => ({ x, y, width: 40, height: 30 });
const DER = Uint8Array.from([0x30, 0x03, 0x02, 0x01, 0x01]);

/** What completes the signing `prepared`, signed by a test signer. */
async function completionOf(prepared: SignaturePrepared): Promise<SignatureCompleteInput> {
  const { signingId, expectedVersion, digest, algorithm: hash } = prepared;
  const signer = await createTestSigner({ commonName: 'Ann' });
  const profile = profileFor(prepared.subFilter as SignatureSubFilter);
  const cms = await buildDetachedCms({ digest, hash, profile, signer });
  return { signingId, expectedVersion, cms };
}

let fx: DbSeededFixture;
let annotations: AnnotationBundle;
let fields: FormBundle;
let artwork: Uint8Array;
let layers = 0;
const engines: { destroy(): PromiseLike<void> }[] = [];

beforeAll(async () => {
  fx = await buildDbSeededFixture({ secret: 'cloud-aborted-writes-secret' });
  artwork = await fixture('signature_artwork.pdf');
  await seedDocument(fx, TENANT, `${DOC}-plain`, await fixture('hello_world.pdf'));
  const { doc } = await open('default', `${DOC}-plain`);
  const page = (await doc.pages.list()).pages[0]!.ref;
  await doc.page(page).annotations.create({ subtype: 'square', box: box(20) });
  await doc.page(page).annotations.create({ subtype: 'redact', rect: box(80) });
  await doc.forms.create({ kind: 'text', name: 'name', widgets: [{ page, rect: box(140) }] });
  await doc.forms.create({
    kind: 'signature',
    name: 'sig',
    widgets: [{ page, rect: box(140, 200) }],
  });
  await doc.forms.setValue(NAME, { value: 'filled' });
  annotations = await doc.annotations.export();
  fields = await doc.forms.export({ fields: [NAME] });
  await seedDocument(fx, TENANT, DOC, await doc.download());
});

afterAll(async () => {
  for (const engine of engines) await engine.destroy();
  await teardownDbSeededFixture(fx);
});

/** One editing session on a layer, and a hook on the answer to its next write. */
interface Session {
  readonly doc: DocumentHandle;
  /** Called once, when the server's answer to the session's next write is here. */
  onAnswer: (() => void) | null;
  /** The reads that named a version the server doesn't have any more. */
  readonly stale: string[];
}

async function open(layer: string, docId = DOC): Promise<Session> {
  const session = { onAnswer: null as (() => void) | null, stale: [] as string[] };
  const engine = cloudEngine({
    baseUrl: fx.baseUrl,
    token: docScopedToken(fx, TENANT, docId, ['*'], layer),
    fetch: async (input, init) => {
      const answer = await fetch(input, init);
      if (answer.status === 404 && init?.method === 'GET') session.stale.push(String(input));
      if (new Headers(init?.headers).has('Idempotency-Key') || isChanges(input)) {
        const hook = session.onAnswer;
        session.onAnswer = null;
        hook?.();
      }
      return answer;
    },
  });
  engines.push(engine);
  const doc = await engine.open({ kind: 'id', id: docId, layerName: layer });
  return Object.assign(session, { doc });
}

const isChanges = (input: RequestInfo | URL) => String(input).endsWith('/changes');

/** A layer nothing was written on yet. */
const newLayer = () => `aborted-${++layers}`;

/** Abort `ask`'s call when the server's answer to it is here: too late to stop it. */
async function abortTooLate(session: Session, ask: () => AbortablePromise<unknown>): Promise<void> {
  let answered = false;
  const call = ask();
  session.onAnswer = () => {
    answered = true;
    call.abort('left');
  };
  const failure = await call.then(
    () => null,
    (error: unknown) => error,
  );
  expect(answered).toBe(true);
  expect(isAbortError(failure)).toBe(true);
}

/** What `doc` announces from now on: each event's type, its place in its write, and whose it is. */
function announcedBy(doc: DocumentHandle): string[] {
  const heard: string[] = [];
  doc.events.subscribe((event: DocumentEvent) => {
    if (!('origin' in event)) return void heard.push(event.type);
    const { kind, transaction } = event.origin;
    heard.push(`${event.type} ${transaction!.index + 1}/${transaction!.count} ${kind}`);
  });
  return heard;
}

/** What the writes of a case name in the document. */
interface Named {
  readonly page: PageRef;
  readonly square: AnnotationRef;
  readonly redact: AnnotationRef;
  readonly widget: AnnotationRef;
}

async function namedIn(doc: DocumentHandle): Promise<Named> {
  const page = (await doc.pages.list()).pages[0]!.ref;
  const listed = (await doc.page(page).annotations.list()).annotations;
  const ref = (subtype: string) => listed.find((a) => a.subtype === subtype)!.ref;
  const field = (await doc.forms.list()).fields.find(({ name }) => name === 'name')!;
  return { page, square: ref('square'), redact: ref('redact'), widget: field.widgets[0]!.ref! };
}

interface WriteCase {
  /** What the document needs first, awaited. */
  readonly first?: (doc: DocumentHandle, named: Named) => Promise<unknown>;
  readonly write: (doc: DocumentHandle, named: Named, first: never) => AbortablePromise<unknown>;
}

/** A case whose `write` gets what `first` made. */
const after = <T>(
  first: (doc: DocumentHandle, named: Named) => Promise<T>,
  write: (doc: DocumentHandle, named: Named, made: T) => AbortablePromise<unknown>,
): WriteCase => ({ first, write: write as WriteCase['write'] });

const WRITES: Record<string, WriteCase> = {
  'metadata.update': { write: (doc) => doc.metadata.update({ title: 'changed' }) },
  'metadata.custom.update': { write: (doc) => doc.metadata.custom.update({ Probe: 'changed' }) },
  'annotations.create': {
    write: (doc, { page }) =>
      doc.page(page).annotations.create({ subtype: 'circle', box: box(200) }),
  },
  'annotations.update': {
    write: (doc, { page, square }) =>
      doc.page(page).annotations.update(square, { contents: 'changed' }),
  },
  'annotations.delete': {
    write: (doc, { page, square }) => doc.page(page).annotations.delete(square),
  },
  'annotations.reorder': {
    write: (doc, { page, square }) => doc.page(page).annotations.reorder([square], 'end'),
  },
  'annotations.flatten': {
    write: (doc, { page, square }) =>
      doc.page(page).annotations.flatten([square], { usage: 'display' }),
  },
  'annotations.import': after(
    (doc, { page, square }) => doc.page(page).annotations.delete(square),
    (doc) => doc.annotations.import(annotations),
  ),
  apply: {
    write: (doc, { page }) =>
      doc.apply({ ops: [{ type: 'pages.rotate', pages: [page], rotation: 90 }] }),
  },
  'pages.rotate': { write: (doc, { page }) => doc.pages.rotate([page], 90) },
  'pages.setName': { write: (doc, { page }) => doc.pages.setName({ name: 'probe', page }) },
  'pages.removeName': after(
    (doc, { page }) => doc.pages.setName({ name: 'probe', page }),
    (doc) => doc.pages.removeName({ name: 'probe' }),
  ),
  'pages.flatten': { write: (doc, { page }) => doc.pages.flatten([page], { usage: 'display' }) },
  'redaction.apply': {
    write: (doc, { redact }) => doc.redaction.apply({ annotations: [redact] }),
  },
  'forms.setValue': { write: (doc) => doc.forms.setValue(NAME, { value: 'changed' }) },
  'forms.reset': after(
    (doc) => doc.forms.setValue(NAME, { value: 'changed' }),
    (doc) => doc.forms.reset(NAME),
  ),
  'forms.import': after(
    (doc) => doc.forms.delete(NAME),
    (doc) => doc.forms.import(fields),
  ),
  'forms.importValues': after(
    (doc) => doc.forms.setValue(NAME, { value: 'changed' }),
    (doc) => doc.forms.importValues(fields),
  ),
  'forms.repair': { write: (doc) => doc.forms.repair() },
  'forms.create': {
    write: (doc, { page }) =>
      doc.forms.create({ kind: 'text', name: 'other', widgets: [{ page, rect: box(200) }] }),
  },
  'forms.update': { write: (doc) => doc.forms.update(NAME, { required: true }) },
  'forms.setSignatureAppearance': {
    write: (doc) => doc.forms.setSignatureAppearance(SIG, { pdf: artwork }),
  },
  'forms.delete': { write: (doc) => doc.forms.delete(NAME) },
  'forms.addWidget': {
    write: (doc, { page }) => doc.forms.addWidget(NAME, { page, rect: box(200) }),
  },
  'forms.removeWidget': after(
    async (doc, { page }) => {
      const { field } = await doc.forms.addWidget(NAME, { page, rect: box(200) });
      return field.widgets.at(-1)!.ref!;
    },
    (doc, _named, widget) => doc.forms.removeWidget(NAME, widget),
  ),
  'forms.updateWidget': {
    write: (doc, { widget }) => doc.forms.updateWidget(widget, { rect: box(250) }),
  },
  'forms.deleteWidget': { write: (doc, { widget }) => doc.forms.deleteWidget(widget) },
  'forms.reorderWidgets': {
    write: (doc, { widget }) => doc.forms.reorderWidgets([widget], 'start'),
  },
  'forms.reorderCalculations': after(
    (doc) =>
      doc.forms.update(NAME, {
        actions: { calculate: { type: 'javascript', script: 'event.value = 1;' } },
      } as never),
    (doc) => doc.forms.reorderCalculations([NAME], 'start'),
  ),
  'signatures.cancel': after(
    (doc) => doc.signatures.prepare({ field: SIG }),
    (doc, _named, { signingId }) => doc.signatures.cancel(signingId),
  ),
  'signatures.complete': after(
    async (doc) => completionOf(await doc.signatures.prepare({ field: SIG })),
    (doc, _named, completion) => doc.signatures.complete(completion),
  ),
  'signatures.addValidationInfo': {
    write: (doc) => doc.signatures.addValidationInfo({ crls: [DER] }),
  },
};

describe('a write aborted after the server made it', () => {
  test.each(Object.entries(WRITES))(
    '%s is announced as it is to a caller that waits',
    async (_name, { first, write }) => {
      /** A session on a layer of its own, up to the write. */
      const upToTheWrite = async () => {
        const session = await open(newLayer());
        const named = await namedIn(session.doc);
        const made = (await first?.(session.doc, named)) as never;
        const heard = announcedBy(session.doc);
        return { session, heard, ask: () => write(session.doc, named, made) };
      };
      const waits = await upToTheWrite();
      await waits.ask();
      expect(waits.heard).not.toEqual([]);

      const aborts = await upToTheWrite();
      await abortTooLate(aborts.session, aborts.ask);
      await vi.waitFor(() => expect(aborts.heard).toEqual(waits.heard), { timeout: 5000 });
    },
  );

  test('is announced once, though its row comes back on the event stream', async () => {
    const layer = newLayer();
    const [mine, theirs] = [await open(layer), await open(layer)];
    await mine.doc.metadata.get();
    const heard = announcedBy(mine.doc);
    await abortTooLate(mine, () => mine.doc.metadata.update({ title: 'mine' }));
    // Rows arrive in order: by the time theirs is here, mine has come back.
    await theirs.doc.metadata.update({ title: 'theirs' });
    await vi.waitFor(() => expect(heard).toContain('metadata.updated 1/1 remote'), {
      timeout: 5000,
    });
    expect(heard).toEqual(['metadata.updated 1/1 local', 'metadata.updated 1/1 remote']);
  });

  test('is what the next read asks for, with nobody listening', async () => {
    const session = await open(newLayer());
    const { doc } = session;
    expect((await doc.metadata.get()).title).not.toBe('made anyway');
    await abortTooLate(session, () => doc.metadata.update({ title: 'made anyway' }));
    // Goes after it, and refused, tells the session nothing of its version.
    await expect(doc.forms.setValue(fqn('nowhere'), { value: 'x' })).rejects.toThrow();
    session.stale.length = 0;
    expect((await doc.metadata.get()).title).toBe('made anyway');
    // Asking for the old version first would be answered by a browser's cache.
    expect(session.stale).toEqual([]);
  });

  test('keeps its place: what is called after it is announced after it', async () => {
    const session = await open(newLayer());
    const { doc } = session;
    const titles: (string | null)[] = [];
    doc.events.on('metadata.updated', (event) => titles.push(event.metadata.title));
    await abortTooLate(session, () => doc.metadata.update({ title: 'first' }));
    await doc.metadata.update({ title: 'second' });
    expect(titles).toEqual(['first', 'second']);
    expect((await doc.metadata.get()).title).toBe('second');
  });

  test('asked again under its `opId`, it is announced once', async () => {
    const layer = newLayer();
    const [mine, theirs] = [await open(layer), await open(layer)];
    const [here, there] = [announcedBy(mine.doc), announcedBy(theirs.doc)];
    await theirs.doc.metadata.get();
    const ask = () => mine.doc.metadata.update({ title: 'once' }, { opId: 'asked-again' });
    await abortTooLate(mine, ask);
    // Again after the abort, and again by a caller that has its answer.
    expect((await ask()).metadata.title).toBe('once');
    expect((await ask()).metadata.title).toBe('once');
    await mine.doc.metadata.custom.update({ Then: 'another' });
    await vi.waitFor(() => expect(there).toHaveLength(2), { timeout: 5000 });
    expect(there).toEqual(['metadata.updated 1/1 remote', 'metadata.customUpdated 1/1 remote']);
    expect(here).toEqual(['metadata.updated 1/1 local', 'metadata.customUpdated 1/1 local']);
  });

  test('aborted at any moment, it is announced exactly when it was made', async () => {
    const layer = newLayer();
    const [mine, theirs] = [await open(layer), await open(layer)];
    const titlesHeardBy = ({ doc }: Session) => {
      const titles: (string | null)[] = [];
      doc.events.on('metadata.updated', (event) => titles.push(event.metadata.title));
      return titles;
    };
    const [here, there] = [titlesHeardBy(mine), titlesHeardBy(theirs)];
    await theirs.doc.metadata.get();
    for (let wait = 0; wait <= 24; wait++) {
      const call = mine.doc.metadata.update({ title: `after ${wait} ms` });
      if (wait > 0) await new Promise((done) => setTimeout(done, wait));
      call.abort('left');
      await call.catch(() => undefined);
    }
    await mine.doc.metadata.update({ title: 'last' });
    // Another session hears what the server made, and nothing else.
    await vi.waitFor(() => expect(there.at(-1)).toBe('last'), { timeout: 5000 });
    expect(there.length).toBeGreaterThan(1);
    expect(here).toEqual(there);
  });

  test('a completed signing still applies what the signature forbids', async () => {
    const session = await open(newLayer());
    const { doc } = session;
    const completion = await completionOf(
      await doc.signatures.prepare({ field: SIG, certify: { permission: 1 } }),
    );
    const heard = announcedBy(doc);
    expect(doc.security.allows('doc.pages.assemble')).toBe(true);
    await abortTooLate(session, () => doc.signatures.complete(completion));
    await vi.waitFor(() => expect(heard).toHaveLength(2), { timeout: 5000 });
    expect(doc.security.allows('doc.pages.assemble')).toBe(false);
  });
});

describe('a signing aborted after the server prepared it', () => {
  test('is cancelled, so the document takes writes again, and announces nothing', async () => {
    const layer = newLayer();
    const [mine, theirs] = [await open(layer), await open(layer)];
    const [here, there] = [announcedBy(mine.doc), announcedBy(theirs.doc)];
    await theirs.doc.pages.list();
    await abortTooLate(mine, () => mine.doc.signatures.prepare({ field: SIG }));
    // Called right after the abort: it goes out once the signing is given back.
    await mine.doc.metadata.update({ title: 'free' });
    expect(here).toEqual(['metadata.updated 1/1 local']);
    await vi.waitFor(
      () =>
        expect(there).toEqual([
          'signatures.prepared 1/1 remote',
          'signatures.cancelled 1/1 remote',
          'metadata.updated 1/1 remote',
        ]),
      { timeout: 5000 },
    );
  });

  test('is cancelled too when the abort comes while the session reads its version again', async () => {
    const session = await open(newLayer());
    const { doc } = session;
    const heard = announcedBy(doc);
    const call = doc.signatures.prepare({ field: SIG });
    session.onAnswer = () => void setTimeout(() => call.abort('left'));
    await expect(call).rejects.toSatisfy(isAbortError);
    await doc.metadata.update({ title: 'free' });
    expect(heard).toEqual(['metadata.updated 1/1 local']);
  });

  test('asked again under its `opId`, is another signing, announced as one', async () => {
    const session = await open(newLayer());
    const { doc } = session;
    const heard = announcedBy(doc);
    const options = { opId: 'one-signing' };
    const prepare = () => doc.signatures.prepare({ field: SIG }, options);
    await abortTooLate(session, prepare);
    await doc.signatures.cancel((await prepare()).signingId, options);
    // Every call of a signing may carry one `opId`: each does something of its own.
    await doc.signatures.complete(await completionOf(await prepare()), options);
    expect(heard).toEqual([
      'signatures.prepared 1/1 local',
      'signatures.cancelled 1/1 local',
      'signatures.prepared 1/1 local',
      'signatures.completed 1/2 local',
      'document.versioned 2/2 local',
    ]);
  });

  test('is the caller’s once it is announced: aborting then does nothing', async () => {
    const { doc } = await open(newLayer());
    const call = doc.signatures.prepare({ field: SIG });
    doc.events.on('signatures.prepared', () => call.abort('left'));
    const { signingId } = await call;
    expect(await doc.signatures.cancel(signingId)).toEqual({ status: 'cancelled' });
  });
});
