/**
 * A field's placeholder over the cloud engine, on the wire: a real
 * @cloudpdf/server with the native runtime behind the `@cloudpdf/engine`
 * client. What a create, an update and a change carry; that a server older
 * than placeholders is never sent one, nor a bundle with one; and that its
 * fields still read whole.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FIELD_PLACEHOLDER_PDF } from '@embedpdf/engine-core/conformance';
import {
  EngineError,
  EngineErrorCode,
  type DocumentHandle,
  type FormFieldRef,
} from '@embedpdf/engine-core/runtime';
import { FIELD_PLACEHOLDER_SINCE } from '@embedpdf/engine-core/wire';
import { cloudEngine } from '../src/index';
import {
  bundlePlaceholderTheServerLacks,
  fieldFactsTheServerLacks,
} from '../src/document/fieldFacts';
import {
  buildDbSeededFixture,
  docScopedToken,
  seedDocument,
  teardownDbSeededFixture,
  type DbSeededFixture,
} from './_helpers/db-seeded-app';

const TENANT_ID = 'cloud-field-placeholder-wire-tenant';
const named = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const HEBREW = '\u05e9\u05dd \u05de\u05dc\u05d0';
/** Older than this build (3.4) and than `placeholder` (3.5). */
const OLDER = '3.3';

let fx: DbSeededFixture | undefined;
let docs = 0;

beforeAll(async () => {
  fx = await buildDbSeededFixture({ secret: 'cloud-field-placeholder-wire-secret' });
});

afterAll(async () => {
  await teardownDbSeededFixture(fx);
});

/** One write as it went out: its method, the end of its route, and its JSON. */
interface SentWrite {
  method: string;
  route: string;
  body: unknown;
}

/**
 * `value` with every form field in it, at any depth, as an older server
 * answers it: without `placeholder`. A field is the object with a
 * `valueEntry`.
 */
function withoutPlaceholder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutPlaceholder);
  if (typeof value !== 'object' || value === null) return value;
  const isField = 'valueEntry' in value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !isField || key !== 'placeholder')
      .map(([key, member]) => [key, withoutPlaceholder(member)]),
  );
}

/**
 * A fetch that records the writes of fields (a create, an update, an import,
 * a request of changes). With `version`, the server says it is that
 * version, and its JSON answers come without `placeholder`, as an older
 * server sends them.
 */
function recordingFetch(version?: string) {
  const sent: SentWrite[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname;
    const method = init?.method ?? 'GET';
    const route = ['/form/fields', '/form/import', '/changes'].find((part) => path.includes(part));
    if (route && (method === 'POST' || method === 'PATCH')) {
      // An import's body is multipart: only that it went out is recorded.
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      sent.push({ method, route, body });
    }
    const response = await fetch(input, init);
    if (version === undefined) return response;
    const headers = new Headers(response.headers);
    headers.set('EmbedPDF-Server-Version', version);
    const type = headers.get('content-type') ?? '';
    if (type.includes('multipart/form-data')) {
      // An exported bundle: its `body` part holds the fields.
      const older = new FormData();
      for (const [name, value] of (await response.formData()).entries()) {
        const stripped = name === 'body' && typeof value === 'string';
        older.append(
          name,
          stripped ? JSON.stringify(withoutPlaceholder(JSON.parse(value))) : value,
        );
      }
      headers.delete('content-type');
      headers.delete('content-length');
      return new Response(older, { status: response.status, headers });
    }
    if (!type.includes('application/json')) {
      return new Response(response.body, { status: response.status, headers });
    }
    headers.delete('content-length');
    const body = JSON.stringify(withoutPlaceholder(await response.json()));
    return new Response(body, { status: response.status, headers });
  };
  return { fetchFn, sent };
}

async function open(fetchFn: typeof fetch): Promise<DocumentHandle> {
  const docId = `cloud-field-placeholder-${++docs}`;
  await seedDocument(fx!, TENANT_ID, docId, FIELD_PLACEHOLDER_PDF);
  const engine = cloudEngine({ baseUrl: fx!.baseUrl, fetch: fetchFn });
  return engine.open({ kind: 'token', token: docScopedToken(fx!, TENANT_ID, docId) });
}

