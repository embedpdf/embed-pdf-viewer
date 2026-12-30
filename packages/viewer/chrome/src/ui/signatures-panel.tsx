/**
 * The signatures sidebar (right panel), a signature sheet like Preview's.
 * One row per person: a stamp library of kind `signatures` holding a
 * full signature and, optionally, initials. Nothing is stored beyond the
 * file; rename/export/delete are the library verbs.
 *
 *   pick a mark → with a target field ("sign here" was clicked, or a
 *   signature widget selected) the mark goes into that field by the
 *   plugin's mode; otherwise it arms — hover a page for the ghost, click a
 *   signature field to sign it, click anywhere else to drop it as a stamp.
 *
 * Below the people: the signature fields of this document, signed or not,
 * with their verdicts. A click brings the field into view, and targets an
 * unsigned one or opens the inspector on a signed one.
 */
import { useEffect, useState } from 'react';
import { useInteractionState } from '@embedpdf/react/interaction';
import { useSelector } from '@embedpdf/react/runtime';
import { useT } from '@embedpdf/react/i18n';
import { useSurface } from '@embedpdf/react/shell';
import { useStamp, useStampAssetPreviewUrl, type StampAsset } from '@embedpdf/react/stamp';
import {
  SignatureToken,
  useSignature,
  useSignatureState,
  useSignatureEvent,
  useSignerRows,
  type Signature,
  type SignatureVerdict,
  type SignerRow,
} from '@embedpdf/react/signature';
import { useSignatureSettings } from '../config-context';
import { Icon } from './icons';
import { HEADLINE_KEYS, HEADLINE_TONES, headlineOf } from './signature-headline';
import { lacksValidationInfo, validationInfoReason } from './signature-result';
import { useLibraryExport } from './library-export';
import { useCloseOnPick } from './sheet';
import { restoreStampLibrariesOnce } from './stamp-store';
import { TooltipButton } from './tooltip';

const fieldLabel = (
  field: { kind: 'fqn'; name: string } | { kind: 'objectNumber'; objectNumber: number },
): string => (field.kind === 'fqn' ? field.name : `#${field.objectNumber}`);

