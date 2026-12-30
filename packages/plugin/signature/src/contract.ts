/**
 * @embedpdf/plugin-signature/contract: the public signature vocabulary: the
 * act of signing (one-shot and two-phase), visual fills, validation, the
 * sign-here flow, and the facts about a document's signatures.
 */
import type {
  EventHook,
  EventOrigin,
  OperationOptions,
  PluginError,
  ResourceStatus,
  SettingsApi,
} from '@embedpdf/core';
import type {
  CmsSigner,
  DocumentVerdict,
  RevocationSource,
  SignatureVerdict,
  SignerPort,
  TrustPort,
  ValidationTime,
} from '@embedpdf/core-signature';
import type {
  AnalyzeInput,
  AnnotationRef,
  BinarySource,
  ChangeAnalysis,
  DigestAlgorithm,
  DocMdpPermission,
  DocumentProtection,
  FieldLockSpec,
  FormFieldRef,
  FormWidget,
  SignatureCompleteResult,
  Signature,
  SignaturePrepared,
  SignatureSignerInput,
  SignatureSnapshot,
  SignatureSubFilter,
  ValidationInfoCounts,
} from '@embedpdf/engine-core/runtime';
import type { StampPlacement } from '@embedpdf/plugin-annotation/contract';
import type { FormField, FormInvalidValue } from '@embedpdf/plugin-form/contract';
import type { StampAsset, StampLibrary } from '@embedpdf/plugin-stamp/contract';

export { SignatureToken } from './token';
export type { FormField, FormInvalidValue } from '@embedpdf/plugin-form/contract';
export type {
  AnalyzeInput,
  ChangeAnalysis,
  DocMdpPermission,
  DocumentProtection,
  FieldLockSpec,
  FormFieldRef,
  SignatureCompleteResult,
  Signature,
  SignaturePrepared,
  SignatureSnapshot,
  ValidationInfoCounts,
} from '@embedpdf/engine-core/runtime';
export type {
  AppliedValidationTime,
  CmsSigner,
  DocumentCoverage,
  DocumentVerdict,
  HttpRevocationSourceOptions,
  HttpTimestampAuthorityOptions,
  LongTermGap,
  LongTermGapReason,
  LongTermVerdict,
  RevocationSource,
  RevocationVerdict,
  SignatureVerdict,
  SignerPort,
  TimestampVerdict,
  TrustAnchor,
  TrustAnchors,
  TrustedCertificate,
  TrustPort,
  TrustProblem,
  TrustRequest,
  TrustSource,
  TrustSourceGap,
  TrustUse,
  ValidationTime,
} from '@embedpdf/core-signature';

/**
 * What placing a mark on a signature field does:
 *   - `sign`    seal the field with the configured key (the mark is the appearance);
 *   - `visual`  draw the mark into the field without sealing (Preview's "signature");
 *   - `finish`  draw the mark into the field without sealing, as `visual` does, in a flow that
 *               seals as its last step: the person replaces the mark or takes it out, fills in
 *               the rest in any order, and `finish()` signs once, keeping the mark;
 *   - `ask`     neither: `onSignRequested` fires so the chrome can open its dialog and decide.
 */
export type SignatureMode = 'sign' | 'visual' | 'finish' | 'ask';

/** The key that signs: a signer port, or a function that returns one when someone signs. */
export type SigningKey = SignerPort | (() => SignerPort | Promise<SignerPort>);

/**
 * The signature plugin's settings. `signaturePlugin(config)` registers them
 * over {@link SIGNATURE_DEFAULTS}, and `updateSettings()` changes them for
 * every document while the app runs. Each is one value: a change replaces a
 * key, a timestamp authority, a revocation source or a trust port whole.
 */
