import type { ConformanceFixture, ConformanceTestRunner } from './runMetadataConformance';
import type { FormField } from '../forms/field';
import type { DocumentHandle } from '../engine/DocumentHandle';
import type { Engine } from '../engine/Engine';
import type { DocumentEvent } from '../events/DocumentEvent';
import { isLocalDocument, type LocalDocumentHandle } from '../engine/LocalDocumentHandle';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import { EVERY_PERMISSION } from './fixtureScope';
import type { FieldLockSpec, SignaturePrepareInput } from '../signature/types';

export interface SignatureConformanceFixtures {
  /** A form with no signature fields at all. */
  unsignedForm: ConformanceFixture;
  /**
   * Three revisions: the original, an approval signature sealing revision
   * 1, and a form fill plus a second approval signature sealing revision
   * 2. Both signatures have whole-revision coverage; `textField` is the
   * filled text field.
   */
  twoApprovals: ConformanceFixture & { fieldNames: [string, string]; textField: string };
  /** Two revisions: a certification signature with permission 2 sealing revision 1. */
  certified: ConformanceFixture & { fieldName: string };
  /** Two revisions: one approval signature whose FieldMDP includes `lockedField`. */
  fieldMdp: ConformanceFixture & { fieldName: string; lockedField: string };
  /** Three chained revisions, two signatures whose ranges are well-formed but seal no revision. */
  partialChain: ConformanceFixture;
  /** One unsigned signature field (with a widget) and one text field, nothing signed. */
  unsignedSigField: ConformanceFixture & { fieldName: string; textField: string };
  /** Any single-page PDF, used as signature artwork. */
  artwork: ConformanceFixture;
  /**
   * A certification signature with permission 1 (no changes allowed). Without
   * it, the test of what such a certification refuses is skipped.
   */
  certifiedNoChanges?: ConformanceFixture;
  /**
   * A password-protected file with a trailer `/ID`, opened with `password`.
   * Without it, the tests of what a candidate's digest tells skip the
   * encrypted file.
   */
  encrypted?: ConformanceFixture & { password: string };
}

export interface SignatureConformanceOptions {
  label: string;
  makeEngine: () => Promise<Engine> | Engine;
  /**
   * An engine constructed with `signedDocumentPolicy: 'permit'`; the
   * suite proves the protection it lifts. Omit where the engine has no
   * such option.
   */
  makePermitEngine?: () => Promise<Engine> | Engine;
  /** `layerBytes` opens each fixture as an immutable base with a fresh layer on top. */
  openKind: 'bytes' | 'layerBytes' | 'id';
  fixtures: SignatureConformanceFixtures;
}

/**
 * Digital signatures, read side. The service is optional on the contract
 * (`downloadLayer?` pattern) — the suite runs only where the engine
 * provides it.
 *
 * Invariants:
 *   1. Byte facts describe the loaded bytes: a revision is a byte prefix,
 *      a whole-revision signature seals exactly one, the digest over its
 *      `/ByteRange` is what the file's bytes hash to, and an unsaved edit
 *      changes none of it.
 *   2. Protection is derived from the signatures in the file and applied
 *      as document-derived capabilities: a certification with permission 2
 *      takes page assembly and annotation writes away, a FieldMDP freezes
 *      the fields it names, a rewrite save is refused. Under
 *      `signedDocumentPolicy: 'permit'` none of that applies and the
 *      analysis is unchanged.
 *   3. The same answers come from a plain session and from a layer
 *      session over the same bytes.
 *   4. Validation data is stored as given and read back as stored, once:
 *      an entry the document holds is not stored again, a malformed entry
 *      stores nothing, and the write is a change of the document that no
 *      undo takes back and no undo of another change removes.
 */
