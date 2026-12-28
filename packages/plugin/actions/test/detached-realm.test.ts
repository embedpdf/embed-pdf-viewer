import { describe, expect, it, vi } from 'vitest';

import type { ScriptDiagnostic } from '@embedpdf/core-acrojs';
import type { DocumentHandle } from '@embedpdf/engine-core/runtime';

import { createActionsController } from '../src/controller';
import { createActionsTestContext } from './helpers/context';

function harness() {
  const ctx = createActionsTestContext({
    id: 'actions',
    doc: {
      forms: { list: async () => ({ fields: [], widgets: [] }) },
    } as unknown as Partial<DocumentHandle>,
  });
  return ctx.connect(createActionsController(ctx));
}

describe('detached-realm script surfaces', () => {
  it('forwards only alerts from a detached realm; document-targeting effects are suppressed observably', () => {
    const capability = harness();
    const alert = vi.fn();
    const goToPage = vi.fn();
    const print = vi.fn();
    capability.setUiAdapter({ openUri: vi.fn(), print, alert, goToPage });
    const diagnostics: ScriptDiagnostic[] = [];
    capability.onScriptDiagnosticReported((diagnostic) => diagnostics.push(diagnostic));

    capability.surfaceScriptResult({
      uiEffects: [
        { type: 'alert', message: 'Approved', icon: 3 },
        { type: 'goToPage', pageIndex: 4 },
        { type: 'print' },
        { type: 'submitForm', url: 'https://example.test', fieldNames: null, includeEmpty: false },
      ],
      diagnostics: [],
      origin: 'user',
      phase: 'user',
      realm: 'detached',
    });

    expect(alert).toHaveBeenCalledWith('Approved', { origin: 'user', phase: 'user', icon: 3 });
    expect(goToPage).not.toHaveBeenCalled();
    expect(print).not.toHaveBeenCalled();
    expect(diagnostics.map(({ code }) => code)).toEqual([
      'ui-effect-suppressed',
      'ui-effect-suppressed',
      'ui-effect-suppressed',
    ]);
    expect(diagnostics.map(({ message }) => message)).toEqual([
      expect.stringContaining('goToPage'),
      expect.stringContaining('print'),
      expect.stringContaining('submitForm'),
    ]);
  });

  it("a document realm's goToPage still reaches the adapter (the suppression is realm-keyed)", () => {
    const capability = harness();
    const goToPage = vi.fn();
    capability.setUiAdapter({ openUri: vi.fn(), print: vi.fn(), goToPage });
    capability.surfaceScriptResult({
      uiEffects: [{ type: 'goToPage', pageIndex: 4 }],
      diagnostics: [],
      origin: 'user',
      phase: 'user',
      realm: 'document',
    });
    expect(goToPage).toHaveBeenCalledWith(4, { origin: 'user', phase: 'user' });
  });

  it("sends a script's setFocus to the form plugin's cursor, and says when it can't", () => {
    const capability = harness();
    const focus = vi.fn((field: string) => field === 'email');
    capability.registerFormFocus(focus);
    const diagnostics: ScriptDiagnostic[] = [];
    capability.onScriptDiagnosticReported((diagnostic) => diagnostics.push(diagnostic));
    capability.surfaceScriptResult({
      uiEffects: [
        { type: 'focusField', field: 'email' },
        { type: 'focusField', field: 'missing' },
      ],
      diagnostics: [],
      origin: 'user',
      phase: 'user',
      realm: 'document',
    });
    // With what started the script: the focus it causes counts for that.
    expect(focus.mock.calls).toEqual([
      ['email', { origin: 'user' }, { mayMoveView: expect.any(Function) }],
      ['missing', { origin: 'user' }, { mayMoveView: expect.any(Function) }],
    ]);
    expect(diagnostics).toEqual([expect.objectContaining({ code: 'ui-effect-suppressed' })]);
  });

  it('surfaceScriptCommit splits boot and user phases; diagnostics and the error ride the user phase', () => {
    const capability = harness();
    const alert = vi.fn();
    capability.setUiAdapter({ openUri: vi.fn(), print: vi.fn(), alert });
    const diagnostics: ScriptDiagnostic[] = [];
    capability.onScriptDiagnosticReported((diagnostic) => diagnostics.push(diagnostic));
    const errors: unknown[] = [];
    capability.onScriptFailed((error) => errors.push(error));

    capability.surfaceScriptCommit(
      {
        uiEffects: [
          { type: 'alert', message: 'boot nag', icon: 0, phase: 'boot' },
          { type: 'alert', message: 'user alert', icon: 1, phase: 'user' },
        ],
        diagnostics: [{ code: 'script-error', message: 'one' }],
        error: { kind: 'exception', message: 'boom' },
      },
      { origin: 'user', realm: 'detached' },
    );

    expect(alert.mock.calls).toEqual([
      ['boot nag', { origin: 'user', phase: 'boot', icon: 0 }],
      ['user alert', { origin: 'user', phase: 'user', icon: 1 }],
    ]);
    expect(diagnostics).toEqual([{ code: 'script-error', message: 'one' }]);
    // No action started this script, so the failure has no source.
    expect(errors).toEqual([{ error: { kind: 'exception', message: 'boom' }, source: null }]);
  });

  it('onScriptFailed carries the source of the action that ran the script', () => {
    const capability = harness();
    const failures: unknown[] = [];
    capability.onScriptFailed((event) => failures.push(event));
    capability.surfaceScriptResult({
      uiEffects: [],
      diagnostics: [],
      error: { kind: 'exception', message: 'boom' },
      origin: 'user',
      phase: 'user',
      realm: 'document',
      source: { kind: 'document' },
    });
    expect(failures).toEqual([
      { error: { kind: 'exception', message: 'boom' }, source: { kind: 'document' } },
    ]);
  });

  it('a boot phase with no effects is not surfaced at all', () => {
    const capability = harness();
    const seen: Array<'boot' | 'user'> = [];
    capability.setUiAdapter({
      openUri: vi.fn(),
      print: vi.fn(),
      alert: (_message, options) => seen.push(options.phase),
    });
    capability.surfaceScriptCommit(
      {
        uiEffects: [{ type: 'alert', message: 'only user', icon: 0, phase: 'user' }],
        diagnostics: [],
      },
      { origin: 'user', realm: 'document' },
    );
    expect(seen).toEqual(['user']);
  });
});
