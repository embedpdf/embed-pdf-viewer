import {
  AbortablePromise,
  type AnnotationOwner,
  checkPluginPermission,
  collabTargetOf,
  type DocCapability,
  type DocumentSecurityProbeInfo,
  type DocumentSecurityService,
  type DocumentSecurityState,
  type DocumentUnlockInput,
  type DocumentUnlockResult,
  EngineError,
  EngineErrorCode,
  type FieldAssignment,
  type FieldRights,
  type Identity,
  type PasswordPrompt,
  passwordPromptFromState,
  pluginOfPermission,
  type PluginPermission,
  securityStateFromProbe,
  wirePack,
} from '@embedpdf/engine-core/runtime';

import type { ScopeGuard } from '../scope';
import type { JobId, WorkerResultPayload } from '../worker/protocol';
import type { JobQueue } from '../worker/WorkerQueue';

/** What a handle without a scope context may do with form fields: nothing. */
const NO_FIELD_RIGHTS: FieldRights = {
  fill: { all: false, groups: [] },
  sign: { all: false, groups: [] },
  setGroup: { all: false, groups: [] },
};

export class LocalDocumentSecurityService implements DocumentSecurityService {
  private securityState: DocumentSecurityState;

  constructor(
    initial: DocumentSecurityProbeInfo,
    private readonly docId: string,
    private readonly queue: JobQueue,
    private readonly view: { isClosed(): boolean },
    /**
     * Optional ScopeGuard so the service can expose the same
     * `scope` / `identity` shape the cloud SDK does. Without
     * it (legacy LocalEngine callers), `scope` is empty
     * and `identity` is null — the security state itself still
     * works.
     */
    private readonly guard: ScopeGuard | null = null,
    /** Called once an unlock loaded the document for real. */
    private readonly onUnlocked: (hasPending: boolean) => void = () => {},
  ) {
    this.securityState = securityStateFromProbe(initial);
  }

  get state(): DocumentSecurityState {
    return this.securityState;
  }

  /**
   * Expanded capability set from the scope + pdf bits supplied at
   * `engine.open()`. Identical algorithm to the cloud SDK's local-
   * fallback path — both call `expandRawScope` from engine-core.
   * Returns an empty array when no ScopeGuard was wired (legacy
   * open path with no scope).
   */
  get scope(): ReadonlyArray<string> {
    return this.guard ? this.guard.effectiveScope() : [];
  }

  /**
   * Wildcard-aware authorization check — the same predicate the page/
   * annotation services enforce with (`ScopeGuard.can`/`assertCapability`).
   * Returns `false` on the legacy no-ScopeGuard open path (no scope was
   * supplied, so we can't affirm a grant — UI should hide edit affordances).
   * A plugin's permission holds when the scope names it, or `*`: nothing
   * here knows which plugins are installed, and the plugin checks its own.
   */
  allows(permission: DocCapability | PluginPermission): boolean {
    if (!this.guard) return false;
    return pluginOfPermission(permission) === null
      ? this.guard.can(permission as DocCapability)
      : checkPluginPermission(permission, this.guard.rawScope(), new Set([permission]));
  }

  /**
   * Per-record annotation authorization mirrors — delegate to the same
   * ScopeGuard predicates the annotation service enforces with
   * (`assertCollab`/`assertSetGroup`), so a control gated on these can
   * never disagree with the engine's own deny. False on the legacy
   * no-scope open path, same rule as `allows`.
   */
  allowsAnnotation(action: 'create'): boolean;
  allowsAnnotation(action: 'update' | 'delete', annotation: AnnotationOwner): boolean;
  allowsAnnotation(action: 'set-group', target: { groupId: string }): boolean;
  allowsAnnotation(
    action: 'create' | 'update' | 'delete' | 'set-group',
    target?: AnnotationOwner | { groupId: string },
  ): boolean {
    const guard = this.guard;
    if (!guard) return false;
    switch (action) {
      case 'create':
        return guard.canCollab('create', guard.targetForSelfCreate());
      case 'set-group':
        return guard.canSetGroup((target as { groupId: string }).groupId);
      default: {
        const annotation = (target ?? {}) as AnnotationOwner;
        if (annotation.subtype === 'widget') return this.allows('doc.forms.modify');
        return guard.canCollab(action, collabTargetOf(annotation));
      }
    }
  }