export interface SignatureSettings {
  /** The key: a raw signer (the CMS is built here) or a CMS signer (a service builds it); `null` for none. */
  readonly signingKey: SigningKey | null;
  /** What a mark does in a field; `null` is `'sign'` with a key, else `'visual'`. */
  readonly mode: SignatureMode | null;
  /**
   * The timestamp authority: every signature this plugin seals then carries a timestamp from
   * it, and a timestamp that can't be had fails the signing. `null` for none.
   */
  readonly timestampAuthority: CmsSigner | null;
  /**
   * Where revocation answers come from. With one, every signature this plugin seals gets its
   * validation data right after: the answers that say its certificates were good at its
   * timestamp, stored in the file, so a reader can check it with no network. Needs `trust`.
   * `null` for none.
   */
  readonly revocation: RevocationSource | null;
  /**
   * Ask for missing issuer certificates and revocation answers when checking signatures,
   * including on open. Requires `trust`. Answers are used for that check only. Off by default.
   */
  readonly validationRevocation?: RevocationSource | null;
  /**
   * Add a document timestamp after the validation data, from `timestampAuthority`: proof that
   * the data was in the file by then.
   */
  readonly documentTimestamp: boolean;
  /**
   * The certificates you trust: for checking signatures, where a verdict without them is at best
   * `valid-untrusted`, and for sealing when there is no `timestampTrust`. A change checks the
   * signatures again, and `hasPendingVerdicts()` is `true` until that check is in.
   */
  readonly trust: TrustPort | null;
  /**
   * Which timestamp authorities may timestamp what this plugin seals: a timestamp from one it
   * doesn't vouch for is refused, and so is the signing. `null` uses `trust`. Set it when `trust`
   * holds more than your own certificates: every authority a wide source vouches for could
   * otherwise timestamp your signatures, and a source that can't answer would refuse a signing.
   */
  readonly timestampTrust?: TrustPort | null;
  /** Let a first signature be a certification (still needs `doc.sign.certify`). */
  readonly allowCertify: boolean;
}

/** What the signature settings are when the app registers none. */
export const SIGNATURE_DEFAULTS: SignatureSettings = {
  signingKey: null,
  mode: null,
  timestampAuthority: null,
  revocation: null,
  validationRevocation: null,
  documentTimestamp: false,
  trust: null,
  timestampTrust: null,
  allowCertify: false,
};

/** What `signaturePlugin(config)` takes: any of the settings. */
export type SignatureConfig = Partial<SignatureSettings>;

/** The mark: a stamp-plugin asset, or bytes the embedder brings (PNG, JPEG, or a one-page PDF). */
export type Mark = { assetId: string } | { source: BinarySource };

/**
 * How a signature field is addressed: its field ref, or its widget, by
 * annotation ref or as a signature names it (`Signature.widget`).
 */
export type SignatureFieldAddress = FormFieldRef | AnnotationRef | FormWidget;

export interface SignFieldInput {
  field: FormFieldRef;
  /**
   * What the field shows once it is signed. Left out, with no `appearance` either, the field
   * keeps what it shows: a mark drawn into it earlier (`fillField()`, or `placeMark()` in
   * `'visual'` or `'finish'` mode), or nothing, which is a signature that shows nowhere on the
   * page.
   */
  mark?: Mark;
  /** A per-call key; the `key` setting otherwise. */
  signingKey?: SigningKey;
  /** A per-call timestamp authority; `null` signs this one without a timestamp. The setting otherwise. */
  timestampAuthority?: CmsSigner | null;
  /** What the signature dictionary says about the signer; the name defaults to the certificate's subject. */
  signer?: SignatureSignerInput;
  /** Instead of the mark: a ready appearance the embedder composed itself, as a PNG, a JPEG or a one-page PDF. */
  appearance?: BinarySource;
  certify?: { permission: DocMdpPermission };
  lock?: FieldLockSpec;
  /**
   * The room the file reserves for the signature, in bytes, from 256 to 4 MiB. Left out, it is
   * worked out from the key and the timestamp authority as `sign()` of `@embedpdf/core-signature`
   * works it out: 8192, or 16384 with a timestamp authority, and more when a raw key's
   * signature needs it or a CMS key's `maxCmsBytes` says so. A signature larger than the room is
   * refused after the key signed, and the key has to sign again: a signature made for one room
   * fits no other. A room a raw key's signature can't fit is refused before the key signs. The
   * file grows by twice the room, filled or not.
   */
  contentsSizeBytes?: number;
}