const refusal = (attempt: Promise<unknown>): Promise<unknown> =>
  attempt.then(
    () => null,
    (error: unknown) => error,
  );

describe("a field's placeholder on the wire", () => {
  test('a create, an update and a change carry it as it is given', async () => {
    const { fetchFn, sent } = recordingFetch();
    const doc = await open(fetchFn);
    try {
      const { field } = await doc.forms.create({ kind: 'text', name: 'made', placeholder: HEBREW });
      expect(sent.at(-1)).toMatchObject({
        method: 'POST',
        route: '/form/fields',
        body: { kind: 'text', name: 'made', placeholder: HEBREW },
      });
      expect(field.placeholder).toBe(HEBREW);

      await doc.forms.update(field.ref, { placeholder: null });
      expect(sent.at(-1)).toMatchObject({
        method: 'PATCH',
        route: '/form/fields',
        body: { placeholder: null },
      });

      await doc.apply({
        ops: [
          {
            type: 'forms.update',
            field: field.ref,
            patch: { placeholder: 'name@example.com' },
            expect: { placeholder: null },
          },
        ],
      });
      expect(sent.at(-1)).toMatchObject({
        method: 'POST',
        route: '/changes',
        body: {
          changes: [
            {
              ops: [
                {
                  type: 'forms.update',
                  patch: { placeholder: 'name@example.com' },
                  expect: { placeholder: null },
                },
              ],
            },
          ],
        },
      });
      expect((await doc.forms.get(field.ref)).placeholder).toBe('name@example.com');
    } finally {
      await doc.close();
    }
  });

  test('a server older than placeholders is never sent one, and the refusal names both versions', async () => {
    // The packages still carry the version before the one it arrives in, and
    // a side of this build's own version is never read as lacking: an older one is.
    const { fetchFn, sent } = recordingFetch(OLDER);
    const doc = await open(fetchFn);
    try {
      const field = named('plain');
      const made = { kind: 'text', name: 'made' } as const;
      const writes: (() => Promise<unknown>)[] = [
        () => doc.forms.create({ ...made, placeholder: 'hint' }),
        // `null` is a member such a server doesn't know either.
        () => doc.forms.create({ ...made, placeholder: null }),
        () => doc.forms.update(field, { placeholder: 'hint' }),
        () => doc.forms.update(field, { placeholder: null }),
        () =>
          doc.apply({ ops: [{ type: 'forms.create', draft: { ...made, placeholder: 'hint' } }] }),
        () => doc.apply({ ops: [{ type: 'forms.update', field, patch: { placeholder: 'hint' } }] }),
        () =>
          doc.apply({
            ops: [
              {
                type: 'forms.update',
                field,
                patch: { required: true },
                expect: { placeholder: null },
              },
            ],
          }),
        () => doc.apply({ ops: [{ type: 'forms.delete', field, expect: { placeholder: null } }] }),
      ];
      for (const [at, write] of writes.entries()) {
        const error = await refusal(write());
        expect(EngineError.is(error) && error.code, `write ${at}`).toBe(
          EngineErrorCode.NotImplemented,
        );
        expect((error as EngineError).details).toMatchObject({
          field: 'placeholder',
          needs: FIELD_PLACEHOLDER_SINCE,
          serverVersion: OLDER,
        });
        expect((error as EngineError).message).toBe(
          `a field's placeholder needs a server of version ${FIELD_PLACEHOLDER_SINCE}, ` +
            `and this server is ${OLDER}`,
        );
      }
      expect(sent).toEqual([]);

      // A write that names none goes out as it always did.
      const { field: plain } = await doc.forms.create(made);
      await doc.forms.update(plain.ref, { required: true });
      await doc.apply({ ops: [{ type: 'forms.update', field, patch: { required: true } }] });
      expect(sent.map((write) => [write.method, write.route])).toEqual([
        ['POST', '/form/fields'],
        ['PATCH', '/form/fields'],
        ['POST', '/changes'],
      ]);
      expect((await doc.forms.get(plain.ref)).required).toBe(true);

      // An import writes a placeholder too: such a server would make the field
      // without it and list nothing as left out, so the bundle never goes out.
      const exported = await doc.forms.export({ fields: [named('spaced')] });
      const hinted = {
        ...exported,
        fields: exported.fields.map((row) => ({
          ...row,
          data: { ...row.data, placeholder: 'hint' },
        })),
      };
      const before = sent.length;
      const refused = await refusal(doc.forms.import(hinted, { attribution: 'stamp' }));
      expect(EngineError.is(refused) && refused.code).toBe(EngineErrorCode.NotImplemented);
      expect((refused as EngineError).details).toMatchObject({
        field: 'placeholder',
        needs: FIELD_PLACEHOLDER_SINCE,
        serverVersion: OLDER,
      });
      expect(sent).toHaveLength(before);
      // A bundle with no placeholder goes out.
      await doc.forms.import(exported, { attribution: 'stamp' });
      expect(sent.at(-1)).toMatchObject({ method: 'POST', route: '/form/import' });
    } finally {
      await doc.close();
    }
  });

  test("an older server's fields read whole, with no placeholder", async () => {
    const { fetchFn } = recordingFetch(OLDER);
    const doc = await open(fetchFn);
    try {
      const { fields } = await doc.forms.list();
      // A placeholder in the file is one such a server doesn't read.
      expect(fields.map((field) => [field.name, field.placeholder])).toEqual([
        ['iban', null],
        ['email', null],
        ['plain', null],
        ['spaced', null],
        ['hebrew', null],
        ['choice', null],
        ['sign_here', null],
      ]);
      expect((await doc.forms.get(named('iban'))).placeholder).toBe(null);
      // An answer to a write reads the same way.
      const { field } = await doc.forms.update(named('iban'), { required: true });
      expect([field.placeholder, field.required]).toEqual([null, true]);
      // And so do the fields of a bundle it exports.
      const bundle = await doc.forms.export({ fields: [named('iban'), named('sign_here')] });
      expect(bundle.fields.map(({ data }) => [data.name, data.placeholder])).toEqual([
        ['iban', null],
        ['sign_here', null],
      ]);
    } finally {
      await doc.close();
    }
  });
});