export function runSignatureConformance(
  runner: ConformanceTestRunner,
  options: SignatureConformanceOptions,
): void {
  const { describe, test, beforeAll, afterAll, expect } = runner;

  describe(`signatures conformance: ${options.label}`, () => {
    let engine: Engine;
    let permitEngine: Engine | null = null;
    let supported = false;

    beforeAll(async () => {
      engine = await options.makeEngine();
      const probe = await open(engine, options, options.fixtures.unsignedForm);
      supported = probe.signatures !== undefined;
      await probe.close();
      if (supported && options.makePermitEngine) permitEngine = await options.makePermitEngine();
    });

    afterAll(async () => {
      if (permitEngine) await permitEngine.destroy();
      if (engine) await engine.destroy();
    });

    test('an unsigned form has no signatures and no protection; version() hashes the loaded bytes', async () => {
      if (!supported) return;
      const bytes = await options.fixtures.unsignedForm.bytes();
      const doc = await open(engine, options, options.fixtures.unsignedForm);
      try {
        const snapshot = await doc.signatures.list();
        expect(snapshot.chainValid).toBe(true);
        expect(snapshot.signatures).toEqual([]);
        expect(snapshot.revisions.length >= 1).toBe(true);
        expect(snapshot.protection.judged).toBeNull();
        expect(snapshot.protection.enforced).toBeNull();
        expect(snapshot.protection.certification).toBeNull();
        expect(snapshot.protection.fieldLocks).toEqual([]);
        expect(doc.security.allows('doc.pages.assemble')).toBe(true);
        if (isLocalDocument(doc)) {
          const version = await doc.version();
          expect(version.sizeBytes).toBe(bytes.byteLength);
          expect(version.sha256).toBe(await sha256Hex(bytes));
        }
        let caught: unknown;
        try {
          await doc.signatures.getContents({ kind: 'fqn', name: 'no-such-field' });
        } catch (err) {
          caught = err;
        }
        expect(EngineError.is(caught, EngineErrorCode.NotFound)).toBe(true);
      } finally {
        await doc.close();
      }
    });

    test('two approval signatures: revisions, coverage, digests, contents, revision bytes', async () => {
      if (!supported) return;
      const fixture = options.fixtures.twoApprovals;
      const bytes = await fixture.bytes();
      const doc = await open(engine, options, fixture);
      try {
        const snapshot = await doc.signatures.list();
        expect(snapshot.chainValid).toBe(true);
        expect(snapshot.revisions).toHaveLength(3);
        expect(snapshot.signatures).toHaveLength(2);
        expect(snapshot.revisions[2].end).toBe(bytes.byteLength);
        for (const [i, sig] of snapshot.signatures.entries()) {
          expect(sig.index).toBe(i);
          expect(sig.signed).toBe(true);
          expect(sig.kind).toBe('signature');
          expect(sig.field.kind).toBe('objectNumber');
          expect(sig.fieldName).toBe(fixture.fieldNames[i]);
          expect(sig.coverage).toBe('whole-revision');
          expect(sig.revisionIndex).toBe(i + 1);
          expect(snapshot.revisions[i + 1].signatureIndex).toBe(i);
          expect(sig.subFilter).toBe('ETSI.CAdES.detached');
          expect(typeof sig.signer.signedAt).toBe('string');
          expect(sig.docMdp).toBeNull();
          expect(sig.catalogCertification).toBe(false);
          expect(sig.contentsSizeBytes > 0).toBe(true);
          expect(sig.byteRange![0]).toBe(0);
          expect(sig.byteRange![2] + sig.byteRange![3]).toBe(snapshot.revisions[i + 1].end);
        }
        // Approval signatures without a certification: nothing declared, judged at the baseline.
        expect(snapshot.protection.judged).toBe('annotate');
        expect(snapshot.protection.enforced).toBeNull();
        expect(snapshot.protection.certification).toBeNull();
        expect(snapshot.protection.fieldLocks).toEqual([]);

        // The DER object, exactly as long as its TLV declares.
        const first = snapshot.signatures[0];
        const contents = await doc.signatures.getContents(first.field);
        expect(contents.byteLength).toBe(first.contentsSizeBytes);
        expect(contents[0]).toBe(0x30);

        // The digest is what the file's own bytes hash to over the range.
        const [a, b, c, d] = first.byteRange!;
        const sealed = await doc.signatures.downloadRevision(1);
        expect(sealed.byteLength).toBe(snapshot.revisions[1].end);
        expect(bytesEqual(sealed, bytes.subarray(0, sealed.byteLength))).toBe(true);
        const signedBytes = concat(sealed.subarray(a, a + b), sealed.subarray(c, c + d));
        const digest = await doc.signatures.getDigest(first.field, 'sha256');
        expect(digest.byteLength).toBe(32);
        expect(toHex(digest)).toBe(await sha256Hex(signedBytes));
        // Any algorithm, same protocol.
        expect((await doc.signatures.getDigest(first.field, 'sha512')).byteLength).toBe(64);
        // fqn refs resolve too.
        const byName = await doc.signatures.getDigest(
          { kind: 'fqn', name: first.fieldName },
          'sha256',
        );
        expect(toHex(byName)).toBe(toHex(digest));

        // An unsaved edit is not a revision: the byte facts do not move.
        const fields = await doc.forms.list();
        const text = fields.fields.find((f) => f.name === fixture.textField)!;
        expect(text).toBeTruthy();
        await doc.forms.setValue(text.ref, {
          value: 'unsaved',
        });
        const again = await doc.signatures.list();
        expect(again.revisions).toEqual(snapshot.revisions);
        expect(again.signatures.map((s) => [s.coverage, s.revisionIndex, s.byteRange])).toEqual(
          snapshot.signatures.map((s) => [s.coverage, s.revisionIndex, s.byteRange]),
        );
        expect(toHex(await doc.signatures.getDigest(first.field, 'sha256'))).toBe(toHex(digest));
        if (isLocalDocument(doc)) {
          expect((await doc.version()).sha256).toBe(await sha256Hex(bytes));
        }
      } finally {
        await doc.close();
      }
    });

    test('a certification takes structural capabilities away; permit lifts it', async () => {
      if (!supported) return;
      const fixture = options.fixtures.certified;
      const doc = await open(engine, options, fixture);
      try {
        const snapshot = await doc.signatures.list();
        const signed = snapshot.signatures.filter((s) => s.signed);
        expect(signed).toHaveLength(1);
        const sig = signed[0];
        expect(sig.fieldName).toBe(fixture.fieldName);
        expect(sig.coverage).toBe('whole-revision');
        expect(sig.docMdp).toBe(2);
        expect(sig.catalogCertification).toBe(true);
        expect(snapshot.protection.judged).toBe('fill');
        expect(snapshot.protection.enforced).toBe('fill');
        expect(snapshot.protection.certification).toEqual({
          signatureIndex: sig.index,
          permission: 2,
        });

        expect(doc.security.allows('doc.forms.read')).toBe(true);
        expect(doc.security.allows('doc.forms.fill')).toBe(true);
        expect(doc.security.allows('doc.annotate.modify')).toBe(false);
        expect(doc.security.allows('doc.pages.assemble')).toBe(false);
        expect(doc.security.allows('doc.redact')).toBe(false);

        const list = await doc.pages.list();
        let caught: unknown;
        try {
          await doc.pages.delete([list.pages[0].ref]);
        } catch (err) {
          caught = err;
        }
        expect(EngineError.is(caught, EngineErrorCode.ProtectedDocument)).toBe(true);

        caught = undefined;
        try {
          await doc.download({ mode: 'rewrite' });
        } catch (err) {
          caught = err;
        }
        expect(EngineError.is(caught, EngineErrorCode.ProtectedDocument)).toBe(true);
        // An incremental save keeps the signature; the read side agrees.
        const saved = await doc.download();
        expect(saved.byteLength >= snapshot.revisions[1].end).toBe(true);
      } finally {
        await doc.close();
      }

      if (!permitEngine) return;
      const permitted = await open(permitEngine, options, fixture);
      try {
        // Analysis is policy-independent; enforcement is not.
        const snapshot = await permitted.signatures.list();
        expect(snapshot.protection.judged).toBe('fill');
        expect(snapshot.protection.enforced).toBe('fill');
        expect(permitted.security.allows('doc.pages.assemble')).toBe(true);
        const rewritten = await permitted.download({ mode: 'rewrite' });
        expect(rewritten.byteLength > 0).toBe(true);
      } finally {
        await permitted.close();
      }
    });

    test('a FieldMDP freezes the fields it names; permit lifts it', async () => {
      if (!supported) return;
      const fixture = options.fixtures.fieldMdp;
      const doc = await open(engine, options, fixture);
      const lockedRef = { kind: 'fqn', name: fixture.lockedField } as const;
      try {
        const snapshot = await doc.signatures.list();
        const sig = snapshot.signatures[0];
        expect(sig.fieldName).toBe(fixture.fieldName);
        expect(sig.fieldMdp).toEqual({ action: 'include', fields: [fixture.lockedField] });
        expect(snapshot.protection.judged).toBe('annotate');
        expect(snapshot.protection.enforced).toBeNull();
        // The FieldMDP, and the /Lock the authoring engine mirrors it with
        // when it wrote the field — both name the same fields.
        expect(snapshot.protection.fieldLocks[0]).toEqual({
          signatureIndex: 0,
          source: 'fieldmdp',
          spec: { action: 'include', fields: [fixture.lockedField] },
        });
        for (const lock of snapshot.protection.fieldLocks) {
          expect(lock.signatureIndex).toBe(0);
          expect(lock.spec).toEqual({ action: 'include', fields: [fixture.lockedField] });
        }
        // Filling in general is still allowed; this field is not.
        expect(doc.security.allows('doc.forms.fill')).toBe(true);
        let caught: unknown;
        try {
          await doc.forms.setValue(lockedRef, { value: 'changed' });
        } catch (err) {
          caught = err;
        }
        expect(EngineError.is(caught, EngineErrorCode.ProtectedDocument)).toBe(true);
        // A script's results can't reach it either: the change is refused.
        let scripted: unknown;
        try {
          await doc.apply({
            ops: [{ type: 'forms.setValue', field: lockedRef, value: { value: 'changed' } }],
          });
        } catch (err) {
          scripted = err;
        }
        expect(EngineError.is(scripted, EngineErrorCode.ProtectedDocument)).toBe(true);
        // A values import leaves it out, and says so.
        const bundle = await doc.forms.export({ fields: [lockedRef] });
        const [row] = bundle.fields;
        const changed = {
          ...bundle,
          fields: [
            {
              data: {
                ...row!.data,
                valueEntry: { kind: 'scalar', value: 'changed' },
                value: 'changed',
              } as FormField,
            },
          ],
        };
        const imported = await doc.forms.importValues(changed, { attribution: 'stamp' });
        expect(imported.dropped).toEqual([{ ref: row!.data.ref, reason: 'locked' }]);
        expect(imported.fields).toEqual([]);
        const field = await doc.forms.get(lockedRef);
        expect(field.kind).toBe('text');
        expect((field as { value?: string }).value === 'changed').toBe(false);
      } finally {
        await doc.close();
      }

      if (!permitEngine) return;
      const permitted = await open(permitEngine, options, fixture);
      try {
        const result = await permitted.forms.setValue(lockedRef, {
          value: 'changed',
        });
        expect(result.field.name).toBe(fixture.lockedField);
      } finally {
        await permitted.close();
      }
    });

    test('well-formed ranges that seal no revision are partial, with no revision index', async () => {
      if (!supported) return;
      const doc = await open(engine, options, options.fixtures.partialChain);
      try {
        const snapshot = await doc.signatures.list();
        expect(snapshot.chainValid).toBe(true);
        expect(snapshot.revisions).toHaveLength(3);
        expect(snapshot.signatures).toHaveLength(2);
        for (const sig of snapshot.signatures) {
          expect(sig.signed).toBe(true);
          expect(sig.coverage).toBe('partial');
          expect(sig.revisionIndex).toBeNull();
          expect(sig.contentsSizeBytes).toBe(13);
          expect((await doc.signatures.getContents(sig.field)).byteLength).toBe(13);
          expect((await doc.signatures.getDigest(sig.field, 'sha256')).byteLength).toBe(32);
        }
        expect(snapshot.revisions.every((r) => r.signatureIndex === null)).toBe(true);
        // Signed, so judged at the approval baseline — even a partial one is a signature.
        expect(snapshot.protection.judged).toBe('annotate');
        expect(snapshot.protection.enforced).toBeNull();
        let caught: unknown;
        try {
          await doc.signatures.downloadRevision(3);
        } catch (err) {
          caught = err;
        }
        expect(EngineError.is(caught, EngineErrorCode.NotFound)).toBe(true);
      } finally {
        await doc.close();
      }
    });

    if (options.openKind !== 'id') {
      runSigningTests(
        runner,
        options,
        () => engine,
        () => supported,
      );
      runCandidateDigestTests(
        runner,
        options,
        () => engine,
        () => supported,
      );
      runAnalysisTests(
        runner,
        options,
        () => engine,
        () => permitEngine,
        () => supported,
      );
      runValidationInfoTests(
        runner,
        options,
        () => engine,
        () => permitEngine,
        () => supported,
      );
    }
  });
}