/**
 * What `finish()` takes: which field to sign, and what `sign()` takes about the signature.
 * Everything can be left out.
 */
export interface SignatureFinishOptions extends OperationOptions {
  /**
   * The signature field to sign. Left out, it is the first one in document order that you may
   * sign and haven't signed.
   */
  readonly field?: FormFieldRef;
  /** A per-call key; the `key` setting otherwise. */
  readonly signingKey?: SigningKey;
  /** A per-call timestamp authority; `null` signs this one without a timestamp. The setting otherwise. */
  readonly timestampAuthority?: CmsSigner | null;
  /** What the signature dictionary says about the signer; the name defaults to the certificate's subject. */
  readonly signer?: SignatureSignerInput;
  readonly certify?: { readonly permission: DocMdpPermission };
  /**
   * What the signature locks. Left out, it is the signer's part:
   *   - a field in a group locks its group, as `sign()` does;
   *   - a field in no group locks every field in no group that holds a value in the form that
   *     is signed, the ones anyone fills in and the day of signing among them. The empty ones
   *     and the signature fields stay open for whoever comes next;
   *   - a signature field that carries a lock of its own keeps that one.
   * `null`: `finish()` adds no lock of its own, and the signing locks what `sign()` locks by
   * itself.
   */
  readonly lock?: FieldLockSpec | null;
  /** The room reserved for the signature, as for {@link SignFieldInput.contentsSizeBytes}. */
  readonly contentsSizeBytes?: number;
}

/**
 * What `finish()` resolves. `'signed'`: the field it signed and, in `result`, everything
 * `sign()` resolves. `'incomplete'`: nothing was signed; `missing` and `invalid` are what the
 * form plugin's `validateValues()` lists, and `missing` also holds the signature field while no
 * mark is drawn in it, required or not.
 */
export type SignatureFinishResult =
  | {
      readonly status: 'signed';
      readonly field: FormFieldRef;
      readonly result: SignFieldResult;
    }
  | {
      readonly status: 'incomplete';
      readonly missing: readonly FormField[];
      readonly invalid: readonly FormInvalidValue[];
    };

/** Two-phase signing, step one: everything but the key. The digest comes back; a CMS goes in. */
export interface PrepareSignatureInput {
  field: FormFieldRef;
  mark?: Mark;
  /** Instead of the mark: a ready appearance the embedder composed itself, as a PNG, a JPEG or a one-page PDF. */
  appearance?: BinarySource;
  signer?: SignatureSignerInput;
  certify?: { permission: DocMdpPermission };
  lock?: FieldLockSpec;
  subFilter?: SignatureSubFilter;
  digest?: Exclude<DigestAlgorithm, 'sha1'>;
  /** A per-call timestamp authority; `null` seals this one without a timestamp. The setting otherwise. */
  timestampAuthority?: CmsSigner | null;
  /**
   * The room reserved for the signature, as for {@link SignFieldInput.contentsSizeBytes}. Left
   * out, it is 8192, or 16384 with a timestamp authority: the key signs outside the plugin, so
   * nothing here says how large its signature is.
   */
  contentsSizeBytes?: number;
}

/** The stamp-library kind that holds people's marks: one library per person. */
export const SIGNATURES_LIBRARY_KIND = 'signatures';
/** The asset identifiers inside a signatures library: the full signature and the initials. */
export const SIGNATURE_MARK_NAME = 'signature';
export const INITIALS_MARK_NAME = 'initials';
export type MarkRole = 'signature' | 'initials';
/** Which mark an asset of a signatures library is (anything not named `initials` is a signature). */
export const markRoleOf = (asset: Pick<StampAsset, 'name'>): MarkRole =>
  asset.name === INITIALS_MARK_NAME ? 'initials' : 'signature';

/** One person in a signatures picker: a library of kind `signatures`, with its marks split by role. */
export interface SignerRow {
  readonly libraryId: string;
  readonly name: string;
  readonly library: StampLibrary;
  /** Every full signature of the person, in the library's order. */
  readonly signatures: StampAsset[];
  /** The person's initials, or `null` when the library has none. */
  readonly initials: StampAsset | null;
}

