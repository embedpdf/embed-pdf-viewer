/**
 * The default actions UI adapter — the origin×phase visibility matrix plus
 * the browser fallbacks, written once here so every framework binding
 * (react, angular, …) ships the same policy instead of forking it per
 * framework. Types are structural twins of `@embedpdf/plugin-actions`'
 * adapter contract (declared here so this package stays plugin-free, per
 * the layering law); assignability is checked where a binding installs it.
 * A binding installs it as the actions plugin's default, behind the app's own
 * handlers ({@link latestActionsUiHandlers}); the plugin then opens a URI
 * through the kernel's platform, not through this adapter.
 *
 * A URI goes through `sanitizeExternalUri` before anything opens it: a
 * refused one is dropped here, also when an embedder override is there to
 * open it, because an override may navigate the page or hand the address to
 * the operating system. Every other effect reaches an override with its
 * context attached, and the override decides for itself.
 *
 * The matrix, for the effects without an override:
 * - URIs open in a new tab (the dispatcher already policy-gated the node).
 * - Print: hover/lifecycle-origin requests never open the dialog; user
 *   requests fall back to `globalThis.print`. The `doc.print` authority
 *   gate is upstream in the plugin and not overridable.
 * - Alert: document-open nags (lifecycle origin, boot phase) never reach
 *   `window.alert` — the boot-nag gap, closed.
 * - goToPage: delegates to the binding-supplied navigator (the stage).
 */
import { sanitizeExternalUri } from './external-uri';

/** Structural twin of plugin-actions' `ActionOrigin`. */
export type ActionsUiOrigin = 'user' | 'hover' | 'lifecycle';

/** Structural twin of plugin-actions' `ActionUiContext`. */
export interface ActionsUiEffectContext {
  origin: ActionsUiOrigin;
  phase: 'boot' | 'user';
}

/** Structural twin of plugin-actions' `ActionUiAdapter`. */
export interface ActionsUiAdapterShape {
  openUri(uri: string, options: { isMap: boolean; origin: ActionsUiOrigin }): void;
  print(options?: ActionsUiEffectContext): void;
  alert?(message: string, options: ActionsUiEffectContext & { icon: number; title?: string }): void;
  goToPage?(pageIndex: number, options: ActionsUiEffectContext): void;
}

export interface DefaultActionsUiAdapterOptions {
  /**
   * Per-handler overrides. Pass a function for late binding (a binding's
   * mutable handlers ref) — it is consulted on every effect, so a fresh
   * closure never needs a reinstall.
   * @deprecated Install the app's handlers as an adapter of their own
   * (`setUiAdapter()`, with {@link latestActionsUiHandlers}), and this one as
   * the default. An app's setting then goes before the browser's default.
   */
  overrides?: Partial<ActionsUiAdapterShape> | (() => Partial<ActionsUiAdapterShape> | undefined);
  /** Navigation default for script `this.pageNum = n` requests. */
  goToPage?: (pageIndex: number) => void;
}

export const createDefaultActionsUiAdapter = (
  options: DefaultActionsUiAdapterOptions = {},
): ActionsUiAdapterShape => {
  const overridesOf = (): Partial<ActionsUiAdapterShape> | undefined =>
    typeof options.overrides === 'function' ? options.overrides() : options.overrides;
  return {
    openUri: (uri, options) => {
      const href = sanitizeExternalUri(uri);
      if (!href) return;
      const current = overridesOf();
      if (current?.openUri) current.openUri(href, options);
      else if (typeof window !== 'undefined') window.open(href, '_blank', 'noopener,noreferrer');
    },
    print: (options) => {
      const current = overridesOf();
      if (current?.print) current.print(options);
      else if (options && options.origin !== 'user') {
        // Hover/lifecycle scripts never open the print dialog by default.
      } else if (typeof globalThis.print === 'function') globalThis.print();
    },
    alert: (message, options) => {
      const current = overridesOf();
      if (current?.alert) current.alert(message, options);
      else if (options.origin === 'lifecycle' || options.phase === 'boot') {
        // Document-open nags (Adobe version checks, lifecycle scripts)
        // never alert by default — the boot-nag gap, closed.
      } else if (typeof globalThis.alert === 'function') globalThis.alert(message);
    },
    goToPage: (pageIndex, effectContext) => {
      const current = overridesOf();
      if (current?.goToPage) current.goToPage(pageIndex, effectContext);
      else options.goToPage?.(pageIndex);
    },
  };
};

/**
 * An app's handlers as an adapter that reads them at each call, so a hook whose handlers are new
 * at every render installs once. A handler the app doesn't give now is missing from it too, so
 * the actions plugin goes on to the app's settings and the browser's defaults.
 */
export function latestActionsUiHandlers(
  handlersOf: () => Partial<ActionsUiAdapterShape> | undefined,
): Partial<ActionsUiAdapterShape> {
  return {
    get openUri(): ActionsUiAdapterShape['openUri'] | undefined {
      const handlers = handlersOf();
      return handlers?.openUri && ((uri, options) => handlers.openUri!(uri, options));
    },
    get print(): ActionsUiAdapterShape['print'] | undefined {
      const handlers = handlersOf();
      return handlers?.print && ((options) => handlers.print!(options));
    },
    get alert(): ActionsUiAdapterShape['alert'] {
      const handlers = handlersOf();
      return handlers?.alert && ((message, options) => handlers.alert!(message, options));
    },
    get goToPage(): ActionsUiAdapterShape['goToPage'] {
      const handlers = handlersOf();
      return handlers?.goToPage && ((pageIndex, options) => handlers.goToPage!(pageIndex, options));
    },
  };
}