export function SignaturesPanel() {
  const t = useT();
  const stamp = useStamp();
  const signature = useSignature();
  const config = useSignatureSettings();
  const rows = useSignerRows();
  const target = useSignatureState((state) => state.target);
  const busy = useSignatureState((state) => state.busy);
  const { activeToolId } = useInteractionState();
  const maker = useSurface('signature-maker');
  const [armedId, setArmedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Acrobat's warning: an unsaved edit just turned a signature that held into
  // one a save would invalidate. Shown until the next verdicts land.
  const [invalidating, setInvalidating] = useState<string | null>(null);
  useSignatureEvent(
    (signature) => signature.onInvalidationPredicted,
    (event) =>
      setInvalidating(signature.getSignature(event.field)?.fieldName ?? fieldLabel(event.field)),
  );
  useSignatureEvent(
    (signature) => signature.onValidated,
    (event) => {
      if (!event.verdicts.some((verdict) => verdict.invalidationPredicted)) setInvalidating(null);
    },
  );

  // The people live in the same store as the stamps: bring them back on
  // first open (a no-op when the store component already did).
  useEffect(() => {
    void restoreStampLibrariesOnce(stamp);
  }, [stamp]);
  useEffect(() => {
    if (activeToolId !== 'stamp') setArmedId(null);
  }, [activeToolId]);

  const pick = (asset: StampAsset) => {
    setError(null);
    if (target) {
      void signature
        .placeMark({ assetId: asset.id }, { field: target })
        .then((placed) => {
          // Signed, without the verification information the settings ask for: say so here.
          if (placed.status === 'signed' && lacksValidationInfo(signature, placed.result)) {
            console.error(
              '[embedpdf] verification information not added:',
              validationInfoReason(placed.result),
            );
            setError(t('demo.signedWithoutValidationInfo'));
          }
        })
        .catch((error) => {
          console.error('[embedpdf] placing the mark failed:', error);
          setError(t('demo.signError'));
        });
      return;
    }
    setArmedId(asset.id);
    void stamp.armAsset(asset.id).catch((error) => {
      console.error('[embedpdf] arm mark failed:', error);
      setArmedId(null);
      setError(t('demo.stampsArmError'));
    });
  };

  const canAddPerson = (config.libraries ?? 'many') === 'many' || rows.length === 0;
  const wantsInitials = (config.kinds ?? ['signature', 'initials']).includes('initials');

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
            <Icon name="signature" size={32} className="text-fg-muted" />
            <p className="text-fg-muted text-sm">{t('demo.signaturesEmpty')}</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map((row) => (
              <SignerRowView
                key={row.libraryId}
                row={row}
                armedId={armedId}
                wantsInitials={wantsInitials}
                onPick={pick}
                onAddInitials={() =>
                  maker.open({ exclusive: 'modal', props: { libraryId: row.libraryId } })
                }
              />
            ))}
          </ul>
        )}
        <DocumentSignatures />
      </div>

      {invalidating && (
        <div className="border-border-subtle shrink-0 border-t px-3 py-2 text-xs text-amber-700">
          {t('demo.signaturesInvalidating', { params: { field: invalidating } })}
        </div>
      )}
      {(error || target || armedId) && (
        <div
          className={`border-border-subtle shrink-0 border-t px-3 py-2 text-xs ${
            error ? 'text-red-600' : 'text-fg-muted'
          }`}
        >
          {error ??
            (target
              ? busy
                ? t('demo.signSigning')
                : t('demo.signaturesTargetHint')
              : t('demo.signaturesArmedHint'))}
        </div>
      )}

      {canAddPerson ? (
        <div className="border-border-subtle shrink-0 border-t p-3">
          <button
            type="button"
            onClick={() => maker.open({ exclusive: 'modal' })}
            className="border-border text-fg hover:bg-hover flex w-full items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-sm"
          >
            <Icon name="plus" size={16} />
            {t('demo.signaturesNew')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function SignerRowView({
  row,
  armedId,
  wantsInitials,
  onPick,
  onAddInitials,
}: {
  row: SignerRow;
  armedId: string | null;
  wantsInitials: boolean;
  onPick: (asset: StampAsset) => void;
  onAddInitials: () => void;
}) {
  const t = useT();
  const stamp = useStamp();
  const [renaming, setRenaming] = useState<string | null>(null);

  const exportLibrary = useLibraryExport();
  const exportPdf = () =>
    exportLibrary(row.libraryId, `${row.name || 'signature'}.pdf`, 'signature');
  const commitRename = () => {
    const name = renaming?.trim();
    setRenaming(null);
    if (name && name !== row.name) void stamp.updateLibrary(row.libraryId, { name });
  };
  const iconButton = 'text-fg-muted hover:text-fg grid h-6 w-6 shrink-0 place-items-center rounded';

  return (
    <li className="border-border-subtle rounded-md border p-2">
      <div className="flex items-center gap-1">
        {renaming !== null ? (
          <input
            autoFocus
            value={renaming}
            onChange={(event) => setRenaming(event.target.value)}
            onBlur={commitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitRename();
              if (event.key === 'Escape') setRenaming(null);
            }}
            className="border-border bg-surface text-fg min-w-0 flex-1 rounded border px-1.5 py-0.5 text-sm"
          />
        ) : (
          <span className="text-fg min-w-0 flex-1 truncate text-sm font-medium">{row.name}</span>
        )}
        <TooltipButton
          label={t('demo.signaturesRename')}
          onClick={() => setRenaming(row.name)}
          className={iconButton}
        >
          <Icon name="pencilMarker" size={13} />
        </TooltipButton>
        <TooltipButton
          label={t('demo.signaturesExport')}
          onClick={exportPdf}
          className={iconButton}
        >
          <Icon name="download" size={13} />
        </TooltipButton>
        <TooltipButton
          label={t('demo.signaturesRemove')}
          onClick={() => void stamp.deleteLibrary(row.libraryId)}
          className={iconButton}
        >
          <Icon name="trash" size={13} />
        </TooltipButton>
      </div>
      <div className="mt-2 grid grid-cols-[2fr_1fr] gap-2">
        {row.signatures.map((asset) => (
          <MarkThumb
            key={asset.id}
            asset={asset}
            label={t('demo.signatureLabel')}
            armed={armedId === asset.id}
            onPick={() => onPick(asset)}
          />
        ))}
        {wantsInitials ? (
          row.initials ? (
            <MarkThumb
              asset={row.initials}
              label={t('demo.initialsLabel')}
              armed={armedId === row.initials.id}
              onPick={() => onPick(row.initials!)}
            />
          ) : (
            <TooltipButton
              label={t('demo.signaturesAddInitials')}
              onClick={onAddInitials}
              className="border-border-subtle text-fg-muted hover:bg-hover flex h-16 items-center justify-center rounded-md border border-dashed text-xs"
            >
              <Icon name="plus" size={14} />
            </TooltipButton>
          )
        ) : null}
      </div>
    </li>
  );
}

function MarkThumb({
  asset,
  label,
  armed,
  onPick,
}: {
  asset: StampAsset;
  label: string;
  armed: boolean;
  onPick: () => void;
}) {
  const url = useStampAssetPreviewUrl(asset.id);
  return (
    <TooltipButton
      label={label}
      onClick={onPick}
      aria-pressed={armed}
      className={`flex h-16 items-center justify-center rounded-md border p-1 ${
        armed
          ? 'border-accent bg-accent-light ring-accent ring-2'
          : 'border-border-subtle hover:border-border hover:bg-hover'
      }`}
    >
      {url ? (
        <img src={url} alt={label} className="max-h-full max-w-full object-contain" />
      ) : (
        <span className="text-fg-muted text-xs">{label}</span>
      )}
    </TooltipButton>
  );
}

/** The signature fields of this document, with their state. */
function DocumentSignatures() {
  const t = useT();
  const signature = useSignature();
  const closeOnPick = useCloseOnPick();
  // Every signature field, signed or not; the signed ones carry their verdict in the state.
  const snapshot = useSelector(SignatureToken, (capability) => capability.getSnapshot());
  const signed = useSignatureState((state) => state.signatures);
  const target = useSignatureState((state) => state.target);
  // Keep previous verdicts hidden after an edit or trust change, including on failure.
  const pending = useSignatureState((state) => state.verdictsPending);
  const failed = useSignatureState((state) => state.validationFailed);
  const [validating, setValidating] = useState(false);
  const fields = snapshot?.signatures ?? [];
  const verdictOf = (dto: Signature) =>
    pending ? null : (signed.find((entry) => entry.index === dto.index)?.verdict ?? null);
  // What a signed row says: its verdict's headline, the same one the inspector leads with,
  // "Signed" before a check, "Validating…" while waiting, or a failure the user can retry.
  const verdictLabel = (verdict: SignatureVerdict | null): string =>
    t(
      verdict
        ? HEADLINE_KEYS[headlineOf(verdict)]
        : failed && !validating
          ? 'demo.signaturesValidationFailed'
          : pending || validating
            ? 'demo.signaturesValidating'
            : 'demo.signaturesSigned',
    );
  const verdictTone = (verdict: SignatureVerdict | null): string =>
    verdict ? HEADLINE_TONES[headlineOf(verdict)] : 'text-fg-muted';
  const isTarget = (dto: Signature) =>
    !!target &&
    (target.kind === 'fqn'
      ? target.name === dto.fieldName
      : target.objectNumber === (dto.field.kind === 'objectNumber' ? dto.field.objectNumber : -1));
  const goTo = (dto: Signature) => {
    signature.reveal(dto.field);
    if (dto.signed) {
      signature.requestInspection(dto.field);
      closeOnPick();
    } else {
      // The panel stays, over the pages too: the mark for the field is picked in it.
      signature.setTarget(dto.field);
    }
  };
  const validate = () => {
    setValidating(true);
    void signature
      .validate()
      .catch((error: unknown) => console.error('[embedpdf] signature validation failed:', error))
      .finally(() => setValidating(false));
  };

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between">
        <span className="text-fg-muted text-xs font-semibold uppercase tracking-wide">
          {t('demo.signaturesInDocument')}
        </span>
        {fields.some((signature) => signature.signed) ? (
          <button
            type="button"
            disabled={validating}
            onClick={validate}
            className="text-accent text-xs hover:underline disabled:opacity-60"
          >
            {t(
              validating
                ? 'demo.signaturesValidating'
                : failed
                  ? 'demo.signaturesRetry'
                  : 'demo.signaturesValidate',
            )}
          </button>
        ) : null}
      </div>
      {fields.length === 0 ? (
        <p className="text-fg-muted mt-1 text-xs">{t('demo.signaturesNone')}</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1">
          {fields.map((dto) => {
            const verdict = verdictOf(dto);
            return (
              <li key={dto.index}>
                <button
                  type="button"
                  onClick={() => goTo(dto)}
                  className={`hover:bg-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm ${
                    isTarget(dto) ? 'bg-accent-light' : ''
                  }`}
                >
                  <Icon
                    name={dto.signed ? 'check' : 'signature'}
                    size={14}
                    className={dto.signed ? 'text-green-600' : 'text-fg-muted'}
                  />
                  <span className="text-fg min-w-0 flex-1 truncate">{dto.fieldName}</span>
                  <span
                    className={`shrink-0 text-end text-xs ${dto.signed ? verdictTone(verdict) : 'text-fg-muted'}`}
                    {...(dto.signed && verdict
                      ? { 'data-epdf-signature-headline': headlineOf(verdict) }
                      : {})}
                  >
                    {dto.signed ? verdictLabel(verdict) : t('demo.signaturesUnsigned')}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