function runAnalysisTests(
  runner: ConformanceTestRunner,
  opts: SignatureConformanceOptions,
  engineOf: () => Engine,
  permitEngineOf: () => Engine | null,
  supported: () => boolean,
): void {
  const { test, expect } = runner;

  test('analyze: a form fill and a second signature after an approval are permitted', async () => {
    if (!supported()) return;
    const doc = await open(engineOf(), opts, opts.fixtures.twoApprovals);
    try {
      const analysis = await doc.signatures.analyze({ since: { signatureIndex: 0 } });
      expect(analysis.mode).toBe('authoritative');
      expect(analysis.basis.source).toBe('persisted');
      expect(analysis.since).toEqual({ revisionIndex: 1, signatureIndex: 0 });
      expect(analysis.until.revisionIndex).toBe(2);
      expect(analysis.steps).toHaveLength(1);
      const [step] = analysis.steps;
      expect(step.levelInForce).toBe('annotate');
      expect(step.verdict).toBe('permitted');
      expect(step.changes.length > 0).toBe(true);
      const rules = new Set(
        step.findings.filter((f) => f.verdict === 'permitted').map((f) => f.rule),
      );
      expect(rules.has('form-fill')).toBe(true);
      expect(rules.has('signature-added')).toBe(true);
      expect(step.findings.filter((f) => f.verdict === 'forbidden')).toEqual([]);
      expect(analysis.verdict).toBe('permitted');
      // The last signature has nothing after it.
      const latest = await doc.signatures.analyze({ since: { signatureIndex: 1 } });
      expect(latest.steps).toHaveLength(0);
      expect(latest.verdict).toBe('unchanged');
      // History only: from the original revision up to the first signature.
      const historic = await doc.signatures.analyze({
        since: { revisionIndex: 0 },
        until: { revisionIndex: 1 },
      });
      expect(historic.steps).toHaveLength(1);
      expect(historic.verdict).toBe('permitted');
    } finally {
      await doc.close();
    }
  });

  test('analyze: the working copy is one more revision; a partial signature cannot anchor', async () => {
    if (!supported()) return;
    const fx = opts.fixtures.unsignedSigField;
    const doc = await open(engineOf(), opts, fx);
    try {
      const prepared = await doc.signatures.prepare({
        field: { kind: 'fqn', name: fx.fieldName },
        certify: { permission: 2 },
      });
      await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      const clean = await doc.signatures.analyze({
        since: { signatureIndex: 0 },
        until: 'working-copy',
      });
      expect(clean.steps).toHaveLength(0);
      expect(clean.verdict).toBe('unchanged');
      await doc.forms.setValue({ kind: 'fqn', name: fx.textField }, { value: 'draft' });
      const persisted = await doc.signatures.analyze({ since: { signatureIndex: 0 } });
      expect(persisted.steps).toHaveLength(0);
      const working = await doc.signatures.analyze({
        since: { signatureIndex: 0 },
        until: 'working-copy',
      });
      expect(working.basis.source).toBe('working-copy');
      expect(working.steps).toHaveLength(1);
      expect(working.steps[0].levelInForce).toBe('fill');
      expect(working.verdict).toBe('permitted');
      expect(
        working.steps[0].findings.some((f) => f.rule === 'form-fill' && f.verdict === 'permitted'),
      ).toBe(true);
    } finally {
      await doc.close();
    }
    const partial = await open(engineOf(), opts, opts.fixtures.partialChain);
    try {
      expect(
        await caughtCode(() => partial.signatures.analyze({ since: { signatureIndex: 0 } })),
      ).toBe(EngineErrorCode.InvalidArg);
      // A revision-anchored analysis over two later revisions: the net
      // state is judged in summary mode; `full` also carries every step.
      const byRevision = await partial.signatures.analyze({ since: { revisionIndex: 0 } });
      expect(byRevision.later.revisionCount).toBe(2);
      expect(byRevision.steps).toHaveLength(0);
      const inFull = await partial.signatures.analyze({
        since: { revisionIndex: 0 },
        detail: 'full',
      });
      expect(inFull.steps).toHaveLength(2);
      expect(inFull.current.verdict).toBe(byRevision.current.verdict);
    } finally {
      await partial.close();
    }
  });

  test('analyze: a page edit under a certification and a locked field edit are forbidden', async () => {
    if (!supported()) return;
    const permit = permitEngineOf();
    if (!permit) return;
    // Page deletion after a certification (permission 2): unexplained by every rule.
    const certified = await open(permit, opts, opts.fixtures.certified);
    let reopened: DocumentHandle | null = null;
    try {
      // A one-page fixture cannot lose its only page; a rotation is a page
      // dictionary change no signature permits either.
      const list = await certified.pages.list();
      await certified.pages.rotate([list.pages[0].ref], 90);
      const working = await certified.signatures.analyze({
        since: { signatureIndex: 0 },
        until: 'working-copy',
      });
      expect(working.verdict).toBe('forbidden');
      const bytes = await certified.download();
      reopened = await reopen(permit, opts, `${opts.fixtures.certified.id}-tampered`, bytes);
      const analysis = await reopened.signatures.analyze({ since: { signatureIndex: 0 } });
      expect(analysis.verdict).toBe('forbidden');
      expect(analysis.steps[0].findings.some((f) => f.verdict === 'forbidden')).toBe(true);
    } finally {
      if (reopened) await reopened.close();
      await certified.close();
    }
    // Editing a FieldMDP-locked field: the lock rule, whatever the level.
    const locked = await open(permit, opts, opts.fixtures.fieldMdp);
    try {
      await locked.forms.setValue(
        { kind: 'fqn', name: opts.fixtures.fieldMdp.lockedField },
        { value: 'tampered' },
      );
      const working = await locked.signatures.analyze({
        since: { signatureIndex: 0 },
        until: 'working-copy',
      });
      expect(working.verdict).toBe('forbidden');
      expect(working.steps[0].findings.some((f) => f.rule === 'field-lock')).toBe(true);
    } finally {
      await locked.close();
    }
  });
}

/** A minimal DER sequence standing in for a CMS: the engine's job ends at the bytes. */
const FAKE_CMS = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);

async function caughtCode(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    return err instanceof EngineError ? err.code : 'not-an-engine-error';
  }
}