describe('what a server lacks, asked before anything is sent', () => {
  const bundleOf = (...placeholders: unknown[]) => ({
    fields: placeholders.map((placeholder) => ({
      data: placeholder === undefined ? {} : { placeholder },
    })),
  });

  test('a write that names a placeholder needs a server of its version', () => {
    for (const write of [{ placeholder: 'hint' }, { placeholder: null }]) {
      // An older server lacks it; this build's own version, a newer one and one not yet known don't.
      expect(fieldFactsTheServerLacks(OLDER, write)?.details).toMatchObject({
        field: 'placeholder',
        needs: FIELD_PLACEHOLDER_SINCE,
        serverVersion: OLDER,
      });
      for (const version of ['3.4', FIELD_PLACEHOLDER_SINCE, '4.0', null]) {
        expect(fieldFactsTheServerLacks(version, write)).toBe(null);
      }
    }
    expect(fieldFactsTheServerLacks(OLDER, { required: true } as never, undefined)).toBe(null);
    // Any of the writes of a change counts, and a purpose keeps its own version.
    expect(
      fieldFactsTheServerLacks(OLDER, undefined, {}, { placeholder: 'hint' })?.details,
    ).toMatchObject({ field: 'placeholder' });
    expect(fieldFactsTheServerLacks(OLDER, { purpose: 'email' })?.details).toMatchObject({
      field: 'purpose',
      needs: '3.4',
    });
  });

  test('a bundle with a field that holds one needs it too; one with none goes out', () => {
    expect(bundlePlaceholderTheServerLacks(OLDER, bundleOf(null, 'hint'))?.details).toMatchObject({
      field: 'placeholder',
      needs: FIELD_PLACEHOLDER_SINCE,
      serverVersion: OLDER,
    });
    expect(bundlePlaceholderTheServerLacks(OLDER, bundleOf(null, undefined))).toBe(null);
    expect(bundlePlaceholderTheServerLacks(OLDER, bundleOf())).toBe(null);
    for (const version of ['3.4', FIELD_PLACEHOLDER_SINCE, null]) {
      expect(bundlePlaceholderTheServerLacks(version, bundleOf('hint'))).toBe(null);
    }
  });
});
