/**
 * @embedpdf/plugin-actions/contract/host: the host lens, what sibling
 * plugins (stage, annotation, link, form) need to register commit sinks,
 * the submit resolver and announcer, the page navigator, script realms and
 * the page-state report. Same runtime token as the public one, typed wider.
 */
import {
  createHostToken,
  type DocumentMeta,
  type OperationOptions,
  type Unsubscribe,
} from '@embedpdf/core';
import type {
  ScriptAnnotEffect,
  ScriptBudget,
  ScriptDiagnostic,
  ScriptExecutionError,
  ScriptTransaction,
  ScriptUiEffect,
} from '@embedpdf/core-acrojs';
import type {
  Annotation,
  DocumentHandle,
  FormEffect,
  FormSnapshot,
  PageRef,
  PdfActionNode,
  PdfActionType,
} from '@embedpdf/engine-core/runtime';

import type {
  ActionContext,
  ActionDiagnostic,
  ActionExecutorResult,
  ActionOrigin,
  ActionsCapability,
  ActionSubmitRequest,
  ActionTrigger,
  ActionTriggerResult,
  SubmitIntent,
} from './contract';
import { ActionsToken as PublicActionsToken } from './token';

export * from './contract';

/**
 * The stage's page-truth report, the one door into the lifecycle
 * coordinator. The stage stays authoritative for what page the viewer is on;
 * the coordinator owns when page-lifecycle triggers fire: reports are
 * buffered until the document-open sequence has run and diffed against the
 * last-emitted state, so pre-open motion (a restored view, the open
 * destination's reveal) never emits close and open churn. `cause` feeds the
 * cascade budget: consecutive programmatic rounds are capped, and a
 * user-caused report resets the count.
 */
export interface PageStateReport {
  currentPage: PageRef | null;
  visiblePages: readonly PageRef[];
  /** False until layout exists; pre-placement reports are ignored. */
  placed: boolean;
  cause: 'user' | 'programmatic';
}

// ── who asked ──

/**
 * What set a script going. What the script asks for (a message, a submit, a print, another page)
 * counts for it, and so does what the script causes: the calculations after a field it changes,
 * the focus script of a box it puts the cursor in, the blur script of the box the cursor leaves.
 */
export interface StartedBy extends Partial<ActionContext> {
  readonly origin: ActionOrigin;
  /**
   * What it may do with the view and the cursor; left out: move them, as a click does.
   * `'opening'`: the document opens and says where its view starts, until the app or the user
   * chose a place. `'stays'`: neither moves, for something that runs by itself while someone may
   * be reading: the document's own scripts when they start long after it opened, and
   * calculations that run again.
   */
  readonly view?: 'opening' | 'stays';
}

/** An action's context, with what the action may do with the view. */
export type HostActionContext = ActionContext & Pick<StartedBy, 'view'>;

/** An executor of a sibling plugin: the Stage's asks what an action may do with the view. */
export type HostActionExecutor = (
  node: PdfActionNode,
  actionContext: HostActionContext,
) => Promise<ActionExecutorResult> | ActionExecutorResult;

/** Options for `dispatch` from a sibling plugin. */
export interface DispatchOptions extends OperationOptions {
  /**
   * What caused the trigger, when a script did: a focus event the user has no part in. Its
   * actions then count for that instead of the user, and may do with the view what it may. It
   * never makes a trigger the user's.
   */
  readonly startedBy?: StartedBy;
}

// ── owner commit sinks ──
// Every script and Hide effect is a document mutation committed by the plugin
// that owns the model, so the engine write and the visible model never
// diverge. Sinks are invoked from inside the actions and form serialized
// operations (the script executor calls them while holding the host
// transaction), so a sink must never enqueue and never acquire the host:
// either would deadlock.

/** One annotation-effect commit entry. `page` may be absent for bare Hide
 *  object-number targets: the sink resolves it from its model (`obj:N` is a
 *  cross-page key there), and entries it cannot resolve fail. */
export interface AnnotationCommitEntry {
  annotObjectNumber: number;
  page?: PageRef;
  patch: ScriptAnnotEffect['patch'];
}
export interface AnnotationCommitResult {
  results: Array<{
    annotObjectNumber: number;
    status: 'applied' | 'failed' | 'skipped';
    error?: string;
  }>;
}
export type AnnotationCommitSink = (
  entries: AnnotationCommitEntry[],
) => Promise<AnnotationCommitResult>;

/**
 * What the form plugin's commit did: `applied`, the effects are one change on its way (shown at
 * once; the engine's refusal comes through the change queue); `failed`, none of them is.
 */
