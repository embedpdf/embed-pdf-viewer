/**
 * The stamps sidebar (right panel). The stamp plugin owns the libraries, the
 * asset bytes and the cached previews; this panel is the picker over them:
 *
 *   a library <select> ("All stamps" + one per library, shown once there
 *   are two) → a two-column grid of thumbnails → click a stamp → `armAsset`
 *   arms the annotation plugin's stamp tool → hovering a page ghosts the
 *   exact placement → each click on a page places one.
 *
 * Deliberately not a file dialog: picking arbitrary image bytes is the Image
 * tool's job (a click-then-pick tool, `tool:image`). The stamp button
 * opens a library; a library is a set of reusable, named assets — the two
 * gestures are different, so they are different controls.
 *
 * The panel stays open while you place, so a stamp can be dropped on several
 * pages and swapped without a round trip through the toolbar. A command can
 * open it on a library (`annotation:stamp-from-selection` → "My stamps")
 * through the surface's open props.
 */
import { useEffect, useState } from 'react';
import { useInteractionState } from '@embedpdf/react/interaction';
import {
  useStamp,
  useStampAssetPreviewUrl,
  useStampAssets,
  useStampLibraries,
  type StampAsset,
} from '@embedpdf/react/stamp';
import { useSurface } from '@embedpdf/react/shell';
import { useI18nState, useT } from '@embedpdf/react/i18n';
import { PlatformToken, useKernel } from '@embedpdf/react/runtime';
import { useStampSettings } from '../config-context';
import { ensureAppLibraries } from '../config/app-stamps';
import {
  DEFAULT_LIBRARY_ID,
  ensureDefaultLibrary,
  resolveStampsLocale,
} from '../config/default-stamps';
import { PDF_ACCEPT } from '../config/open-files';
import { Icon } from './icons';
import { useLibraryExport } from './library-export';
import { restoreStampLibrariesOnce } from './stamp-store';
import { TooltipButton, WithTooltip } from './tooltip';

const ALL = 'all';

