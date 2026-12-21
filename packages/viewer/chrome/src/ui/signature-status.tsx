/**
 * The optional signature status bar. Keep the last verdict hidden while checking or after
 * a failure, just as the signatures panel does.
 */
import { useState } from 'react';
import { useCommand } from '@embedpdf/react/commands';
import { useT } from '@embedpdf/react/i18n';
import {
  useSignature,
  useSignatureState,
  type DocumentVerdict,
  type SignatureVerdict,
} from '@embedpdf/react/signature';

import { Icon } from './icons';
import {
  DOCUMENT_HEADLINE_KEYS,
  HEADLINE_TONES,
  documentHeadlineOf,
  type SignatureHeadline,
} from './signature-headline';
import { nameRowsOf } from './signature-names';
import { WithTooltip } from './tooltip';

/** The command the line stands for: it shows while the document has signatures, and opens their panel. */
export const SIGNATURE_STATUS_COMMAND = 'signature:status';

/** The certification's signer, by the rule of the panels' "Signed by": only when it vouches. */
function certifierOf(certification: SignatureVerdict): string | null {
  const [first] = nameRowsOf(certification.signature, certification);
  return first?.kind === 'signed-by' ? first.name : null;
}

/** The headlines that hold: valid, its signer trusted, not trusted or not checked. */
const HOLDING: ReadonlySet<SignatureHeadline> = new Set([
  'valid',
  'valid-untrusted',
  'valid-unchecked',
]);

/**
 * Whether the line says that something follows the last signature, which allows it. Only under a
 * line that holds: beside an invalid or undecided one it would read as if the change were fine.
 */
const changedAsAllowed = (verdict: DocumentVerdict, headline: SignatureHeadline): boolean =>
  HOLDING.has(headline) &&
  !verdict.coverage.complete &&
  verdict.coverage.last.modifications.verdict === 'permitted';

/**
 * The line. `compact` (a vertical bar) draws its icon alone, its words still there for a screen
 * reader and in its tooltip. Plain text, not a live region: the warning when an edit would break
 * a signature is the panel's to announce.
 */
export function SignatureStatus({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const signature = useSignature();
  const status = useCommand(SIGNATURE_STATUS_COMMAND);
  const verdict = useSignatureState((state) => state.documentVerdict);
  const pending = useSignatureState((state) => state.verdictsPending);
  const failed = useSignatureState((state) => state.validationFailed);
  const [retrying, setRetrying] = useState(false);
  if (!status.visible) return null;

  const failing = failed && !retrying;
  const shown = pending || retrying || failing ? null : verdict;
  const headline: SignatureHeadline | null = shown ? documentHeadlineOf(shown) : null;
  const certifier = shown?.certification ? certifierOf(shown.certification) : null;
  const words = [
    certifier ? t('demo.documentCertifiedBy', { params: { name: certifier } }) : null,
    t(
      headline
        ? DOCUMENT_HEADLINE_KEYS[headline]
        : failing
          ? 'demo.signaturesValidationFailed'
          : 'demo.signaturesValidating',
    ),
    shown && headline && changedAsAllowed(shown, headline)
      ? t('demo.documentChangedAsAllowed')
      : null,
  ].filter((part): part is string => part !== null);
  const tone = headline ? HEADLINE_TONES[headline] : 'text-fg-muted';
  const icon = headline === 'valid' ? 'circleCheck' : headline ? 'alertTriangle' : 'signature';

  const retry = () => {
    setRetrying(true);
    void signature
      .validate()
      .catch((error: unknown) => console.error('[embedpdf] signature validation failed:', error))
      .finally(() => setRetrying(false));
  };
  // A failing command reports itself through the commands' onExecutionFailed.
  const openPanel = () => void status.run().catch(() => {});

  // Keep the growing toolbar item independent of the intrinsic width of the translation.
  // The message wraps in the space left by the actions.
  return (
    <WithTooltip content={{ label: words.join('. ') }}>
      {(tooltip) => (
        <div
          {...tooltip}
          data-epdf-document-verdict={headline ?? (failing ? 'failed' : 'checking')}
          className={`flex min-h-7 w-full min-w-0 select-none items-center gap-2 text-sm ${compact ? '' : '[contain:inline-size]'}`}
        >
          <Icon name={icon} size={18} className={`shrink-0 ${tone}`} />
          <span
            className={
              compact
                ? 'sr-only'
                : 'flex min-w-0 flex-1 flex-wrap items-center gap-x-2 whitespace-normal [overflow-wrap:anywhere]'
            }
          >
            {words.map((part, index) => (
              <span
                key={part}
                className={
                  index === (certifier ? 1 : 0)
                    ? `font-medium ${tone}`
                    : 'text-fg-secondary truncate'
                }
              >
                {part}
              </span>
            ))}
          </span>
          {compact ? null : (
            <span className="ms-auto flex max-w-[45%] flex-wrap items-center justify-end gap-x-3 gap-y-1 whitespace-normal [overflow-wrap:anywhere]">
              {failing ? (
                <button
                  type="button"
                  onClick={retry}
                  className="text-accent text-xs hover:underline"
                >
                  {t('demo.signaturesRetry')}
                </button>
              ) : null}
              {status.enabled ? (
                <button
                  type="button"
                  onClick={openPanel}
                  aria-pressed={status.pressable ? status.active : undefined}
                  className="text-accent text-xs hover:underline"
                >
                  {status.label}
                </button>
              ) : null}
            </span>
          )}
        </div>
      )}
    </WithTooltip>
  );
}