/**
 * The people whose marks the stamp plugin holds, one row per library of kind
 * `signatures`, in the order of `libraries`: give it the stamp plugin's
 * `listLibraries({ kind: SIGNATURES_LIBRARY_KIND })` and `listAssets()`. A
 * pure derivation: rename, delete and export are the stamp plugin's library
 * verbs, and nothing is stored beyond the library's file.
 */
export function signerRowsOf(
  libraries: readonly StampLibrary[],
  assets: readonly StampAsset[],
): SignerRow[] {
  return libraries
    .filter((library) => library.kind === SIGNATURES_LIBRARY_KIND)
    .map((library) => {
      const own = assets.filter((asset) => asset.libraryId === library.id);
      return {
        libraryId: library.id,
        name: library.name,
        library,
        signatures: own.filter((asset) => markRoleOf(asset) === 'signature'),
        initials: own.find((asset) => markRoleOf(asset) === 'initials') ?? null,
      };
    });
}

/** A signature prepared in two steps and not completed yet. */
export interface SignaturePending {
  readonly signingId: string;
  readonly field: FormFieldRef;
}

/** A signature field's facts, with its verdict from the last check (`null` until one ran, or for an unsigned field). */
export interface SignatureInfo extends Signature {
  readonly verdict: SignatureVerdict | null;
}

/** What `addValidationInfo()` put into the file. */
export interface ValidationInfoAdded {
  /** How many entries of each kind were stored: all zero when the file already held them. */
  readonly added: ValidationInfoCounts;
  /** The field of the document timestamp added after them, or `null` when none was added. */
  readonly documentTimestamp: FormFieldRef | null;
}

/**
 * What a sealing resolves: the engine's facts about the signature, and what became of the
 * validation data the `revocation` setting asks for. The signature is sealed either way.
 */
export interface SignFieldResult extends SignatureCompleteResult {
  /**
   * The validation data that followed the seal, as far as it got. `null` when none was to be
   * added (no `revocation` setting, or a session without `doc.sign`), and when none was stored.
   */
  readonly validationInfo: ValidationInfoAdded | null;
  /**
   * Why the validation data, or the document timestamp after it, is not in the file: what
   * `addValidationInfo()` would have rejected with. `null` when nothing failed.
   */
  readonly validationInfoError: PluginError | null;
}

/** What `placeMark` did: sealed, drawn, handed to the chrome (mode `ask`), or placed as a stamp. */
export type PlaceMarkResult =
  | { status: 'signed'; field: FormFieldRef; result: SignFieldResult }
  | { status: 'filled'; field: FormFieldRef }
  | { status: 'requested'; field: FormFieldRef }
  | { status: 'placed'; annotation: AnnotationRef };

// ── events ──
/** A signing completed, in this session or another: the confirmed `signatures.completed` fact. */
export interface SignatureSignedEvent {
  /** The sealed field, by its durable object-number ref. */
  readonly field: FormFieldRef;
  readonly result: SignatureCompleteResult;
  readonly origin: EventOrigin;
}
/**
 * This session's `fillField()` drew a mark into a field, or `placeMark()` put one into an image
 * field. An undo or a redo of either fires nothing here: a box's `hasMark` says what it holds.
 */
export interface SignatureFilledEvent {
  readonly field: FormFieldRef;
}
/** This session's `clearField()` took a drawn mark out of a field; an undo that takes one out fires nothing. */
export interface SignatureClearedEvent {
  readonly field: FormFieldRef;
}
export interface SignatureValidatedEvent {
  readonly verdicts: readonly SignatureVerdict[];
  /** The whole document's verdict, made from `verdicts`; `null` for a document with nothing signed. */
  readonly documentVerdict: DocumentVerdict | null;
}
export interface SignatureProtectionChangedEvent {
  readonly protection: DocumentProtection;
}
/** An unsaved edit just turned a signature that held into one a save would invalidate. Once per edge. */
export interface SignatureInvalidationPredictedEvent {
  readonly field: FormFieldRef;
  readonly detail: string;
}
export interface SignatureTargetChangedEvent {
  readonly field: FormFieldRef | null;
}
/** Mode `ask`: a mark met a field and the chrome decides (open its dialog, then `sign` / `fillField`). */
export interface SignatureSignRequestedEvent {
  readonly field: FormFieldRef;
  readonly mark: Mark;
}
/** A signed field was activated: show what its signature says. */
export interface SignatureInspectionRequestedEvent {
  readonly field: FormFieldRef;
}