function runSigningTests(
  runner: ConformanceTestRunner,
  opts: SignatureConformanceOptions,
  engineOf: () => Engine,
  supported: () => boolean,
): void {
  const { test, expect } = runner;
  const fx = () => opts.fixtures.unsignedSigField;
  const sigRef = () => ({ kind: 'fqn', name: fx().fieldName }) as const;
  const textRef = () => ({ kind: 'fqn', name: fx().textField }) as const;

  test('sign: prepare seals a candidate, complete installs it, download returns it verbatim', async () => {
    if (!supported()) return;
    const engine = engineOf();
    const doc = await openLocal(engine, opts, fx());
    const events: string[] = [];
    const unsubscribe = doc.events.subscribe((event) => events.push(event.type));
    let reopened: DocumentHandle | null = null;
    try {
      const v0 = await doc.version();
      const before = await doc.signatures.list();
      expect(before.revisions).toHaveLength(1);
      expect(before.signatures).toHaveLength(1);
      expect(before.signatures[0].signed).toBe(false);
      expect(before.protection.judged).toBeNull();

      const prepared = await doc.signatures.prepare({
        field: sigRef(),
        subFilter: 'ETSI.CAdES.detached',
        digest: 'sha256',
        contentsSizeBytes: 1024,
        signer: { reason: 'conformance' },
      });
      expect(prepared.digest.byteLength).toBe(32);
      expect(prepared.algorithm).toBe('sha256');
      expect(prepared.subFilter).toBe('ETSI.CAdES.detached');
      expect(prepared.contentsSizeBytes).toBe(1024);
      expect(prepared.byteRange[0]).toBe(0);
      expect(prepared.byteRange[2] > prepared.byteRange[1]).toBe(true);
      expect(prepared.expectedVersion.baseSha256).toBe(v0.sha256);

      // The fence: nothing mutates while a candidate is parked.
      expect(await caughtCode(() => doc.signatures.prepare({ field: sigRef() }))).toBe(
        EngineErrorCode.SigningPending,
      );
      expect(await caughtCode(() => doc.forms.setValue(textRef(), { value: 'x' }))).toBe(
        EngineErrorCode.SigningPending,
      );
      // The live document is untouched.
      const during = await doc.signatures.list();
      expect(during.signatures[0].signed).toBe(false);
      expect((await doc.version()).sha256).toBe(v0.sha256);

      // A stale expectedVersion cannot complete.
      expect(
        await caughtCode(() =>
          doc.signatures.complete({
            signingId: prepared.signingId,
            cms: FAKE_CMS,
            expectedVersion: {
              baseSha256: prepared.expectedVersion.baseSha256,
              editsVersion: prepared.expectedVersion.editsVersion + 1,
            },
          }),
        ),
      ).toBe(EngineErrorCode.SigningVersionMismatch);

      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.status).toBe('completed');
      expect(result.signature.signed).toBe(true);
      expect(result.signature.fieldName).toBe(fx().fieldName);
      expect(result.signature.coverage).toBe('whole-revision');
      expect(result.signature.revisionIndex).toBe(1);
      expect(result.signature.subFilter).toBe('ETSI.CAdES.detached');
      expect(result.signature.signer.reason).toBe('conformance');
      expect(result.signature.contentsSizeBytes).toBe(FAKE_CMS.byteLength);
      expect(result.previous).toEqual(prepared.expectedVersion);
      expect(result.version.sha256 === v0.sha256).toBe(false);
      expect(result.protection.judged).toBe('annotate');
      expect(result.protection.enforced).toBeNull();
      expect(result.meta.affectedPages.length >= 1).toBe(true);

      // The session is on the new version, and every byte fact follows.
      expect(await doc.version()).toEqual(result.version);
      const after = await doc.signatures.list();
      expect(after.revisions).toHaveLength(2);
      expect(after.signatures[0].signed).toBe(true);
      expect(after.signatures[0].revisionIndex).toBe(1);
      expect(after.revisions[1].signatureIndex).toBe(0);
      expect(toHex(await doc.signatures.getDigest(sigRef(), 'sha256'))).toBe(
        toHex(prepared.digest),
      );
      expect(bytesEqual(await doc.signatures.getContents(sigRef()), FAKE_CMS)).toBe(true);

      // download() is the sealed file, byte for byte: nothing is re-saved.
      const bytes = await doc.download();
      expect(bytes.byteLength).toBe(result.version.sizeBytes);
      expect(await sha256Hex(bytes)).toBe(result.version.sha256);
      reopened = await reopen(engine, opts, `${fx().id}-signed`, bytes);
      const fresh = await reopened.signatures.list();
      expect(fresh.revisions).toHaveLength(2);
      expect(fresh.signatures[0].coverage).toBe('whole-revision');
      expect(toHex(await reopened.signatures.getDigest(sigRef(), 'sha256'))).toBe(
        toHex(prepared.digest),
      );

      // Idempotent replay, then the fence is gone.
      const replay = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(replay.status).toBe('already-completed');
      expect(replay.version).toEqual(result.version);
      expect((await doc.signatures.cancel(prepared.signingId)).status).toBe('already-completed');
      expect((await doc.signatures.cancel('never-prepared')).status).toBe('unknown');
      await doc.forms.setValue(textRef(), { value: 'after' });
      // Signing the same field again is refused: it is signed.
      expect(await caughtCode(() => doc.signatures.prepare({ field: sigRef() }))).toBe(
        EngineErrorCode.SignatureRefused,
      );

      expect(events.filter((t) => t === 'signatures.prepared')).toHaveLength(1);
      expect(events.filter((t) => t === 'signatures.completed')).toHaveLength(1);
      expect(events.filter((t) => t === 'document.versioned')).toHaveLength(1);
    } finally {
      unsubscribe();
      if (reopened) await reopened.close();
      await doc.close();
    }
  });

  test('sign: a document timestamp needs no field; the engine makes one, in the same revision', async () => {
    if (!supported()) return;
    const engine = engineOf();
    const doc = await openLocal(engine, opts, fx());
    const preparedFields: unknown[] = [];
    const unsubscribe = doc.events.subscribe((event) => {
      if (event.type === 'signatures.prepared') preparedFields.push(event.field);
    });
    const names = async () => (await doc.forms.list()).fields.map((field) => field.name);
    let reopened: DocumentHandle | null = null;
    try {
      const before = await names();
      const first = await doc.signatures.prepare({ kind: 'timestamp' });
      expect(first.subFilter).toBe('ETSI.RFC3161');
      expect(first.field).toEqual({ kind: 'fqn', name: 'Timestamp1' });
      // The field is on the candidate: the live document has none until the signing completes,
      // and none at all when it is cancelled.
      expect(await names()).toEqual(before);
      expect((await doc.signatures.cancel(first.signingId)).status).toBe('cancelled');
      expect(await names()).toEqual(before);

      const prepared = await doc.signatures.prepare({ kind: 'timestamp' });
      expect(prepared.field).toEqual({ kind: 'fqn', name: 'Timestamp1' });
      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.status).toBe('completed');
      expect(result.signature.kind).toBe('timestamp');
      expect(result.signature.fieldName).toBe('Timestamp1');
      expect(result.signature.coverage).toBe('whole-revision');
      // One revision holds the field and the timestamp.
      expect(result.signature.revisionIndex).toBe(1);
      expect((await doc.signatures.list()).revisions).toHaveLength(2);

      // The field is a signature field with one widget, of no size, on the first page.
      const form = await doc.forms.list();
      expect(form.fields.map((field) => field.name)).toEqual([...before, 'Timestamp1']);
      expect(form.fields.find((field) => field.name === 'Timestamp1')!.kind).toBe('signature');
      const firstPage = (await doc.pages.list()).pages[0]!.ref;
      const widget = form.widgets.find(
        (entry) =>
          entry.ref.kind === 'objectNumber' &&
          entry.ref.objectNumber === result.signature.widget!.objectNumber,
      )!;
      expect(widget.page).toEqual(firstPage);
      expect(widget.rect.width).toBe(0);
      expect(widget.rect.height).toBe(0);
      expect(widget).toMatchObject({ print: true, locked: true, hidden: false });

      // The next one gets the next name, and the first stays as it was sealed.
      const next = await doc.signatures.prepare({ kind: 'timestamp' });
      expect(next.field).toEqual({ kind: 'fqn', name: 'Timestamp2' });
      const second = await doc.signatures.complete({
        signingId: next.signingId,
        cms: FAKE_CMS,
        expectedVersion: next.expectedVersion,
      });
      expect(second.signature.fieldName).toBe('Timestamp2');
      const analysis = await doc.signatures.analyze({
        since: { signatureIndex: result.signature.index },
        detail: 'full',
      });
      expect(analysis.verdict).toBe('permitted');
      const findings = analysis.steps.flatMap((step) => step.findings);
      expect(findings.filter((finding) => finding.verdict !== 'permitted')).toEqual([]);
      expect(findings.some((finding) => finding.rule === 'signature-field-added')).toBe(true);

      expect(preparedFields).toEqual([
        { kind: 'fqn', name: 'Timestamp1' },
        { kind: 'fqn', name: 'Timestamp1' },
        { kind: 'fqn', name: 'Timestamp2' },
      ]);

      reopened = await reopen(engine, opts, `${fx().id}-timestamps`, await doc.download());
      const fresh = await reopened.signatures.list();
      expect(fresh.revisions).toHaveLength(3);
      expect(
        fresh.signatures
          .filter((signature) => signature.signed)
          .map((signature) => `${signature.fieldName} ${signature.kind} ${signature.coverage}`),
      ).toEqual(['Timestamp1 timestamp whole-revision', 'Timestamp2 timestamp whole-revision']);
    } finally {
      unsubscribe();
      if (reopened) await reopened.close();
      await doc.close();
    }
  });

  test('sign: a timestamp field takes a name no other field has', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      await doc.forms.create({ kind: 'text', name: 'Timestamp1' });
      const prepared = await doc.signatures.prepare({ kind: 'timestamp' });
      expect(prepared.field).toEqual({ kind: 'fqn', name: 'Timestamp2' });
      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.signature.fieldName).toBe('Timestamp2');
      // The text field the name belonged to is as it was.
      const fields = (await doc.forms.list()).fields;
      expect(fields.find((field) => field.name === 'Timestamp1')!.kind).toBe('text');
    } finally {
      await doc.close();
    }
  });

  /** Prepare with `input` and complete: the signature it made. */
  async function signed(doc: DocumentHandle, input: SignaturePrepareInput) {
    const prepared = await doc.signatures.prepare(input);
    return (
      await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      })
    ).signature;
  }

  /** The judgement of everything that came after the signature at `signatureIndex`. */
  const verdictSince = async (doc: DocumentHandle, signatureIndex: number) =>
    (await doc.signatures.analyze({ since: { signatureIndex } })).verdict;

  /** The object numbers of the field named `name` and of its widgets, in the document's form. */
  async function numbersOf(doc: DocumentHandle, name: string) {
    const field = (await doc.forms.list()).fields.find((entry) => entry.name === name)!;
    const [own, ...widgets] = [field.ref, ...field.widgets.map((widget) => widget.ref)].map(
      (ref) => (ref?.kind === 'objectNumber' ? ref.objectNumber : null),
    );
    return { field: own, widgets };
  }

  test('sign: a signature needs no field either; the engine makes one that shows nowhere', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    const names = async () => (await doc.forms.list()).fields.map((field) => field.name);
    try {
      const before = await names();
      const cancelled = await doc.signatures.prepare({ signer: { name: 'Acme Ltd' } });
      expect(cancelled.subFilter).toBe('ETSI.CAdES.detached');
      expect(cancelled.field).toEqual({ kind: 'fqn', name: 'Signature1' });
      await doc.signatures.cancel(cancelled.signingId);
      expect(await names()).toEqual(before);

      const seal = await signed(doc, { signer: { name: 'Acme Ltd' } });
      expect(seal).toMatchObject({
        fieldName: 'Signature1',
        kind: 'signature',
        signed: true,
        coverage: 'whole-revision',
        // One revision holds the field and the signature.
        revisionIndex: 1,
      });
      expect(seal.signer.name).toBe('Acme Ltd');
      const form = await doc.forms.list();
      const widget = form.widgets.find(
        (entry) =>
          entry.ref.kind === 'objectNumber' && entry.ref.objectNumber === seal.widget!.objectNumber,
      )!;
      expect(widget.rect).toMatchObject({ width: 0, height: 0 });
      expect(widget).toMatchObject({ print: true, locked: true, hidden: false });

      // The next one gets the next name, and a document timestamp one of its own.
      expect((await signed(doc, {})).fieldName).toBe('Signature2');
      expect((await signed(doc, { kind: 'timestamp' })).fieldName).toBe('Timestamp1');
      expect(await names()).toEqual([...before, 'Signature1', 'Signature2', 'Timestamp1']);
      expect(await verdictSince(doc, seal.index)).toBe('permitted');
    } finally {
      await doc.close();
    }
  });

  test('sign: the field made takes a name nothing in the form has', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      // By fields of any kind, and by a group of fields that has no field of that name itself.
      for (let number = 1; number <= 20; number++) {
        await doc.forms.create(
          number % 10 === 0
            ? { kind: 'signature', name: `Signature${number}` }
            : { kind: 'text', name: `Signature${number}${number % 2 === 0 ? '.date' : ''}` },
        );
      }
      const prepared = await doc.signatures.prepare({});
      expect(prepared.field).toEqual({ kind: 'fqn', name: 'Signature21' });
      await doc.signatures.cancel(prepared.signingId);
    } finally {
      await doc.close();
    }
  });

  test('sign: a certification that allows signing refuses a new field and takes a seal', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, opts.fixtures.certified);
    try {
      expect(await caughtCode(() => doc.forms.create({ kind: 'signature', name: 'seal' }))).toBe(
        EngineErrorCode.ProtectedDocument,
      );
      const seal = await signed(doc, {});
      expect(seal.signed).toBe(true);
      expect(await verdictSince(doc, 0)).toBe('permitted');
    } finally {
      await doc.close();
    }
  });

  test('sign: a document is certified with no field, and sealed after that', async () => {
    if (!supported()) return;
    for (const permission of [2, 3] as const) {
      const doc = await openLocal(engineOf(), opts, fx());
      try {
        const certified = await signed(doc, { certify: { permission } });
        expect(certified).toMatchObject({ fieldName: 'Signature1', docMdp: permission });
        expect((await doc.signatures.list()).protection.certification).toEqual({
          signatureIndex: certified.index,
          permission,
        });
        expect((await signed(doc, {})).fieldName).toBe('Signature2');
        expect(await verdictSince(doc, certified.index)).toBe('permitted');
      } finally {
        await doc.close();
      }
    }
  });

  // A validator that judges the changes to a certified document looks for the signature on the
  // annotation in the page's /Annots. DSS warns when that is a widget apart from its field.
  test('sign: the field made is one object with its widget, also on a certified document', async () => {
    if (!supported()) return;
    const engine = engineOf();
    const doc = await openLocal(engine, opts, fx());
    let reopened: DocumentHandle | null = null;
    try {
      const made = [
        await signed(doc, { certify: { permission: 2 } }),
        await signed(doc, { signer: { name: 'Acme Ltd' } }),
        await signed(doc, { kind: 'timestamp' }),
      ];
      expect(made.map((signature) => signature.fieldName)).toEqual([
        'Signature1',
        'Signature2',
        'Timestamp1',
      ]);
      expect(await verdictSince(doc, made[0]!.index)).toBe('permitted');

      reopened = await reopen(engine, opts, `${fx().id}-one-object`, await doc.download());
      for (const signature of made) {
        const number = signature.widget!.objectNumber;
        for (const handle of [doc, reopened]) {
          expect(await numbersOf(handle, signature.fieldName)).toEqual({
            field: number,
            widgets: [number],
          });
        }
      }
      expect(await verdictSince(reopened, made[0]!.index)).toBe('permitted');
    } finally {
      if (reopened) await reopened.close();
      await doc.close();
    }
  });

  test('sign: a field an earlier signature locked is refused, and so is one made after it', async () => {
    if (!supported()) return;
    const refusal = async (doc: DocumentHandle, input: SignaturePrepareInput) => {
      try {
        const prepared = await doc.signatures.prepare(input);
        await doc.signatures.cancel(prepared.signingId);
        return null;
      } catch (error) {
        const { code, details } = error as EngineError;
        return { code, details };
      }
    };
    const locks: { lock: FieldLockSpec; everyNewField: boolean }[] = [
      { lock: { action: 'all', fields: [] }, everyNewField: true },
      { lock: { action: 'exclude', fields: [fx().fieldName] }, everyNewField: true },
      { lock: { action: 'include', fields: ['other'] }, everyNewField: false },
    ];
    for (const { lock, everyNewField } of locks) {
      const doc = await openLocal(engineOf(), opts, fx());
      try {
        await doc.forms.create({ kind: 'signature', name: 'other' });
        const first = await signed(doc, { field: sigRef(), lock });
        const locked = {
          code: EngineErrorCode.SignatureRefused,
          details: { lockedBy: { signatureIndex: first.index, source: 'fieldmdp' } },
        };
        expect(await refusal(doc, { field: { kind: 'fqn', name: 'other' } })).toEqual(locked);
        expect(await refusal(doc, {})).toEqual(everyNewField ? locked : null);
        expect(await refusal(doc, { kind: 'timestamp' })).toEqual(everyNewField ? locked : null);
      } finally {
        await doc.close();
      }
    }
  });

  test('sign: a signing with no field carries no mark, and takes doc.sign', async () => {
    if (!supported()) return;
    const engine = engineOf();
    const doc = await openLocal(engine, opts, fx());
    const kinds = ['signature', 'timestamp'] as const;
    try {
      // A field of no size shows nowhere: there is nothing to draw an appearance in.
      const pdf = await opts.fixtures.artwork.bytes();
      for (const kind of kinds) {
        const code = await caughtCode(() => doc.signatures.prepare({ kind, appearance: { pdf } }));
        expect({ kind, code }).toEqual({ kind, code: EngineErrorCode.SignatureRefused });
      }
      expect((await doc.signatures.list()).signatures).toHaveLength(1);
    } finally {
      await doc.close();
    }
    if (opts.openKind === 'id') return;
    // The right to sign a group's fields is not the right to add a field to the document.
    const signer = await engine.open(
      { kind: 'bytes', id: `${fx().id}-group-timestamp`, bytes: await fx().bytes() },
      { scope: ['doc.open', 'doc.forms.read', 'fields:sign:group=buyer'], identity: {} },
    );
    try {
      for (const kind of kinds) {
        const code = await caughtCode(() => signer.signatures.prepare({ kind }));
        expect({ kind, code }).toEqual({ kind, code: EngineErrorCode.Forbidden });
      }
    } finally {
      await signer.close();
    }
    const certified = opts.fixtures.certifiedNoChanges;
    if (!certified) return;
    const sealed = await open(engine, opts, certified);
    try {
      for (const kind of kinds) {
        const code = await caughtCode(() => sealed.signatures.prepare({ kind }));
        expect({ kind, code }).toEqual({ kind, code: EngineErrorCode.ProtectedDocument });
      }
    } finally {
      await sealed.close();
    }
  });

  test("sign: unsaved edits are sealed in the signature's own revision (layer session)", async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      await doc.forms.setValue(textRef(), { value: 'unsaved' });
      const prepared = await doc.signatures.prepare({ field: sigRef() });
      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      // The candidate is a layer over the session's own base fed the artifact a
      // save would write: edits and signature land in one revision, as Acrobat
      // saves a fill-and-sign. (A plain session freezes the edits first: two.)
      expect(result.signature.revisionIndex).toBe(1);
      const after = await doc.signatures.list();
      expect(after.revisions).toHaveLength(2);
      const text = await doc.forms.get(textRef());
      expect((text as { value?: string }).value).toBe('unsaved');
      const bytes = await doc.download();
      expect(await sha256Hex(bytes)).toBe(result.version.sha256);
    } finally {
      await doc.close();
    }
  });

  test('sign: a file that ends at "%%EOF" with no line ending is signed', async () => {
    if (!supported()) return;
    const engine = engineOf();
    // Many files end right after "%%EOF". The update a signature appends
    // starts on a line of its own, so the file keeps its revisions and the
    // signature seals the last one.
    const source = withoutLastLineEnding(await fx().bytes());
    const doc = await openLocal(engine, opts, {
      ...fx(),
      id: `${fx().id}-bare-eof`,
      bytes: () => source,
    });
    let reopened: DocumentHandle | null = null;
    try {
      const prepared = await doc.signatures.prepare({ field: sigRef() });
      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.signature.coverage).toBe('whole-revision');
      expect(result.signature.revisionIndex).toBe(1);

      const bytes = await doc.download();
      expect(bytesEqual(bytes.subarray(0, source.byteLength), source)).toBe(true);
      expect(isLineEnding(bytes[source.byteLength])).toBe(true);
      reopened = await reopen(engine, opts, `${fx().id}-bare-eof-signed`, bytes);
      const fresh = await reopened.signatures.list();
      expect(fresh.revisions).toHaveLength(2);
      expect(fresh.signatures[0].coverage).toBe('whole-revision');
    } finally {
      if (reopened) await reopened.close();
      await doc.close();
    }
  });

  test('sign: a saved edit of such a file keeps its revisions, and is signed after', async () => {
    if (!supported()) return;
    const engine = engineOf();
    const source = withoutLastLineEnding(await fx().bytes());
    const doc = await openLocal(engine, opts, {
      ...fx(),
      id: `${fx().id}-bare-eof-edit`,
      bytes: () => source,
    });
    let reopened: DocumentHandle | null = null;
    try {
      await doc.forms.setValue(textRef(), { value: 'saved' });
      const saved = await doc.download();
      expect(bytesEqual(saved.subarray(0, source.byteLength), source)).toBe(true);
      expect(isLineEnding(saved[source.byteLength])).toBe(true);

      reopened = await reopen(engine, opts, `${fx().id}-bare-eof-saved`, saved);
      expect((await reopened.signatures.list()).revisions).toHaveLength(2);
      const prepared = await reopened.signatures.prepare({ field: sigRef() });
      const result = await reopened.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.signature.coverage).toBe('whole-revision');
      expect(result.signature.revisionIndex).toBe(2);
    } finally {
      if (reopened) await reopened.close();
      await doc.close();
    }
  });

  test('sign: a certification protects the document from the moment it completes', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      expect(doc.security.allows('doc.pages.assemble')).toBe(true);
      const prepared = await doc.signatures.prepare({
        field: sigRef(),
        certify: { permission: 2 },
        subFilter: 'adbe.pkcs7.detached',
      });
      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.signature.docMdp).toBe(2);
      expect(result.signature.catalogCertification).toBe(true);
      expect(result.protection.judged).toBe('fill');
      expect(result.protection.enforced).toBe('fill');
      expect(result.protection.certification).toEqual({
        signatureIndex: result.signature.index,
        permission: 2,
      });
      expect(doc.security.allows('doc.pages.assemble')).toBe(false);
      expect(doc.security.allows('doc.forms.fill')).toBe(true);
      const list = await doc.pages.list();
      expect(await caughtCode(() => doc.pages.delete([list.pages[0].ref]))).toBe(
        EngineErrorCode.ProtectedDocument,
      );
      expect(await caughtCode(() => doc.download({ mode: 'rewrite' }))).toBe(
        EngineErrorCode.ProtectedDocument,
      );
      // Filling is still permitted (P = 2), and the certification survives it.
      await doc.forms.setValue(textRef(), { value: 'filled' });
      const after = await doc.signatures.list();
      expect(after.signatures[0].coverage).toBe('whole-revision');
    } finally {
      await doc.close();
    }
  });

  test('sign: a lock freezes the named fields and is mirrored on the field', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      const prepared = await doc.signatures.prepare({
        field: sigRef(),
        lock: { action: 'include', fields: [fx().textField] },
      });
      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.signature.fieldMdp).toEqual({ action: 'include', fields: [fx().textField] });
      expect(result.signature.lock).toEqual({ action: 'include', fields: [fx().textField] });
      expect(result.protection.fieldLocks.length >= 1).toBe(true);
      expect(await caughtCode(() => doc.forms.setValue(textRef(), { value: 'nope' }))).toBe(
        EngineErrorCode.ProtectedDocument,
      );
    } finally {
      await doc.close();
    }
  });

  test('sign: cancel discards the candidate and lifts the fence', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      const v0 = await doc.version();
      const prepared = await doc.signatures.prepare({ field: sigRef() });
      expect((await doc.signatures.cancel(prepared.signingId)).status).toBe('cancelled');
      expect((await doc.signatures.list()).signatures[0].signed).toBe(false);
      expect((await doc.version()).sha256).toBe(v0.sha256);
      await doc.forms.setValue(textRef(), { value: 'free again' });
      expect(
        await caughtCode(() =>
          doc.signatures.complete({
            signingId: prepared.signingId,
            cms: FAKE_CMS,
            expectedVersion: prepared.expectedVersion,
          }),
        ),
      ).toBe(EngineErrorCode.NotFound);
    } finally {
      await doc.close();
    }
  });

  test('sign: artwork from a PDF page lands on the widget', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      const artwork = await opts.fixtures.artwork.bytes();
      const prepared = await doc.signatures.prepare({
        field: sigRef(),
        appearance: { pdf: artwork },
      });
      const result = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(result.signature.coverage).toBe('whole-revision');
      expect(result.signature.widget).toBeTruthy();
      // Where it shows is the widget's row in the form.
      const widget = (await doc.forms.list()).widgets.find(
        (w) =>
          w.ref.kind === 'objectNumber' &&
          w.ref.objectNumber === result.signature.widget!.objectNumber,
      );
      expect(widget?.page).toEqual(result.signature.widget!.page);
    } finally {
      await doc.close();
    }
  });

  if (opts.openKind === 'layerBytes') {
    test('sign: a layer session keeps its kind, with an empty layer over the new base', async () => {
      if (!supported()) return;
      const doc = await openLocal(engineOf(), opts, fx());
      try {
        const prepared = await doc.signatures.prepare({ field: sigRef() });
        const result = await doc.signatures.complete({
          signingId: prepared.signingId,
          cms: FAKE_CMS,
          expectedVersion: prepared.expectedVersion,
        });
        const layer = await doc.downloadLayer();
        expect(layer.byteLength > 0).toBe(true);
        expect(await sha256Hex(await doc.download())).toBe(result.version.sha256);
      } finally {
        await doc.close();
      }
    });
  }
}

