import { useCapability } from '@embedpdf/react/runtime';
import { AnnotationToken } from '@embedpdf/react/annotation';
import { annotationKey } from '@embedpdf/react/annotation';
import { usePendingRedactions, useRedaction, useRedactionState } from '@embedpdf/react/redaction';
import { useSurface } from '@embedpdf/react/shell';
import { useT } from '@embedpdf/react/i18n';
import { useLayoutEnv } from '../config-context';
import { Icon } from './icons';
import { TooltipButton } from './tooltip';

/**
 * The pending-redactions review panel (right sidebar). The list is a live view
 * over the annotation plane — deleting a mark here is deleting the annotation.
 * "Apply all" routes through the confirm modal: the apply is irreversible.
 */
export function RedactionPanel() {
  const t = useT();
  const redaction = useRedaction();
  const applying = useRedactionState((state) => state.applying);
  const pending = usePendingRedactions();
  const anno = useCapability(AnnotationToken);
  const confirm = useSurface('redact-confirm');
  // A finger has no hover: each mark's remove button shows on every row.
  const { touch } = useLayoutEnv();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {pending.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <Icon name="redactionSidebar" size={32} className="text-fg-muted" />
            <p className="text-fg-muted text-sm">{t('demo.redactionEmpty')}</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {pending.map((item) => (
              <li key={annotationKey(item.ref)}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => anno.selection.select([item.ref])}
                  onKeyDown={(event) => event.key === 'Enter' && anno.selection.select([item.ref])}
                  className="hover:bg-hover group flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-start"
                >
                  <Icon
                    name={item.kind === 'area' ? 'redactArea' : 'redact'}
                    size={16}
                    className="text-fg-muted shrink-0"
                  />
                  <span className="text-fg min-w-0 flex-1 truncate text-sm">
                    {item.overlayText ??
                      t(item.kind === 'area' ? 'demo.redactionArea' : 'demo.redactionText')}
                  </span>
                  <span className="text-fg-muted shrink-0 text-xs">
                    {t('demo.pageBadge', {
                      params: { page: item.pageIndex >= 0 ? String(item.pageIndex + 1) : '?' },
                    })}
                  </span>
                  <TooltipButton
                    label={t('demo.redactionRemove')}
                    onClick={(event) => {
                      event.stopPropagation();
                      void anno.delete(item.ref);
                    }}
                    className={`text-fg-muted hover:text-fg grid h-6 w-6 shrink-0 place-items-center rounded ${
                      touch ? '' : 'opacity-0 focus-within:opacity-100 group-hover:opacity-100'
                    }`}
                  >
                    <Icon name="trash" size={14} />
                  </TooltipButton>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="border-border-subtle flex shrink-0 gap-2 border-t p-3">
        <button
          type="button"
          disabled={pending.length === 0}
          onClick={() => {
            for (const item of pending) void anno.delete(item.ref);
          }}
          className="border-border text-fg hover:bg-hover flex-1 rounded-md border px-3 py-1.5 text-sm disabled:opacity-40"
        >
          {t('commands.redact.clearAll')}
        </button>
        <button
          type="button"
          disabled={pending.length === 0 || !redaction.canApply() || applying}
          onClick={() => confirm.open()}
          className="flex-1 rounded-md bg-red-600 px-3 py-1.5 text-sm text-white hover:bg-red-700 disabled:opacity-40"
        >
          {t('commands.redact.applyAll')}
        </button>
      </div>
    </div>
  );
}