export interface FormCommitSinkResult {
  status: 'applied' | 'failed';
  /** Why the change couldn't be made, when it couldn't. */
  error?: string;
}
/**
 * The form plugin's document commit: a script run's form effects, written as one change.
 * What the calculations of the change ask for counts for what started the script, so a script a
 * page started never submits the form as the user.
 */
export type FormCommitSink = (
  effects: FormEffect[],
  startedBy: StartedBy,
) => Promise<FormCommitSinkResult>;

/** How a script puts the cursor in a field. */
export interface FormFocusRules {
  /**
   * Whether a field that isn't in view may be brought into it: the `goto` rule. Asked only for
   * such a field, since a `'report'` rule then says that it stopped the script.
   */
  mayMoveView(): boolean;
}

/**
 * The form plugin's cursor: put it in the field with this full name, as a script's
 * `field.setFocus()` asks. `false` when the cursor stays where it is: no such field, one the user
 * can't fill in, one out of view that may not be brought into it, or a document that opens while
 * the app or the user already chose a page. The focus and blur scripts that follow count for what
 * started the script.
 */
export type FormFocus = (field: string, startedBy: StartedBy, rules: FormFocusRules) => boolean;

/**
 * The form as the user sees it: the form plugin's fields and widgets with this session's pending
 * fills, or `null` before it has read the form. What scripts and dispatch read instead of the
 * engine, so they see a fill before the engine answers it.
 */
export type FormReader = () => FormSnapshot | null;

/**
 * The document's annotations as the user sees them: the annotation plugin's, with this session's
 * changes that are still on their way. It waits for a read that is running, and answers what lists
 * them, or `null` when they can't be read. The list is only made for a script that asks for
 * annotations. What scripts read instead of the engine, so they find every page's.
 */
export type AnnotationReader = () => Promise<(() => readonly Annotation[]) | null>;

/**
 * Which realm produced a script result. `'document'` = this document's own
 * realm: every effect targets the viewer document. `'detached'` = a realm
 * minted for a document that is not displayed (a stamp asset): it has no
 * document surface, so only its alerts reach the user — print, page
 * navigation, and submit are suppressed with a diagnostic rather than
 * acting on the wrong document.
 */
export type ScriptRealmKind = 'document' | 'detached';

/** What a script transaction surfaced besides document effects, and what set the script going. */
export interface ScriptSurfaceResult extends StartedBy {
  uiEffects: ScriptUiEffect[];
  diagnostics: ScriptDiagnostic[];
  error?: ScriptExecutionError;
  /** `boot`: the document's own scripts, which started with this one. */
  phase: 'boot' | 'user';
  realm: ScriptRealmKind;
}

/** A K/V/C/F transaction's result as the form controller reports it: effects
 *  carry their own phase (boot effects belong to the first transaction that
 *  lazily booted the realm). Structurally the surface half of the form
 *  plugin's commit result, typed here so the actions plane never imports the
 *  form package. */
export interface ScriptCommitSurface {
  uiEffects: Array<ScriptUiEffect & { phase: 'boot' | 'user' }>;
  diagnostics: ScriptDiagnostic[];
  error?: ScriptExecutionError;
}

// ── script realms ──

/** What a realm is minted for. `doc` is the document the scripts operate on
 *  (the viewer document, or a detached asset); `document()` is the metadata
 *  scripts observe (`this.documentFileName` …): for a detached stamp that is
 *  the target document's, matching Acrobat's dynamic stamps. */
/** What a script realm reads of the document it runs for. */
export type ScriptDocument = Pick<DocumentMeta, 'name' | 'pageCount' | 'pages'>;

export interface ScriptRealmTarget {
  doc: DocumentHandle;
  document(): ScriptDocument | null;
  /** Name-tree programs, fetched lazily once per realm build. */
  bootSources(): Promise<string[]>;
}

/** The realm transaction port plus the budget consumers apply as their
 *  transaction aggregate: the same shape whether the realm is this document's
 *  own (owned by actions) or a detached one (owned by the caller). */
export interface ScriptRealmPort {
  /** The body must perform prefetch, runs, sink commits and reconciliation
   *  before returning: commits happen inside the transaction. */
  transaction<T>(body: (transaction: ScriptTransaction) => Promise<T>): Promise<T>;
  budget: ScriptBudget;
}

/** A detached realm: the caller owns its lifetime. */
export interface DetachedScriptRealm extends ScriptRealmPort {
  destroy(): void;
}

/** A realm of this document's with a sandbox of its own: the caller owns its lifetime. */
export interface ScratchScriptRealm extends ScriptRealmPort {
  destroy(): void;
}

/** The form plugin's dataset resolver, registered on the host lens.
 *  `diagnose` is the per-entry observability channel: an explicitly listed
 *  push-button, signature or unsupported value is diagnosed as
 *  `submit-entry-unsupported`, never silently dropped. */