/**
 * What a candidate's digest tells. A key or a timestamp authority receives only
 * the digest, but for a document made from a known template a guess at its
 * values could be confirmed by hashing the guess. Every candidate's revision
 * holds 16 new secure random bytes, the second half of the trailer's `/ID`
 * (the changing identifier), so two candidates made from the same document,
 * with the same inputs and signing time, have different digests. An encrypted
 * file keeps the first half, which its file key is derived from.
 */
function runCandidateDigestTests(
  runner: ConformanceTestRunner,
  opts: SignatureConformanceOptions,
  engineOf: () => Engine,
  supported: () => boolean,
): void {
  const { test, expect } = runner;
  const fx = () => opts.fixtures.unsignedSigField;
  const signature = (): SignaturePrepareInput => ({
    field: { kind: 'fqn', name: fx().fieldName },
    subFilter: 'ETSI.CAdES.detached',
    digest: 'sha256',
    signer: { reason: 'conformance', signedAt: '2026-12-03T12:00:00Z' },
  });
  const timestamp: SignaturePrepareInput = { kind: 'timestamp', digest: 'sha256' };

  /** Prepares `input` twice in one session, cancelling each, and returns both digests. */
  async function twoDigests(doc: DocumentHandle, input: SignaturePrepareInput): Promise<string[]> {
    const digests: string[] = [];
    for (let i = 0; i < 2; i++) {
      const prepared = await doc.signatures.prepare(input);
      digests.push(toHex(prepared.digest));
      expect((await doc.signatures.cancel(prepared.signingId)).status).toBe('cancelled');
    }
    return digests;
  }

  /** Signs a fresh session of `fixture` with a placeholder CMS and returns the signed file. */
  async function signed(
    fixture: ConformanceFixture,
    input: SignaturePrepareInput,
    password?: string,
  ): Promise<Uint8Array> {
    const doc = await openLocal(engineOf(), opts, fixture, password);
    try {
      const prepared = await doc.signatures.prepare(input);
      await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      return await doc.download();
    } finally {
      await doc.close();
    }
  }

  test('digest: two candidates from the same inputs and signing time differ', async () => {
    if (!supported()) return;
    const doc = await openLocal(engineOf(), opts, fx());
    try {
      const [first, second] = await twoDigests(doc, signature());
      expect(first === second).toBe(false);
      const [firstStamp, secondStamp] = await twoDigests(doc, timestamp);
      expect(firstStamp === secondStamp).toBe(false);
    } finally {
      await doc.close();
    }
  });

  test('digest: two candidates of an encrypted file differ too', async () => {
    const encrypted = opts.fixtures.encrypted;
    if (!supported() || !encrypted) return;
    const doc = await openLocal(engineOf(), opts, encrypted, encrypted.password);
    try {
      const [first, second] = await twoDigests(doc, timestamp);
      expect(first === second).toBe(false);
    } finally {
      await doc.close();
    }
  });

  test("digest: a signed revision's /ID gets a new second half; an encrypted file keeps its first", async () => {
    if (!supported()) return;
    const [first, second] = await Promise.all([
      signed(fx(), signature()),
      signed(fx(), signature()),
    ]).then((files) => files.map(lastFileIdentifier));
    expect(first?.changing).toMatch(/^[0-9a-f]{32}$/);
    expect(second?.changing).toMatch(/^[0-9a-f]{32}$/);
    expect(first!.changing === second!.changing).toBe(false);

    const encrypted = opts.fixtures.encrypted;
    if (!encrypted) return;
    const base = lastFileIdentifier(await encrypted.bytes())!;
    const files = [
      await signed(encrypted, timestamp, encrypted.password),
      await signed(encrypted, timestamp, encrypted.password),
    ];
    const [a, b] = files.map((file) => lastFileIdentifier(file)!);
    expect(a.permanent).toBe(base.permanent);
    expect(b.permanent).toBe(base.permanent);
    expect(a.changing === base.changing).toBe(false);
    expect(a.changing === b.changing).toBe(false);
    // The file key comes from the first half: the signed file opens with its password.
    const reopened = await reopen(
      engineOf(),
      opts,
      `${encrypted.id}-stamped`,
      files[0]!,
      encrypted.password,
    );
    try {
      expect((await reopened.pages.list()).pageCount >= 1).toBe(true);
      expect((await reopened.signatures.list()).signatures).toHaveLength(1);
    } finally {
      await reopened.close();
    }
  });
}