/** Options for `validate()` and `validateField()`. */
export interface SignatureValidateOptions extends OperationOptions {
  /**
   * The moment the certificates are judged at. By default each one is judged at the earliest
   * trusted timestamp that covers what it signed, and now when there is none.
   * `{ kind: 'now' }` judges them all as of now.
   */
  readonly validationTime?: ValidationTime | { readonly kind: 'earliest-timestamp' };
  /** `'persisted'` checks the file as it was opened; `'working-copy'` (the default) counts unsaved changes. */
  readonly until?: 'persisted' | 'working-copy';
}

/**
 * Signing, visual fills and checking signatures for one document. Every verb
 * rejects with a `PluginError`, and every async verb takes a `signal`. Its
 * settings belong to the plugin, not to a document.
 */
export interface SignatureCapability extends SettingsApi<SignatureSettings> {
  // ── reading ──
  /** Every signature field and its facts, the file's versions and `protection`. The same object until it changes. */
  getSnapshot(): SignatureSnapshot | null;
  /** Whether the signatures are read. */
  getStatus(): ResourceStatus;
  /** The signed fields, in document order, each with its verdict once checked. The same array until one changes. */
  listSignatures(): readonly SignatureInfo[];
  /** Signature fields still to sign, in document order. The same array until one changes. */
  listUnsignedFields(): readonly FormFieldRef[];
  /** One signature field's facts and verdict, signed or not, by its ref or its widget's, or `null`. */
  getSignature(field: SignatureFieldAddress): SignatureInfo | null;
  /** Every verdict from the last check; `null` before the first. */
  listVerdicts(): readonly SignatureVerdict[] | null;
  /** One signed field's verdict from the last check, or `null`. */
  getVerdict(field: SignatureFieldAddress): SignatureVerdict | null;
  /**
   * The whole document's verdict from the last check, made from its verdicts: the line a PDF
   * app leads with. `null` before the first check and for a document with nothing signed.
   */
  getDocumentVerdict(): DocumentVerdict | null;
  /**
   * Whether a document or trust change is awaiting current verdicts. Keep any previous
   * verdicts hidden until a check succeeds, including when a retry is needed.
   */
  hasPendingVerdicts(): boolean;
  /** Whether validation failed with no current verdicts. Call `validate()` to retry. */
  hasValidationFailed(): boolean;
  /** What the document's signatures allow, or `null` before they're read. */
  getProtection(): DocumentProtection | null;
  /** A signature prepared in two steps and not completed: the document can't be changed until it is, or is cancelled. */
  getPending(): SignaturePending | null;
  /** Whether a signing or a fill is running: `true` until every one that overlaps has ended. */
  isBusy(): boolean;
  /**
   * The mode in effect: the `mode` setting, or its default. `'finish'` says the session is a
   * signing flow that seals with `finish()`; `'visual'` that a mark is all there is.
   */
  getMode(): SignatureMode;
  /** The field the next picked mark goes to, or `null`. */
  getTarget(): FormFieldRef | null;

