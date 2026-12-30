/**
 * The viewer's own settings: what every document it opens gets unless the document says
 * otherwise (who the user is, what they may do, how its annotations sync), the functions the app
 * gives in place of the viewer's own way (how a link opens, a file saves or is picked, a document's
 * message shows, a print prints), and what every plugin's colors fall back to (the accent, the
 * page). The kernel keeps one store of them (`kernel.getSettings()`), so every framework adapter
 * reads and changes the same values: React's `<Viewer>` from its props.
 *
 * The colors are the last step of the lookup `@embedpdf/web`'s `paint()` builds: a part's CSS
 * variable, the variables of what it follows, then its setting, and the viewer's accent last.
 */
import type { Identity } from '@embedpdf/engine-core/runtime';

import type { AppFunctions, AppFunctionsInput } from './app-functions';
import type { ViewerSync } from './sync-connection';

/** How each page looks before its picture arrives, and around it. */
export interface ViewerPageSettings {
  /** The page before its picture arrives. */
  readonly background: string;
  /** The shadow under each page, as CSS `box-shadow`; `'none'` for none. */
  readonly shadow: string;
}

export interface ViewerSettings extends AppFunctions {
  /**
   * Who the user is, for every document opened without an `identity` of its own: the author of
   * the annotations they make, and whom `:self` and `:group` permissions are checked against.
   * Null for nobody in particular. With the cloud engine the document's token decides, and a
   * grant takes it as the visitor's answers to what the grant asks.
   */
  readonly identity: Identity | null;
  /**
   * What the user may do, as permissions, in every document opened without a `scope` of its
   * own. Null for everything. The local engine only; the cloud reads it from the token.
   */
  readonly scope: readonly string[] | null;
  /**
   * How annotation changes are tracked as records, in every document opened without a `sync`
   * of its own: an order (`'client'`, `'server'`), or the order with how the app connects each
   * open document (`clientSync()`, `serverSync()`). Null for none. A document's own `null`
   * opens it without sync. The local engine only.
   */
  readonly sync: ViewerSync;
  /**
   * What the names of new annotations start with, in every document opened without an
   * `annotationNamePrefix` of its own: one prefix per author, such as `dana:`. Null for none.
   * The local engine only.
   */
  readonly annotationNamePrefix: string | null;
  /** The color every part without a color of its own follows. */
  readonly accent: string;
  readonly page: ViewerPageSettings;
}

/** The viewer's settings when the app gives none; the colors are the theming page's defaults. */
export const VIEWER_DEFAULTS: ViewerSettings = Object.freeze({
  identity: null,
  scope: null,
  sync: null,
  annotationNamePrefix: null,
  openUri: null,
  saveFile: null,
  pickFile: null,
  alert: null,
  printer: null,
  fetch: null,
  accent: '#3858e9',
  page: Object.freeze({ background: '#ffffff', shadow: '0 6px 18px rgb(0 0 0 / 0.18)' }),
});

/**
 * An identity is one person, a sync is one order with one way to connect, and a printer is one
 * printer: a new one replaces the last instead of merging into it.
 */
export const VIEWER_WHOLE_SETTINGS = ['identity', 'sync', 'printer'] as const;

/** The viewer settings a framework's viewer takes as its props or config; each one is optional. */
export interface ViewerSettingsInput extends AppFunctionsInput {
  readonly identity?: Identity | null;
  readonly scope?: readonly string[] | null;
  readonly sync?: ViewerSync;
  readonly annotationNamePrefix?: string | null;
  readonly accent?: string;
  readonly page?: Partial<ViewerPageSettings>;
}

/**
 * The viewer's settings as a framework's viewer component gives them: a setting left out is its
 * default, and `page` fills in the side it leaves out. Every adapter's viewer starts the kernel
 * with this and passes it again when its props change.
 */
export function viewerSettingsOf({
  identity,
  scope,
  sync,
  annotationNamePrefix,
  openUri,
  saveFile,
  pickFile,
  alert,
  printer,
  fetch,
  accent,
  page,
}: ViewerSettingsInput): ViewerSettings {
  return {
    identity: identity ?? null,
    scope: scope ?? null,
    sync: sync ?? null,
    annotationNamePrefix: annotationNamePrefix ?? null,
    openUri: openUri ?? null,
    saveFile: saveFile ?? null,
    pickFile: pickFile ?? null,
    alert: alert ?? null,
    printer: printer ?? null,
    fetch: fetch ?? null,
    accent: accent ?? VIEWER_DEFAULTS.accent,
    page: { ...VIEWER_DEFAULTS.page, ...page },
  };
}