/** The newest trailer's `/ID`, as lowercase hex: the permanent and the changing identifier. */
function lastFileIdentifier(bytes: Uint8Array): { permanent: string; changing: string } | null {
  const text = new TextDecoder('latin1').decode(bytes);
  const matches = [...text.matchAll(/\/ID\s*\[\s*<([0-9A-Fa-f\s]*)>\s*<([0-9A-Fa-f\s]*)>\s*\]/g)];
  const last = matches[matches.length - 1];
  if (!last) return null;
  const hex = (value: string) => value.replace(/\s/g, '').toLowerCase();
  return { permanent: hex(last[1]!), changing: hex(last[2]!) };
}

/** One DER object, as a store holds them: a sequence around `label` as an octet string. */
function derEntry(label: string): Uint8Array {
  const text = new TextEncoder().encode(label);
  return Uint8Array.from([0x30, text.length + 2, 0x04, text.length, ...text]);
}

function runValidationInfoTests(
  runner: ConformanceTestRunner,
  opts: SignatureConformanceOptions,
  engineOf: () => Engine,
  permitEngineOf: () => Engine | null,
  supported: () => boolean,
): void {
  const { test, expect } = runner;
  const fx = () => opts.fixtures.unsignedSigField;
  const sigRef = () => ({ kind: 'fqn', name: fx().fieldName }) as const;
  const CERT_A = derEntry('certificate a');
  const CERT_B = derEntry('certificate b');
  const ANSWER = derEntry('ocsp response');
  const LIST = derEntry('crl one');
  const LIST_2 = derEntry('crl two');
  const hexes = (entries: Uint8Array[]) => entries.map(toHex);

  test('validation data: a document without any reads three empty lists', async () => {
    if (!supported()) return;
    const doc = await open(engineOf(), opts, fx());
    try {
      expect(await doc.signatures.getValidationInfo()).toEqual({
        certificates: [],
        ocspResponses: [],
        crls: [],
      });
    } finally {
      await doc.close();
    }
  });

  test('validation data: entries read back as given, are in the saved file, and are stored once', async () => {
    if (!supported()) return;
    const engine = engineOf();
    const doc = await open(engine, opts, fx());
    const events: DocumentEvent[] = [];
    const unsubscribe = doc.events.subscribe((event) => events.push(event));
    let reopened: DocumentHandle | null = null;
    try {
      const revisions = (await doc.signatures.list()).revisions.length;
      const given = [CERT_A.slice(), CERT_B.slice()];
      const first = await doc.signatures.addValidationInfo(
        { certificates: given, ocspResponses: [ANSWER], crls: [LIST] },
        { opId: 'validation-info-first' },
      );
      expect(first.added).toEqual({ certificates: 2, ocspResponses: 1, crls: 1 });
      expect(first.meta.opId).toBe('validation-info-first');
      expect(first.meta.undoable).toBe(false);
      expect(first.meta.affectedPages).toEqual([]);
      // The caller's bytes stay the caller's.
      expect(hexes(given)).toEqual(hexes([CERT_A, CERT_B]));

      const stored = await doc.signatures.getValidationInfo();
      expect(hexes(stored.certificates)).toEqual(hexes([CERT_A, CERT_B]));
      expect(hexes(stored.ocspResponses)).toEqual(hexes([ANSWER]));
      expect(hexes(stored.crls)).toEqual(hexes([LIST]));
      // Byte facts describe the loaded bytes: an unsaved write adds no revision.
      expect((await doc.signatures.list()).revisions).toHaveLength(revisions);

      // What the document holds is left out, and an entry named twice is stored once.
      const second = await doc.signatures.addValidationInfo({
        certificates: [CERT_A],
        crls: [LIST, LIST_2, LIST_2],
      });
      expect(second.added).toEqual({ certificates: 0, ocspResponses: 0, crls: 1 });
      // Nothing new: nothing is written, and no event says otherwise.
      const third = await doc.signatures.addValidationInfo({
        certificates: [CERT_B],
        ocspResponses: [ANSWER],
      });
      expect(third.added).toEqual({ certificates: 0, ocspResponses: 0, crls: 0 });
      expect(third.meta.undoable).toBe(false);
      expect((await doc.signatures.addValidationInfo({})).added).toEqual(third.added);

      const added = events.filter((event) => event.type === 'signatures.validationInfoAdded');
      expect(added).toHaveLength(2);
      expect(added[0]).toMatchObject({
        added: first.added,
        meta: { opId: 'validation-info-first' },
        origin: { kind: 'local' },
      });
      expect(added[1]).toMatchObject({ added: second.added });

      const bytes = await doc.download();
      reopened = await reopen(engine, opts, `${fx().id}-validation-info`, bytes);
      const fresh = await reopened.signatures.getValidationInfo();
      expect(hexes(fresh.certificates)).toEqual(hexes([CERT_A, CERT_B]));
      expect(hexes(fresh.ocspResponses)).toEqual(hexes([ANSWER]));
      expect(hexes(fresh.crls)).toEqual(hexes([LIST, LIST_2]));
      // A document that already has a store gets its entries beside the ones it holds.
      expect((await reopened.signatures.addValidationInfo({ crls: [LIST, CERT_A] })).added).toEqual(
        {
          certificates: 0,
          ocspResponses: 0,
          crls: 1,
        },
      );
      expect(hexes((await reopened.signatures.getValidationInfo()).crls)).toEqual(
        hexes([LIST, LIST_2, CERT_A]),
      );
    } finally {
      unsubscribe();
      if (reopened) await reopened.close();
      await doc.close();
    }
  });

  test('validation data: a malformed entry stores nothing and says which entry it is', async () => {
    if (!supported()) return;
    const doc = await open(engineOf(), opts, fx());
    const events: string[] = [];
    const unsubscribe = doc.events.subscribe((event) => events.push(event.type));
    try {
      const pem = new TextEncoder().encode('-----BEGIN CERTIFICATE-----');
      const refusals: [Parameters<typeof doc.signatures.addValidationInfo>[0], string][] = [
        // The good entries before and after the bad one are not stored either.
        [{ certificates: [CERT_A, pem], crls: [LIST] }, 'certificates[1]'],
        [{ certificates: [CERT_A], crls: [LIST.slice(0, LIST.length - 1)] }, 'crls[0]'],
        [{ ocspResponses: [concat(ANSWER, ANSWER)] }, 'ocspResponses[0]'],
        [{ ocspResponses: [new Uint8Array()] }, 'ocspResponses[0]'],
      ];
      for (const [input, field] of refusals) {
        let caught: unknown;
        try {
          await doc.signatures.addValidationInfo(input);
        } catch (err) {
          caught = err;
        }
        expect(EngineError.is(caught, EngineErrorCode.InvalidArg)).toBe(true);
        expect((caught as EngineError).details).toMatchObject({ field });
      }
      // A list that is not a list of byte arrays.
      expect(
        await caughtCode(() =>
          doc.signatures.addValidationInfo({
            certificates: ['MIIB'] as unknown as Uint8Array[],
          }),
        ),
      ).toBe(EngineErrorCode.InvalidArg);
      expect(await doc.signatures.getValidationInfo()).toEqual({
        certificates: [],
        ocspResponses: [],
        crls: [],
      });
      expect(events).toEqual([]);
    } finally {
      unsubscribe();
      await doc.close();
    }
  });

  test('validation data: no undo takes it back, and the undo of an earlier change leaves it', async () => {
    if (!supported()) return;
    const doc = await open(engineOf(), opts, fx());
    try {
      // A change that writes the catalog, as a store does.
      const attached = await doc.attachments.create({
        data: new Uint8Array([1, 2, 3]),
        name: 'notes.bin',
      });
      const stored = await doc.signatures.addValidationInfo({ certificates: [CERT_A] });
      expect(stored.meta.undoable).toBe(false);
      expect(await caughtCode(() => doc.apply({ undoOf: stored.meta.opId }))).toBe(
        EngineErrorCode.UndoUnavailable,
      );

      await doc.apply({ undoOf: attached.meta.opId });
      expect((await doc.attachments.list()).attachments).toEqual([]);
      expect(hexes((await doc.signatures.getValidationInfo()).certificates)).toEqual(
        hexes([CERT_A]),
      );
    } finally {
      await doc.close();
    }
  });

  test('validation data: a signature made after it seals it in; added after one, it is permitted', async () => {
    if (!supported()) return;
    const engine = engineOf();
    const doc = await openLocal(engine, opts, fx());
    let reopened: DocumentHandle | null = null;
    try {
      await doc.signatures.addValidationInfo({ certificates: [CERT_A] });
      const prepared = await doc.signatures.prepare({ field: sigRef() });
      // A parked candidate refuses it like any other write.
      expect(
        await caughtCode(() => doc.signatures.addValidationInfo({ certificates: [CERT_B] })),
      ).toBe(EngineErrorCode.SigningPending);
      const signed = await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: FAKE_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      expect(signed.status).toBe('completed');
      // The signed file holds what was added before the signature.
      expect(hexes((await doc.signatures.getValidationInfo()).certificates)).toEqual(
        hexes([CERT_A]),
      );

      // After an approval signature the store may grow: the signature stays as it was.
      await doc.signatures.addValidationInfo({ ocspResponses: [ANSWER], crls: [LIST] });
      const working = await doc.signatures.analyze({
        since: { signatureIndex: 0 },
        until: 'working-copy',
        detail: 'full',
      });
      expect(working.verdict).toBe('permitted');
      const findings = working.steps.flatMap((step) => step.findings);
      expect(findings.filter((finding) => finding.verdict !== 'permitted')).toEqual([]);
      expect(findings.some((finding) => finding.rule === 'dss')).toBe(true);

      const bytes = await doc.download();
      // The signature's own bytes did not move: the store is a revision after it.
      expect(await sha256Hex(bytes.slice(0, signed.version.sizeBytes))).toBe(signed.version.sha256);
      reopened = await reopen(engine, opts, `${fx().id}-validation-info-signed`, bytes);
      const snapshot = await reopened.signatures.list();
      expect(snapshot.revisions).toHaveLength(3);
      expect(snapshot.signatures[0].coverage).toBe('whole-revision');
      expect((await reopened.signatures.analyze({ since: { signatureIndex: 0 } })).verdict).toBe(
        'permitted',
      );
      const fresh = await reopened.signatures.getValidationInfo();
      expect(hexes(fresh.certificates)).toEqual(hexes([CERT_A]));
      expect(hexes(fresh.ocspResponses)).toEqual(hexes([ANSWER]));
      expect(hexes(fresh.crls)).toEqual(hexes([LIST]));
    } finally {
      if (reopened) await reopened.close();
      await doc.close();
    }
  });

  test('validation data: reading needs doc.forms.read and storing needs doc.sign', async () => {
    if (!supported() || opts.openKind === 'id') return;
    const engine = engineOf();
    const openAs = async (id: string, scope: string[]) =>
      engine.open(
        { kind: 'bytes', id: `${fx().id}-${id}`, bytes: await fx().bytes() },
        { scope, identity: {} },
      );
    // Signing the fields of a group is not the right to add validation data.
    const signer = await openAs('group-signer', [
      'doc.open',
      'doc.forms.read',
      'fields:sign:group=buyer',
    ]);
    try {
      expect(
        await caughtCode(() => signer.signatures.addValidationInfo({ certificates: [CERT_A] })),
      ).toBe(EngineErrorCode.Forbidden);
      expect((await signer.signatures.getValidationInfo()).certificates).toEqual([]);
    } finally {
      await signer.close();
    }
    const stranger = await openAs('no-forms', ['doc.open', 'doc.sign']);
    try {
      expect(await caughtCode(() => stranger.signatures.getValidationInfo())).toBe(
        EngineErrorCode.Forbidden,
      );
      expect(
        (await stranger.signatures.addValidationInfo({ certificates: [CERT_A] })).added
          .certificates,
      ).toBe(1);
    } finally {
      await stranger.close();
    }
  });

  test('validation data: a certification that allows form filling lets it through', async () => {
    if (!supported()) return;
    const doc = await open(engineOf(), opts, opts.fixtures.certified);
    try {
      expect((await doc.signatures.list()).protection.enforced).toBe('fill');
      expect(
        (await doc.signatures.addValidationInfo({ certificates: [CERT_A] })).added.certificates,
      ).toBe(1);
      const analysis = await doc.signatures.analyze({
        since: { signatureIndex: 0 },
        until: 'working-copy',
      });
      expect(analysis.verdict).toBe('permitted');
    } finally {
      await doc.close();
    }
  });

  test('validation data: a certification that allows no changes refuses it, unless protection is off', async () => {
    const fixture = opts.fixtures.certifiedNoChanges;
    if (!supported() || !fixture) return;
    const doc = await open(engineOf(), opts, fixture);
    try {
      expect((await doc.signatures.list()).protection.enforced).toBe('lta');
      expect(doc.security.allows('doc.sign')).toBe(false);
      expect(
        await caughtCode(() => doc.signatures.addValidationInfo({ certificates: [CERT_A] })),
      ).toBe(EngineErrorCode.ProtectedDocument);
      // Reading stays possible.
      await doc.signatures.getValidationInfo();
    } finally {
      await doc.close();
    }
    const permitEngine = permitEngineOf();
    if (!permitEngine) return;
    const permitted = await open(permitEngine, opts, fixture);
    try {
      expect(
        (await permitted.signatures.addValidationInfo({ certificates: [CERT_A] })).added
          .certificates,
      ).toBe(1);
      // The engine wrote it; the judgement is what it was: Acrobat calls this certification
      // changed.
      const analysis = await permitted.signatures.analyze({
        since: { signatureIndex: 0 },
        until: 'working-copy',
      });
      expect(analysis.verdict).toBe('forbidden');
    } finally {
      await permitted.close();
    }
  });
}