  // ── signing ──
  /**
   * Sign a field: the mark becomes what it shows, the key seals the document,
   * and the signed document is a new version. Without a `mark` or an
   * `appearance` the field keeps what it shows. With a timestamp authority the
   * signature carries its timestamp, or nothing is signed. A signal that fires
   * before the seal leaves nothing signed: while the key is asked for it rejects
   * at once, with no typed text written, and the key is not used for a signing
   * cancelled before it signs. Fires `onSigned`. Rejects
   * `permission-denied` for a field you may not sign (`canSign`), or without
   * `doc.sign.certify` to certify, `invalid-input` without a key, `not-found`,
   * `operation-cancelled`, and `operation-failed` when the key's answer or the
   * timestamp is refused or the authority doesn't answer (`details.authority`).
   *
   * Text typed into a form field's box and not left yet is written first, right before the
   * signing, as leaving the box would: the signature seals what the person sees. Typed text
   * the form's own rules refuse rejects `invalid-input`, with the fields in `details.fields`
   * and nothing signed: the person meant another value than the one the field kept. It rejects
   * the same way again, also for a box that was left before the call, until the person types
   * something else, gives the edit up, or the field takes another value. Typed text whose
   * write fails stays typed: the call rejects as the form plugin's `setValue()` does, and the
   * next one writes it again.
   *
   * With the `revocation` setting, the signature's validation data is added right after the
   * seal, and a document timestamp with `documentTimestamp`. A failure there can't undo the
   * signature: it still resolves, with the failure in `validationInfoError`.
   *
   * Waits for the signature and form reads of the signed version. Successful reads show
   * the locks (`lockedBy`) and any document timestamp. A failed read leaves that plugin's
   * `getStatus()` at `'error'`. Call its `refresh()` to retry the read. The seal still stands.
   * After confirmation, cancellation or close ends the wait and preserves the result.
   */
  sign(input: SignFieldInput, options?: OperationOptions): Promise<SignFieldResult>;
  /**
   * Signing in two steps, the first: resolves the digest for your key to sign,
   * and keeps the document from changing until `completeSignature()` or
   * `cancelPending()`. Text still being typed is written first, as for `sign()`.
   * Rejects like `sign()`; with a signal that fired before the call, nothing is written.
   */
  prepareSignature(
    input: PrepareSignatureInput,
    options?: OperationOptions,
  ): Promise<SignaturePrepared>;
  /**
   * Signing in two steps, the second: the key's CMS is checked against what
   * was prepared, timestamped when a timestamp authority is set, and seals the
   * document. Fires `onSigned`. When it fails nothing is written and the
   * signing stays prepared: call it again with the same CMS when the authority
   * didn't answer, or `cancelPending()`. Rejects `not-found` for a signing this
   * session didn't prepare, `operation-failed` for a CMS or a timestamp that is
   * refused. Validation data follows the seal as it does for `sign()`, and the
   * call resolves once the signed document is read again, as `sign()` does.
   */
  completeSignature(
    signingId: string,
    cms: Uint8Array,
    options?: OperationOptions,
  ): Promise<SignFieldResult>;
  /** Give up a signature prepared in two steps, so the document can be changed again. */
  cancelPending(options?: OperationOptions): Promise<void>;
  /**
   * Seal your part as the last step, with one signature. In this order: pick the field (the
   * signature field you may sign and haven't signed, the first in document order, or
   * `options.field`); write today's date into your `date-signed` fields, as one change, since
   * a rule of the form may read that date; write the text you are still typing into a box, as
   * leaving the box would; check your fields as the form plugin's `validateValues()` does, and
   * that the signature field holds a mark; ask for the key; write what was typed meanwhile
   * (and the date again, when the day turned) and have the engine prepare the signing, from
   * where it takes no change from anyone; check the form the engine prepared, as it holds it,
   * since the form may have changed while the key was asked for; sign the field with the key,
   * keeping the mark that is in it; add the validation data and the document timestamp as
   * `sign()` does. Wait for the reads as `sign()` does. A successful form read shows the
   * locks. The seal covers what the last check saw. A change made while `finish()` runs
   * is part of that check or the engine refuses it (`conflict`).
   *
   * Resolves `{ status: 'signed', field, result }`, or `{ status: 'incomplete', missing,
   * invalid }` when something is missing or invalid at either check: nothing is signed then,
   * and it never rejects for that. Typed text the form's own rules refuse counts as invalid,
   * with no message: its field kept the value it had. `finish()` says `incomplete` again, also
   * for a box that was left before the call, until the person types something else, gives the
   * edit up, or the field takes another value. An incomplete form has the date written, which
   * is today's; one incomplete at the last check has its prepared signing cancelled before the
   * key signs.
   * It writes no other value: a name or an email address is `prefill()`'s when the person
   * starts, and a field they emptied stays empty. It works in every `mode`. `isBusy()` is
   * `true` from its first step to its last. Fires `onSigned`.
   *
   * The signature locks the signer's part (`options.lock`): the group of a field in a group,
   * and for a field in no group the fields in no group that hold a value in the form that is
   * signed.
   *
   * Rejects before anything is checked or written: `not-found` when there is no signature
   * field for you to sign (`canFinish`) or `options.field` names none, `permission-denied` for a
   * field you may not sign or without `doc.sign.certify` to certify, `conflict` for a signed
   * field, while another `finish()` runs or while a signature prepared in two steps is pending,
   * and `invalid-input` without a key. Rejects with what `validateValues()` rejects with, such
   * as `operation-failed` when a field's script can't run to its end: nothing is signed then.
   * Rejects as the form plugin's `setValue()` does when typed text can't be written: the text
   * stays typed, and the next `finish()` writes it again.
   * Rejects with what a `signingKey` function rejects with when it hands over no key, and as
   * `sign()` does when the key refuses to sign or the timestamp authority fails: the date is
   * written by then and stays, nothing is signed and no field is locked, and `finish()` can be
   * called again. Rejects `conflict` when the fields a signature
   * in no group locks changed right as the signing was prepared, three times in a row: nothing
   * is signed.
   */
  finish(options?: SignatureFinishOptions): Promise<SignatureFinishResult>;
  /**
   * Draw a mark into a field without signing, as one change with one step to undo. Fires
   * `onFilled`. Rejects `permission-denied` for a field that isn't yours to sign (`canFill`),
   * `conflict` on a signed field.
   */
  fillField(field: FormFieldRef, mark: Mark, options?: OperationOptions): Promise<void>;
  /**
   * Take a drawn mark out of a field, as one change with one step to undo. Fires `onCleared`.
   * Rejects like `fillField()`.
   */
  clearField(field: FormFieldRef, options?: OperationOptions): Promise<void>;
  /**
   * Do what a click with an armed mark does: in a field, sign, fill or ask
   * (`onSignRequested`), by `mode` (`'visual'` and `'finish'` both fill, and
   * resolve `'filled'`); anywhere else, place it as a stamp. In
   * an image field (a push button that takes an image, its `takesImage`),
   * whatever the mode, put the mark in as its picture with the form plugin's
   * `setButtonImage()`: filling in, with the right to fill it in, one step to
   * undo; it never signs or asks, resolves `'filled'` and fires `onFilled`.
   * No other push button takes a mark, one that only shows a picture among
   * them: `invalid-input`. Rejects like the verb it runs.
   */
  placeMark(
    mark: Mark,
    target: { field: FormFieldRef } | StampPlacement,
    options?: OperationOptions,
  ): Promise<PlaceMarkResult>;
  /**
   * Make a field the target, where the next mark the person picks goes: a signature field, or an
   * image field (the form layer's press on either does this); `null` clears. Fires
   * `onTargetChanged`. It holds the ref as given and checks nothing about the field: a push
   * button that is no image field can be named, and `placeMark()` then rejects it.
   */
  setTarget(field: FormFieldRef | null): void;
  /** Ask your UI to show a signed field's details, as clicking it does. Fires `onInspectionRequested`. */
  requestInspection(field: FormFieldRef): void;
  /**
   * Bring a signature field into view, signed or not. Does nothing for one that shows nowhere:
   * an invisible signature's or a document timestamp's.
   */
  reveal(field: SignatureFieldAddress): void;

