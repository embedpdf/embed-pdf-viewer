import {
  AbortablePromise,
  type AnnotationOwner,
  checkCapability,
  checkCollab,
  checkPluginPermission,
  checkFieldAction,
  checkSetGroup,
  fieldLockRefusing,
  collabTargetOf,
  permissionFlagsOf,
  type DocCapability,
  type DocumentAccessInfo,
  type DocumentProtection,
  type DocumentSecurityService,
  type DocumentSecurityState,
  type DocumentUnlockInput,
  type DocumentUnlockResult,
  type EditSessionAccess,
  EngineError,
  EngineErrorCode,
  expandRawScope,
  type FieldAssignment,
  type FieldRights,
  fieldRightsOf,
  type Identity,
  type PageLayerRights,
  type PagePictureRights,
  type PasswordPrompt,
  passwordPromptFromState,
  pluginOfPermission,
  type PluginPermission,
  protectedCapabilities,
  securityStateFromHead,
} from '@embedpdf/engine-core/runtime';
import { AccessResponseSchema, wirePaths, type DocumentHead } from '@embedpdf/engine-core/wire';

import { decodeUnverifiedClaims } from '../transport/decodeUnverifiedClaims';
import type { HttpClient } from '../transport/HttpClient';

/** The editing session's side of `/access`: how many numbers to ask for, and what came. */
export interface AccessEditing {
  wanted(): number;
  opened(edit: EditSessionAccess): void;
}

export class CloudDocumentSecurityService implements DocumentSecurityService {
  private securityState: DocumentSecurityState;
  private access: DocumentAccessInfo | null = null;

  /**
   * Parsed JWT identity + scope, decoded once at construction. Used by
   * the local-fallback path for `scope` and `identity` when
   * /access hasn't run yet (a grant with no CDN, password not
   * yet supplied, etc.).
   */
  private readonly tokenScope: ReadonlyArray<string>;
  private readonly tokenIdentity: Identity | null;
  /** Whether the token is a document token with a scope: rights the client can know. */
  private readonly tokenHasDocScope: boolean;

  /**
   * What the document's signatures forbid, as the server reports it with
   * each manifest and each `/access`: taken away from every capability
   * check, exactly as the server's route guards take it away.
   */
  private protection: DocumentProtection | null = null;

  constructor(
    private readonly http: HttpClient,
    private readonly docId: string,
    private readonly layerName: string,
    initialHead: DocumentHead,
    private readonly view: { isClosed(): boolean },
    initialToken: string | null = null,
    private readonly editing: AccessEditing | null = null,
  ) {
    this.securityState = securityStateFromHead(initialHead);
    const claims = initialToken ? safeDecodeClaims(initialToken) : null;
    this.tokenScope = Array.isArray(claims?.scope) ? (claims!.scope as ReadonlyArray<string>) : [];
    this.tokenIdentity = claims ? identityFromClaims(claims) : null;
    this.tokenHasDocScope = typeof claims?.doc_id === 'string' && Array.isArray(claims?.scope);
  }

  /**
   * What the caller may read of a page picture, when the client can know it:
   * once `/access` answered, or from a document token's scope. Null without
   * either (no token, a tenant or API token): the server decides.
   */
  pageLayerRights(): PageLayerRights | null {
    if (!this.access && !this.tokenHasDocScope) return null;
    return {
      annotations: this.allows('doc.annotate.read'),
      formFields: this.allows('doc.forms.read'),
    };
  }

  /**
   * Which kinds of page picture the caller may make, when the client can know
   * it (as for {@link pageLayerRights}). Null leaves it to the server.
   */
  pagePictureRights(): PagePictureRights | null {
    if (!this.access && !this.tokenHasDocScope) return null;
    return {
      render: this.allows('doc.render'),
      thumbnail: this.allows('doc.render.thumbnail'),
      print: this.allows('doc.print'),
      printHigh: this.allows('doc.print.high'),
    };
  }

  get state(): DocumentSecurityState {
    return this.securityState;
  }

  get currentAccess(): DocumentAccessInfo | null {
    return this.access;
  }

  /**
   * Expanded capability set. Cloud-canonical post-/access; otherwise
   * computed locally from the JWT scope + /head's pdf bits using the
   * same `expandRawScope` helper engine-local calls — so the value
   * matches across engines bit-for-bit on the same inputs.
   */
  get scope(): ReadonlyArray<string> {
    if (this.access) return this.access.effectiveScope;
    return Array.from(
      expandRawScope(this.tokenScope, this.permissionFlags(), this.protection),
    ).sort();
  }