async function reopen(
  engine: Engine,
  opts: SignatureConformanceOptions,
  id: string,
  bytes: Uint8Array,
  password?: string,
): Promise<DocumentHandle> {
  if (opts.openKind === 'layerBytes') {
    return engine.open(
      { kind: 'layerBytes', id, baseBytes: bytes },
      { ...EVERY_PERMISSION, password },
    );
  }
  return engine.open({ kind: 'bytes', id, bytes }, { ...EVERY_PERMISSION, password });
}

/** A document the signing tests open: they run on the local engine, which has `version()` and layers. */
async function openLocal(
  engine: Engine,
  opts: SignatureConformanceOptions,
  fixture: ConformanceFixture,
  password?: string,
): Promise<LocalDocumentHandle> {
  const doc = await open(engine, opts, fixture, password);
  if (!isLocalDocument(doc)) throw new Error('the signing tests run on the local engine');
  return doc;
}

async function open(
  engine: Engine,
  opts: SignatureConformanceOptions,
  fixture: ConformanceFixture,
  password?: string,
): Promise<DocumentHandle> {
  if (opts.openKind === 'bytes') {
    return engine.open(
      { kind: 'bytes', id: fixture.id, bytes: await fixture.bytes() },
      { ...EVERY_PERMISSION, password },
    );
  }
  if (opts.openKind === 'layerBytes') {
    return engine.open(
      { kind: 'layerBytes', id: `${fixture.id}-layer`, baseBytes: await fixture.bytes() },
      { ...EVERY_PERMISSION, password },
    );
  }
  return engine.open({ kind: 'id', id: fixture.cloudId ?? fixture.id });
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function isLineEnding(byte: number | undefined): boolean {
  return byte === 0x0a || byte === 0x0d;
}

/** `bytes` up to and including its last "%%EOF": the fixture without the line ending that closes it. */
function withoutLastLineEnding(bytes: Uint8Array): Uint8Array {
  let end = bytes.byteLength;
  while (end > 0 && isLineEnding(bytes[end - 1])) end--;
  const marker = [0x25, 0x25, 0x45, 0x4f, 0x46];
  if (end === bytes.byteLength || !marker.every((byte, i) => bytes[end - 5 + i] === byte)) {
    throw new Error('the fixture must end in "%%EOF" and a line ending');
  }
  return bytes.slice(0, end);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  return toHex(new Uint8Array(digest));
}