  // ── checking ──
  /** Read the signatures again. */
  refresh(options?: OperationOptions): Promise<void>;
  /**
   * Check every signature again and resolve the verdicts. Unsaved changes
   * count, so the verdict is the one the downloaded file will get;
   * `until: 'persisted'` checks the file as it was opened. Only a check that applies
   * to the current working copy and validation settings updates the viewer and fires `onValidated`.
   */
  validate(options?: SignatureValidateOptions): Promise<readonly SignatureVerdict[]>;
  /** Check one signed field. Rejects `not-found` for an unsigned or unknown field. */
  validateField(
    field: SignatureFieldAddress,
    options?: SignatureValidateOptions,
  ): Promise<SignatureVerdict>;
  /**
   * Keep a signed field checkable with no network: ask, through the `revocation` setting,
   * whether its certificates were good at its timestamp, and store the answers in the file.
   * Without `field`, for every signature. With `documentTimestamp`, a document timestamp
   * follows when the answers aren't covered by one yet. All or nothing for the answers: when
   * one is missing, nothing is stored. A document timestamp is a new version of the document:
   * the call waits for the reads as `sign()` does. Successful reads list the timestamp.
   * Rejects `permission-denied` without `doc.sign`,
   * `invalid-input` without the `revocation` and `trust` settings, `not-found` for an unsigned
   * or unknown field, and `operation-failed` when a signature can't be covered
   * (`details.reason`, `details.certificate`, `details.field`), an address didn't answer
   * (`details.source`), or the document timestamp failed (`details.authority`).
   */
  addValidationInfo(
    field?: SignatureFieldAddress,
    options?: OperationOptions,
  ): Promise<ValidationInfoAdded>;
  /** What changed after a signature or a version of the file, rule by rule. */
  analyzeChanges(input: AnalyzeInput, options?: OperationOptions): Promise<ChangeAnalysis>;
  /**
   * The exact bytes of the file version a signature covers. Rejects
   * `permission-denied` without `doc.download`, `not-found` for an unsigned
   * field.
   */
  readRevision(
    target: SignatureFieldAddress | { revisionIndex: number },
    options?: OperationOptions,
  ): Promise<Uint8Array>;