  /**
   * The server route guards' own predicate over the same inputs: what the
   * document's signatures forbid first, then the scope (the server's copy
   * once `/access` answered, else the JWT's), wildcard included, against the
   * PDF bits. `scope` alone can't gate UI: it enumerates concrete grants and
   * drops the `*` admin wildcard. A plugin's permission is the server's
   * answer once `/access` gave it (`effectiveScope` lists the installed
   * plugins' permissions the session holds, `*` expanded); before, the token's
   * scope names it, or `*`.
   */
  allows(permission: DocCapability | PluginPermission): boolean {
    if (pluginOfPermission(permission) !== null) {
      return this.access
        ? this.access.effectiveScope.includes(permission)
        : checkPluginPermission(permission, this.tokenScope, new Set([permission]));
    }
    return checkCapability(
      permission as DocCapability,
      this.rawScope(),
      this.permissionFlags(),
      this.protection,
    );
  }

  /**
   * Cloud-internal: what the document's signatures forbid, from the latest
   * manifest or the completion that came after it (it changes only when a
   * signature publishes a new version).
   */
  setProtection(protection: DocumentProtection | null): void {
    this.protection = protection;
  }

  /**
   * Per-record annotation authorization mirrors — the same
   * `checkCollab`/`checkSetGroup` resolvers the server's route layer
   * enforces with, over the same inputs: the raw scope
   * (server-canonical post-/access, else the JWT's own claim), the
   * caller's identity, and /head's PDF bits. A control gated on these
   * matches the server's allow/deny for the same mutation. False
   * before any token/access context exists — fail closed, same rule
   * as `allows`.
   */
  allowsAnnotation(action: 'create'): boolean;
  allowsAnnotation(action: 'update' | 'delete', annotation: AnnotationOwner): boolean;
  allowsAnnotation(action: 'set-group', target: { groupId: string }): boolean;
  allowsAnnotation(
    action: 'create' | 'update' | 'delete' | 'set-group',
    target?: AnnotationOwner | { groupId: string },
  ): boolean {
    const id = this.identity ?? {};
    // A signature that forbids annotation writes outranks the caller's collab
    // authority, as on the server and in the local engine.
    const annotationsProtected = protectedCapabilities(this.protection).has('doc.annotate.modify');
    switch (action) {
      case 'create':
        if (annotationsProtected) return false;
        return checkCollab('create', selfTarget(id), this.rawScope(), id, this.permissionFlags());
      case 'set-group':
        return checkSetGroup(
          'annotations',
          (target as { groupId: string }).groupId,
          id.groupId,
          this.rawScope(),
        );
      default: {
        const annotation = (target ?? {}) as AnnotationOwner;
        if (annotation.subtype === 'widget') return this.allows('doc.forms.modify');
        if (annotationsProtected) return false;
        const owner = collabTargetOf(annotation);
        return checkCollab(action, owner, this.rawScope(), id, this.permissionFlags());
      }
    }
  }