export function StampsPanel() {
  const t = useT();
  const kernel = useKernel();
  const stamp = useStamp();
  const exportLibrary = useLibraryExport();
  const { standard, sidebar, libraries: appLibraries } = useStampSettings();
  // Which catalogs this sidebar shows (`plugins.stamp.sidebar`): the plain stamps by
  // default — never the people's marks, which have their own panel.
  const libraries = useStampLibraries({ kind: sidebar ?? ['stamps'] });
  const assets = useStampAssets();
  const { activeToolId } = useInteractionState();
  const { locale } = useI18nState();
  const surface = useSurface('stamps');
  const [armedId, setArmedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'loading' | 'importing' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string>(ALL);

  // A command opened the panel on a library (the surface's `libraryId` prop).
  const openedOn = surface.props?.libraryId;
  useEffect(() => {
    if (typeof openedOn === 'string') setPicked(openedOn);
  }, [openedOn]);

  // First open: the user's stored libraries and the app's own (the workspace
  // store brings them in; this only awaits it), then the built-in library for
  // this locale — never at viewer boot, so a viewer whose user never opens
  // this panel pays nothing for it. A locale change while open swaps the
  // built-in library; the others are untouched.
  useEffect(() => {
    let live = true;
    setBusy('loading');
    restoreStampLibrariesOnce(stamp)
      .then(() =>
        Promise.all([
          ensureDefaultLibrary(stamp, resolveStampsLocale(locale), standard),
          ensureAppLibraries(stamp, appLibraries ?? []),
        ]),
      )
      .catch((error: unknown) => {
        console.error('[embedpdf] stamp libraries failed:', error);
        if (live) setError(t('demo.stampsError'));
      })
      .finally(() => live && setBusy(null));
    return () => {
      live = false;
    };
    // `t`, `standard` and `appLibraries` are init-stable; only the locale re-runs this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, locale]);

  // The interaction hub owns tool state: leaving the stamp tool (picking
  // another tool, pressing Escape) un-highlights the gallery.
  useEffect(() => {
    if (activeToolId !== 'stamp') setArmedId(null);
  }, [activeToolId]);

  const arm = (asset: StampAsset) => {
    setError(null);
    setArmedId(asset.id);
    void stamp.armAsset(asset.id).catch((error) => {
      console.error('[embedpdf] arm stamp failed:', error);
      setArmedId(null);
      setError(t('demo.stampsArmError'));
    });
  };

  const importPdf = (file: File) => {
    setError(null);
    setBusy('importing');
    // The file name is only a fallback: an Acrobat-authored or previously
    // exported library names itself through its /Title.
    stamp
      .importLibrary(file, { name: file.name.replace(/\.pdf$/i, '') })
      .then(({ library }) => setPicked(library.id))
      .catch((error) => {
        console.error('[embedpdf] stamp library import failed:', error);
        setError(t('demo.stampsImportError'));
      })
      .finally(() => setBusy(null));
  };

  /**
   * Ask the user for a library. It belongs to the viewer and not to the document open beside it, so
   * the platform is the viewer's: an app's `pickFile` gets no document id.
   */
  const pickLibrary = () => {
    setError(null);
    kernel
      .capability(PlatformToken)
      .pickFile({ kind: 'stamp-library', accept: PDF_ACCEPT })
      .then((file) => file && importPdf(file))
      .catch((error: unknown) => {
        console.error('[embedpdf] picking a stamp library failed:', error);
        setError(t('demo.stampsImportError'));
      });
  };

  /** The library as the PDF it is — title, registry, artwork — for Acrobat
   *  or another viewer. */
  const exportPdf = (libraryId: string, name: string) =>
    exportLibrary(libraryId, `${name || 'stamps'}.pdf`, 'stamp-library');

  // A removed library falls back to "All"; the picker never names a ghost.
  // One library needs no picker: it is simply the selection (so its export
  // button is reachable).
  const selectedId =
    libraries.length === 1
      ? libraries[0].id
      : libraries.some((library) => library.id === picked)
        ? picked
        : ALL;
  const selected =
    selectedId === ALL ? null : (libraries.find((library) => library.id === selectedId) ?? null);
  const shown =
    selectedId === ALL ? assets : assets.filter((asset) => asset.libraryId === selectedId);
  // The viewer's libraries, the standard one and the app's, come back on every
  // visit, so the panel offers no way to remove them or their stamps.
  const isViewers = (libraryId: string) =>
    libraryId === DEFAULT_LIBRARY_ID ||
    (appLibraries ?? []).some((library) => library.id === libraryId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {libraries.length > 0 && (
        <div className="border-border-subtle flex items-center gap-1 border-b p-2">
          {libraries.length > 1 ? (
            <select
              value={selectedId}
              onChange={(event) => setPicked(event.target.value)}
              aria-label={t('panels.stamps')}
              className="border-border bg-surface text-fg min-w-0 flex-1 rounded border px-2 py-1.5 text-sm"
            >
              <option value={ALL}>{t('demo.stampsAll')}</option>
              {libraries.map((library) => (
                <option key={library.id} value={library.id}>
                  {library.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-fg-muted min-w-0 flex-1 truncate px-1 text-xs font-semibold uppercase tracking-wide">
              {libraries[0].name}
            </span>
          )}
          {selected && (
            <>
              <TooltipButton
                label={t('demo.stampsExportLibrary')}
                onClick={() => exportPdf(selected.id, selected.name)}
                className="text-fg-muted hover:text-fg grid h-7 w-7 shrink-0 place-items-center rounded"
              >
                <Icon name="download" size={14} />
              </TooltipButton>
              {!isViewers(selected.id) && (
                <TooltipButton
                  label={t('demo.stampsRemoveLibrary')}
                  onClick={() => void stamp.deleteLibrary(selected.id)}
                  className="text-fg-muted hover:text-fg grid h-7 w-7 shrink-0 place-items-center rounded"
                >
                  <Icon name="trash" size={14} />
                </TooltipButton>
              )}
            </>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {busy === 'loading' && shown.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <div className="border-border-subtle border-t-accent h-6 w-6 animate-spin rounded-full border-2" />
            <p className="text-fg-muted text-sm">{t('demo.stampsLoading')}</p>
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <Icon name="rubberStamp" size={32} className="text-fg-muted" />
            <p className="text-fg-muted text-sm">{t('demo.stampsEmpty')}</p>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3">
            {shown.map((asset) => (
              <li key={asset.id} className="group relative">
                <StampAssetCell
                  asset={asset}
                  armed={armedId === asset.id}
                  onArm={() => arm(asset)}
                />
                {!isViewers(asset.libraryId) && (
                  <TooltipButton
                    label={t('demo.stampsRemoveStamp')}
                    onClick={() => void stamp.deleteAsset(asset.id)}
                    className="bg-surface border-border text-fg-muted hover:text-fg absolute end-1 top-1 grid h-5 w-5 place-items-center rounded-full border opacity-0 shadow-sm focus:opacity-100 group-hover:opacity-100"
                  >
                    <Icon name="x" size={12} />
                  </TooltipButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {(error || armedId) && (
        <div
          className={`border-border-subtle shrink-0 border-t px-3 py-2 text-xs ${
            error ? 'text-red-600' : 'text-fg-muted'
          }`}
        >
          {error ?? t('demo.stampsArmedHint')}
        </div>
      )}

      <div className="border-border-subtle shrink-0 border-t p-3">
        {/* Its words are its name; the tooltip says more. */}
        <WithTooltip content={{ label: t('demo.stampsImportHint') }}>
          {(tooltip) => (
            <button
              {...tooltip}
              type="button"
              disabled={busy != null}
              onClick={pickLibrary}
              className="border-border text-fg hover:bg-hover flex w-full items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-sm disabled:opacity-40"
            >
              <Icon name="rubberStampPlus" size={16} />
              {busy === 'importing' ? t('demo.stampsImporting') : t('demo.stampsImport')}
            </button>
          )}
        </WithTooltip>
      </div>
    </div>
  );
}

/** One grid cell: the plugin's cached preview through the object-URL hook
 *  (the DOM resource's lifetime belongs to the framework layer, not the
 *  store). Image only — the artwork is the label; the label is the
 *  tooltip for the curious, and the button's name. */
function StampAssetCell({
  asset,
  armed,
  onArm,
}: {
  asset: StampAsset;
  armed: boolean;
  onArm: () => void;
}) {
  const url = useStampAssetPreviewUrl(asset.id);
  return (
    <TooltipButton
      label={asset.label}
      onClick={onArm}
      aria-pressed={armed}
      className={`flex aspect-square w-full items-center justify-center rounded-md border p-2 ${
        armed
          ? 'border-accent bg-accent-light ring-accent ring-2'
          : 'border-border-subtle hover:border-border hover:bg-hover'
      }`}
    >
      {url ? (
        <img src={url} alt={asset.label} className="max-h-full max-w-full object-contain" />
      ) : (
        <span className="text-fg truncate text-sm">{asset.label}</span>
      )}
    </TooltipButton>
  );
}