  // ── permissions ──
  /**
   * Whether signing this field is allowed: `doc.sign`, or a `fields:sign`
   * permission for its group. `false` for a field the form doesn't have, and
   * for one an earlier signature locked (its `lockedBy`): the engine signs no
   * locked field. A per-call key or two-step signing needs no `key` setting.
   */
  canSign(field: FormFieldRef): boolean;
  /**
   * Whether drawing a mark into this field without signing is allowed. A
   * mark in a signature field is its signer's to place, so it takes what
   * signing takes: `doc.sign`, or a `fields:sign` permission for its group,
   * and a field no earlier signature locked.
   */
  canFill(field: FormFieldRef): boolean;
  /**
   * Whether `finish()` has a field to sign: a signature field you may sign (`canSign`) that
   * isn't signed yet. `false` once you finished, and for someone who only fills in or looks. It
   * says nothing of the key, the mark or the other fields: those are `finish()`'s to answer.
   */
  canFinish(): boolean;
  /** Whether a certification may be offered: the `allowCertify` setting and `doc.sign.certify`. */
  canCertify(): boolean;
  /** Whether the signed bytes may be read: `doc.download`. */
  canReadRevision(): boolean;
  /** Whether validation data can be added: the `revocation` and `trust` settings, and `doc.sign`. */
  canAddValidationInfo(): boolean;

  // ── events ──
  /** A field was signed, whoever signed it; fires once the facts show the sealed field. */
  readonly onSigned: EventHook<SignatureSignedEvent>;
  /** A mark was drawn into a field, or put into an image field as its picture. */
  readonly onFilled: EventHook<SignatureFilledEvent>;
  /** A drawn mark was taken out of a field. */
  readonly onCleared: EventHook<SignatureClearedEvent>;
  /** The signatures were checked. */
  readonly onValidated: EventHook<SignatureValidatedEvent>;
  /** What the signatures allow changed. */
  readonly onProtectionChanged: EventHook<SignatureProtectionChangedEvent>;
  /** A change would break a signature once saved. */
  readonly onInvalidationPredicted: EventHook<SignatureInvalidationPredictedEvent>;
  /** A field became the target, or the target was cleared. */
  readonly onTargetChanged: EventHook<SignatureTargetChangedEvent>;
  /** In `'ask'` mode, a mark was dropped on a field. */
  readonly onSignRequested: EventHook<SignatureSignRequestedEvent>;
  /** A signed field was clicked. */
  readonly onInspectionRequested: EventHook<SignatureInspectionRequestedEvent>;
}