export type SubmitResolver = (
  intent: SubmitIntent,
  actionContext: ActionContext,
  diagnose: (diagnostic: ActionDiagnostic) => void,
) => Promise<ActionSubmitRequest>;

/** Tells the form's listeners about a submit. Answers false when nobody listens. */
export type SubmitAnnouncer = (request: ActionSubmitRequest) => boolean;

/**
 * Goes to the page a script asks for. Answers false, and stays, when what started the script may
 * not move the view (its `view`).
 */
export type PageNavigator = (pageIndex: number, startedBy: StartedBy) => boolean;

/** The host lens, plugin-to-plugin only: import the token from
 *  `@embedpdf/plugin-actions/contract/host`, never from application code. */
export interface ActionsHostCapability extends ActionsCapability {
  /** `dispatch()` for a sibling plugin, which can say that a script caused the trigger. */
  dispatch(trigger: ActionTrigger, options?: DispatchOptions): Promise<ActionTriggerResult>;
  /** `registerExecutor()` for a sibling plugin, which also learns what the action may do with the view. */
  registerExecutor(type: PdfActionType, executor: HostActionExecutor): Unsubscribe;
  /** The annotation plugin's commit sink for script and Hide annotation effects. Identity-safe. */
  registerAnnotCommitSink(sink: AnnotationCommitSink): Unsubscribe;
  /**
   * The annotation plugin's annotations, which scripts read. Without one they read the engine, and
   * find the annotations of their own page and of the page that shows. Identity-safe.
   */
  registerAnnotReader(reader: AnnotationReader): Unsubscribe;
  /** The form plugin's commit sink for script and Hide form effects. Identity-safe. */
  registerFormCommitSink(sink: FormCommitSink): Unsubscribe;
  /** The form plugin's form, which scripts and dispatch read; without one they read the engine. Identity-safe. */
  registerFormReader(reader: FormReader): Unsubscribe;
  /** The form plugin's cursor, for a script's `field.setFocus()`. Identity-safe. */
  registerFormFocus(focus: FormFocus): Unsubscribe;
  /**
   * This document's realm, present only when `javascript.enabled` (its
   * presence is the form plugin's "scripting on" signal).
   */
  scriptRealm?: ScriptRealmPort;
  /**
   * Mint a realm for a detached document under this document's policy and
   * environment (the same sandbox factory, identity, clock and budget; a
   * fresh sandbox, so isolated globals). Present only when
   * `javascript.enabled`, like `scriptRealm`. The caller owns the returned
   * realm's lifetime and surfaces its results with `realm: 'detached'`.
   */
  createDetachedScriptRealm?(target: ScriptRealmTarget): DetachedScriptRealm;
  /**
   * Mint a realm for this document with a sandbox of its own: the policy,
   * environment and name-tree scripts of `scriptRealm`, and isolated globals.
   * For a question asked of the document's scripts that must leave
   * `scriptRealm` as it is (the form plugin's check of the values a form
   * holds). The name-tree scripts are all that runs when it starts: the
   * open action and the page actions run in `scriptRealm`, when dispatch
   * fires them. Present only when `javascript.enabled`. The caller owns the
   * returned realm's lifetime.
   */
  createScratchScriptRealm?(): ScratchScriptRealm;
  /** Surface a script transaction's UI effects, diagnostics and error through
   *  the one port (the adapter matrix, the authority print gate, the script
   *  events). */
  surfaceScriptResult(result: ScriptSurfaceResult): void;
  /** Surface a K/V/C/F commit result: splits boot-phase and user-phase
   *  effects into their own surfaces (diagnostics and the error ride the
   *  user phase); the one place that split lives. */
  surfaceScriptCommit(
    commit: ScriptCommitSurface,
    startedBy: StartedBy & { readonly realm: ScriptRealmKind },
  ): void;
  /** The Stage, for a script's `this.pageNum = n`. Identity-safe. */
  registerPageNavigator(navigator: PageNavigator): Unsubscribe;
  /**
   * The Stage's page-truth report (see {@link PageStateReport}). The first one starts the
   * document's opening actions: someone is looking at a page.
   */
  reportPageState(report: PageStateReport): void;
  /**
   * The form plugin's dataset resolver: both submit sources (action nodes
   * and script `doc.submitForm()` effects) normalize to a
   * {@link SubmitIntent} and resolve through this one door. Identity-safe;
   * without it every submit blocks with `no-submit-resolver`.
   */
  registerSubmitResolver(resolver: SubmitResolver): Unsubscribe;
  /** The form plugin's `onSubmitted`, for every submit that has its values. Identity-safe. */
  registerSubmitAnnouncer(announcer: SubmitAnnouncer): Unsubscribe;
}

export const ActionsToken = createHostToken<ActionsHostCapability>(PublicActionsToken);