  /** Per-field form authorization mirrors: the checks the server's writes run, over the same inputs. */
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
    if (action === 'set-group') {
      const groupId = target.groupId ?? '';
      return checkSetGroup('fields', groupId, this.identity?.groupId, this.rawScope());
    }
    // The server enforces the document's signatures: a lock refuses a fill as a signing.
    if (
      target.name !== undefined &&
      fieldLockRefusing(action, target.name, this.protection, true)
    ) {
      return false;
    }
    return checkFieldAction(
      action,
      target.assignment ?? target.groupId,
      this.rawScope(),
      this.permissionFlags(),
      this.protection,
    );
  }

  /** The same inputs as `allowsField`, as lists. */
  fieldRights(): FieldRights {
    return fieldRightsOf(
      this.rawScope(),
      this.permissionFlags(),
      this.protection,
      this.identity?.groupId,
    );
  }

  /** Raw scope for the collab resolver: server-canonical post-/access, else the JWT claim. */
  private rawScope(): ReadonlyArray<string> {
    return this.access?.scope ?? this.tokenScope;
  }

  private permissionFlags() {
    return this.securityState.permissions.flags ?? permissionFlagsOf(null);
  }

  /**
   * Identity of the current caller, or null when anonymous.
   *
   * Cloud-canonical post-/access; otherwise the identity claims from
   * the JWT itself. Both are the same shape — the post-/access
   * version is just refreshed to reflect any server-side identity
   * augmentation (rare; reserved for future tenant hooks).
   */
  get identity(): Identity | null {
    return this.access?.identity ?? this.tokenIdentity;
  }

  /**
   * High-level "should I prompt for a password?" — single source of
   * truth, computed via `passwordPromptFromState` so the answer is
   * identical to what the local engine would say for the same
   * security state. See `passwordPromptFromState` for the rules.
   */
  get passwordPrompt(): PasswordPrompt {
    return passwordPromptFromState(this.securityState, this.passwordRejected);
  }

  /** Whether the last password tried was wrong (the prompt's `incorrect`). */
  private passwordRejected = false;

  unlock(input: DocumentUnlockInput): AbortablePromise<DocumentUnlockResult> {
    if (this.view.isClosed()) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document ${this.docId} is closed`),
      );
    }
    return AbortablePromise.run<DocumentUnlockResult>(async (signal) => {
      try {
        const result = await this.postAccess(signal, {
          password: input.password,
          mode: input.mode ?? 'any',
        });
        this.passwordRejected = false;
        return result;
      } catch (error) {
        if (EngineError.is(error, EngineErrorCode.DocPasswordIncorrect)) {
          this.passwordRejected = true;
        }
        throw error;
      }
    });
  }

  /**
   * Cloud-internal: call /v1/access with no password to establish
   * a CDN-credentialed session. Used by `CloudEngine.open` when
   * /head's `access.reasons` includes 'cdn' but not 'password' —
   * the server accepts an authenticated /access POST without a
   * password and returns the signed-URL block.
   *
   * Not on the public `DocumentSecurityService` interface — the
   * "unlock" verb implies user action, and this path is automatic.
   * Local engine has no equivalent (there's no CDN concept).
   */
  establishAccess(): AbortablePromise<DocumentUnlockResult> {
    if (this.view.isClosed()) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document ${this.docId} is closed`),
      );
    }
    return AbortablePromise.run<DocumentUnlockResult>(async (signal) => {
      return await this.postAccess(signal, { mode: 'any' });
    });
  }

  /**
   * Single POST /v1/access implementation shared by `unlock()` (with
   * password) and `establishAccess()` (no password). Updates cached
   * security state, caches the access block, and pushes the CDN
   * binding into the HttpClient so subsequent fetches apply CDN
   * tokens via `applyCdnAccess`. It goes as the editing session, and a
   * caller that may create gets the session's object numbers with it
   * (`edit`).
   *
   * `none` CDN adapter → the access block has null overrides/policies
   * and `applyCdnAccess` short-circuits to origin; safe to call always.
   */
  private async postAccess(
    signal: AbortSignal,
    body: { password?: string; mode: 'any' | 'owner' },
  ): Promise<DocumentUnlockResult> {
    const response = await this.http.postJson(
      // Identity rides the path — doc and layer, like every layer route;
      // the affinity tier pins the session bootstrap to the document's
      // pod from the very first request.
      wirePaths.access(this.docId, this.layerName),
      {
        ...(body.password ? { password: body.password } : {}),
        mode: body.mode,
        ...(this.editing ? { objectNumbers: this.editing.wanted() } : {}),
      },
      (raw) => AccessResponseSchema.parse(raw),
      signal,
      { session: true },
    );
    this.securityState = response.security;
    this.protection = response.protection;
    this.access = {
      cdn: response.cdn,
      passwordGrant: response.passwordGrant,
      pdfPermissions: response.pdfPermissions,
      scope: response.scope,
      effectiveScope: response.effectiveScope,
      protection: response.protection,
      identity: response.identity,
      originPasswordPolicy: response.originPasswordPolicy,
      expiresAt: response.expiresAt,
      // Deployment render lattice. Absent on older servers without render policy support.
      ...(response.renderPolicy ? { renderPolicy: response.renderPolicy } : {}),
      bundleLimits: response.bundleLimits,
      ...(response.edit ? { edit: response.edit } : {}),
    };
    if (response.edit) this.editing?.opened(response.edit);
    this.http.setCdnAccess({
      cdn: response.cdn,
      docId: this.docId,
      layerName: this.layerName,
    });
    // DocumentUnlockResult.access is `DocumentAccessInfo | undefined`,
    // not `| null`. We carry the local cache as `| null` (clearer
    // "not yet unlocked" semantic); coerce at the boundary.
    return { security: this.securityState, access: this.access ?? undefined };
  }
}

/**
 * Decode the JWT's payload without verifying. The SDK never verifies
 * tokens client-side — the server is the verifier of record — but it
 * needs the `scope` and identity claims for the local-fallback path
 * of `effectiveScope` / `identity`. Returns null if the token is
 * malformed; the security service treats that as "no claims known".
 */
function safeDecodeClaims(token: string): Record<string, unknown> | null {
  try {
    return decodeUnverifiedClaims(token);
  } catch {
    return null;
  }
}

/**
 * Create's CollabTarget is the caller's own identity — the same
 * derivation as engine-local's `ScopeGuard.targetForSelfCreate`, so
 * `:self` trivially passes and `:group=X` matches the caller's
 * default group.
 */
function selfTarget(id: Identity): { userId?: string; groupId?: string } {
  return {
    ...(id.userId !== undefined ? { userId: id.userId } : {}),
    ...(id.groupId !== undefined ? { groupId: id.groupId } : {}),
  };
}

const IDENTITY_STRING_FIELDS = [
  'userId',
  'displayName',
  'email',
  'title',
  'organization',
  'organizationalUnit',
  'groupId',
] as const;

/**
 * The token's `identity` claim, read the way the server reads it: string
 * fields, empty values absent. The server rejects a
 * malformed claim; unverified here, anything else is skipped.
 */
function identityFromClaims(claims: Record<string, unknown>): Identity | null {
  const claim = claims['identity'];
  if (!claim || typeof claim !== 'object' || Array.isArray(claim)) return null;
  const record = claim as Record<string, unknown>;
  const out: { -readonly [K in keyof Identity]: Identity[K] } = {};
  for (const key of IDENTITY_STRING_FIELDS) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}