  /** Per-field form authorization mirrors: the guard's own field checks. */
  allowsField(
    action: 'fill' | 'sign',
    field: {
      readonly groupId: string | null;
      readonly assignment?: FieldAssignment;
      readonly name?: string;
    },
  ): boolean;
  allowsField(action: 'set-group', target: { groupId: string }): boolean;
  allowsField(
    action: 'fill' | 'sign' | 'set-group',
    target: {
      readonly groupId: string | null;
      readonly assignment?: FieldAssignment;
      readonly name?: string;
    },
  ): boolean {
    const guard = this.guard;
    if (!guard) return false;
    if (action === 'set-group') return guard.canSetFieldGroup(target.groupId ?? '');
    if (target.name !== undefined && guard.fieldLockRefusing(action, target.name)) return false;
    return guard.canFieldWrite(target.assignment ?? target.groupId, action);
  }

  /** The guard's field rights; none without a scope context. */
  fieldRights(): FieldRights {
    return this.guard?.fieldRights() ?? NO_FIELD_RIGHTS;
  }

  /** Identity claims supplied at `engine.open()`, or null when none. */
  get identity(): Identity | null {
    if (!this.guard) return null;
    const id = this.guard.identity();
    return id && Object.keys(id).length > 0 ? id : null;
  }

  /**
   * "Should I prompt for a password?" — single source of truth,
   * computed via the same `passwordPromptFromState` helper the cloud
   * SDK calls. Identical contract across engines.
   */
  get passwordPrompt(): PasswordPrompt {
    return passwordPromptFromState(this.state, this.passwordRejected);
  }

  /** Whether the last password tried was wrong (the prompt's `incorrect`). */
  private passwordRejected = false;

  /** A locked open whose password was given and wrong: the prompt says so. */
  markPasswordRejected(): void {
    this.passwordRejected = true;
  }

  unlock(input: DocumentUnlockInput): AbortablePromise<DocumentUnlockResult> {
    if (this.view.isClosed()) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document not open: ${this.docId}`),
      );
    }
    const submission = this.queue.enqueue<WorkerResultPayload>({
      buildPack: (jobId: JobId) =>
        wirePack({
          kind: 'document.checkPasswordPermissions',
          effect: 'open',
          jobId,
          docId: this.docId,
          password: input.password,
          mode: input.mode ?? 'any',
        }),
    });
    return AbortablePromise.run<DocumentUnlockResult>(async (signal) => {
      const onAbort = () => submission.abort(signal.reason);
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });

      let payload: WorkerResultPayload;
      try {
        payload = await submission;
      } catch (error) {
        if (EngineError.is(error, EngineErrorCode.DocPasswordIncorrect)) {
          this.passwordRejected = true;
        }
        throw error;
      }
      this.passwordRejected = false;
      if (payload.tag !== 'document.checkPasswordPermissions') {
        throw new EngineError(EngineErrorCode.WireFormat, `unexpected payload tag: ${payload.tag}`);
      }
      this.securityState = securityStateFromProbe(payload.security);
      // The unlock loaded the document for real: the file's permission bits
      // are the ones this password opens it with (all of them for the owner
      // password), its signatures are known, and both apply from the next
      // call on.
      this.guard?.setPdfPermissions(payload.security.pdfPermissionsBits);
      this.guard?.setProtection(payload.protection ?? null);
      this.onUnlocked(!!payload.hasPending);
      return { security: this.state };
    });
  }
}
