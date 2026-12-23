/**
 * The viewer's root element, and the layout resolved on it.
 *
 * One ResizeObserver on the root measures the viewer (its width, and from it
 * the size), a media query says whether the main pointer is a finger, and the
 * language gives the direction: together the env, and the `layout` function
 * runs again whenever it changes. The config's `size` and `touch`, when they
 * name one, take the place of the measured size and the media query. The
 * direction is the root's `dir`, so the
 * viewer reads its own language's way whatever the page around it does. A
 * finger as the main pointer marks the root `data-touch` (every button and
 * menu row is then 44 px tall, styles.css), and the root keeps clear of the
 * notch and the home bar on the edges of the screen it reaches. Under
 * the root, the bars leave out the tab of a mode whose bars show nothing and
 * the button of a menu that shows nothing; an open mode whose tab goes falls
 * back to View; a bar with a new mode gets its `mode:<mode>` command, each
 * panel its `panel:<id>` and the root Full Screen (`view:fullscreen`), with a
 * command of yours of the same id merged over it; and each problem with the
 * layout is logged once. The root takes focus on
 * a press anywhere in the viewer that lands on nothing focusable (the pages),
 * so the viewer's keys reach it from there.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  VIEW_MODE_COMMAND,
  compileBar,
  menuOf,
  modeCommandOf,
  modesOf,
  omittedCommandsOf,
  resolveLayout,
  sizeOf,
  validateLayout,
  type BarSchema,
  type Layout,
  type LayoutData,
  type LayoutEnv,
  type MenuSection,
  type ViewerSize,
} from '@embedpdf/core-ui';
import { useCommands } from '@embedpdf/react/commands';
import { useI18nState } from '@embedpdf/react/i18n';
import {
  useDocumentId,
  useKernelValue,
  useOptionalCapability,
  useOptionalSelector,
} from '@embedpdf/react/runtime';
import { ShellToken } from '@embedpdf/react/shell';
import { observeWidth } from '@embedpdf/web';
import { defaultLayout } from './config/chrome';
import { fullscreenCommandOf } from './config/fullscreen';
import {
  modeCommandsFor,
  modeSpecsOf,
  openModeSurfaceOf,
  sameModeSpecs,
  type ModeSpec,
} from './config/modes';
import { panelCommandsFor, samePanels } from './config/panels';
import {
  DEFAULT_ENV,
  ResolvedLayoutProvider,
  stripOf,
  useEnvOptions,
  useLayoutOption,
  useViewerCommands,
  type ResolvedLayout,
} from './config-context';
import { useScreenEdges } from './ui/compact';
import { fullscreenTargetOf, useFullscreen } from './ui/fullscreen';
import { safeAreaPaddingOf } from './ui/screen-edges';
import { useKeyboardHold } from './ui/use-keyboard-hold';
import { FOCUS_ROOT_ATTRIBUTE } from './ui/viewer-layer';

const COARSE_POINTER = '(pointer: coarse)';

const isCoarsePointer = (): boolean =>
  typeof matchMedia === 'function' && matchMedia(COARSE_POINTER).matches;

const sameStrings = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value, i) => value === right[i]);

/** `value`, or the last one when it equals that one: a value that stays the same object while equal. */
function useEqualValue<T>(value: T, isEqual: (left: T, right: T) => boolean): T {
  const last = useRef(value);
  if (last.current !== value && !isEqual(last.current, value)) last.current = value;
  return last.current;
}

const SIZES: readonly unknown[] = ['compact', 'medium', 'expanded'] satisfies ViewerSize[];

/** What the env takes from the config: a size and a touch it says, or `null` for what's measured. */
interface EnvChoice {
  readonly size: ViewerSize | null;
  readonly touch: boolean | null;
  /** What in the options isn't one of their values, which then measure. */
  readonly problems: readonly string[];
}

/** The config's `size` and `touch` read: `'auto'` (or nothing) measures, as anything else does. */
export function envChoiceOf(size: unknown, touch: unknown): EnvChoice {
  const problems: string[] = [];
  const auto = (value: unknown) => value === undefined || value === 'auto';
  if (!auto(size) && !SIZES.includes(size))
    problems.push(
      `size: ${JSON.stringify(size)} is not auto, compact, medium or expanded; the viewer measures its width`,
    );
  if (!auto(touch) && typeof touch !== 'boolean')
    problems.push(
      `touch: ${JSON.stringify(touch)} is not auto, true or false; the viewer asks the browser`,
    );
  return {
    size: SIZES.includes(size) ? (size as ViewerSize) : null,
    touch: typeof touch === 'boolean' ? touch : null,
    problems,
  };
}

/**
 * The env of the element `root` points at: measured before the first paint, then on every
 * change, with what `choice` says in place of what's measured. `null` for the first render,
 * before there is anything to measure.
 */
function useMeasuredEnv(root: RefObject<HTMLElement | null>, choice: EnvChoice): LayoutEnv | null {
  const dir = useI18nState((state) => state.direction);
  const [width, setWidth] = useState<number | null>(null);
  const [coarse, setCoarse] = useState(isCoarsePointer);
  useLayoutEffect(() => {
    const element = root.current;
    return element
      ? observeWidth(element, (measured) => setWidth(Math.round(measured)))
      : undefined;
  }, [root]);
  const asks = choice.touch === null;
  useEffect(() => {
    if (!asks || typeof matchMedia !== 'function') return undefined;
    const query = matchMedia(COARSE_POINTER);
    const update = () => setCoarse(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [asks]);
  const size = choice.size;
  const touch = choice.touch ?? coarse;
  return useMemo(
    () => (width === null ? null : { size: size ?? sizeOf(width), width, touch, dir }),
    [width, size, touch, dir],
  );
}

/**
 * The viewer's root: a `<div>` the layout is measured on, providing the resolved layout to
 * everything inside it. Its children render once per change of their own, not per resize.
 * `rootRef`, when given, is set to the root.
 */
export function LayoutRoot({
  className,
  rootRef,
  children,
}: {
  className?: string;
  rootRef?: RefObject<HTMLDivElement>;
  children: ReactNode;
}) {
  const ownRoot = useRef<HTMLDivElement>(null);
  const root = rootRef ?? ownRoot;
  // Read once, as the config is.
  const options = useEnvOptions();
  const [choice] = useState(() => envChoiceOf(options.size, options.touch));
  useEffect(() => {
    for (const problem of choice.problems) console.warn(`[embedpdf] ${problem}`);
  }, [choice]);
  const measured = useMeasuredEnv(root, choice);
  // The first render, before the root is measured, lays out as a wide viewer; the measured
  // env replaces it before the browser paints.
  const env = measured ?? DEFAULT_ENV;
  const option = useLayoutOption();
  const layout = useMemo(() => resolveLayout(option, defaultLayout, env), [option, env]);
  const data = layout.toJSON();

  const commands = useCommands();
  const documentId = useDocumentId() ?? undefined;
  const omitted = useKernelValue(
    () =>
      omittedCommandsOf(
        data,
        (id) => commands.resolveCommand(id, documentId),
        (id) => commands.getCommand(id),
      ),
    sameStrings,
  );

  // A bar keeps its object while it stays the same, so a resize that changes nothing in it
  // doesn't make its toolbar start over.
  const compiled = useRef(new Map<string, { readonly key: string; readonly value: unknown }>());
  const resolved = useMemo<ResolvedLayout>(() => {
    const stable = <T,>(name: string, value: T): T => {
      const key = JSON.stringify(value);
      const previous = compiled.current.get(name);
      if (previous?.key === key) return previous.value as T;
      compiled.current.set(name, { key, value });
      return value;
    };
    const omit = new Set(omitted);
    const bars = new Map<string, BarSchema>();
    for (const id of Object.keys(data.bars ?? {}))
      bars.set(id, stable(`bar:${id}`, compileBar(data, id, { omit })!));
    const bar = (id: string) => bars.get(id) ?? null;
    const strips = {
      selection: stable('strip:selection', stripOf(data, 'selection', bar)),
      annotation: stable('strip:annotation', stripOf(data, 'annotation', bar)),
      snapshot: stable('strip:snapshot', stripOf(data, 'snapshot', bar)),
    };
    const menus = new Map<string, readonly MenuSection[]>();
    for (const id of Object.keys(data.menus ?? {}))
      menus.set(id, stable(`menu:${id}`, menuOf(data, id)!));
    return {
      data,
      env,
      bar,
      strip: (target) => strips[target],
      menu: (id) => menus.get(id) ?? null,
    };
  }, [data, env, omitted]);

  // The tabs on show: a mode's tab goes when its bars show nothing, and when its own command is
  // hidden (turned off with its feature, or not allowed).
  const tabs = useKernelValue(
    () =>
      modesOf(data)
        .map(modeCommandOf)
        .filter(
          (id) =>
            !omitted.includes(id) && commands.resolveCommand(id, documentId)?.visible === true,
        ),
    sameStrings,
  );

  useModeCommands(useEqualValue(modeSpecsOf(data), sameModeSpecs));
  usePanelCommands(useEqualValue(data.panels, samePanels));
  useModeFallback(tabs);
  useLayoutWarnings(measured === null ? null : layout);

  const edges = useScreenEdges(root);
  useKeyboardHold(root);
  useFullscreenCommand(root, edges.top && edges.right && edges.bottom && edges.left);
  return (
    <div
      ref={root}
      // Focusable but not a Tab stop: a press on the pages gives the viewer focus.
      tabIndex={-1}
      {...{ [FOCUS_ROOT_ATTRIBUTE]: '' }}
      dir={env.dir}
      data-touch={env.touch ? '' : undefined}
      className={className}
      style={safeAreaPaddingOf(edges)}
    >
      <ResolvedLayoutProvider value={resolved}>{children}</ResolvedLayoutProvider>
    </div>
  );
}

/**
 * Registers a command for each mode that has none, for as long as the layout has the mode, with
 * a command of yours of the same id merged over it.
 */
function useModeCommands(specs: readonly ModeSpec[]): void {
  const commands = useCommands();
  const yours = useViewerCommands();
  // Before paint, so a new mode's tab is there in the first frame.
  useLayoutEffect(() => {
    const definitions = modeCommandsFor(
      specs,
      (id) => commands.hasCommand(id) && !yours.isYours(id),
    ).map(yours.over);
    return definitions.length > 0
      ? commands.registerCommands(definitions, { replace: true })
      : undefined;
  }, [commands, specs, yours]);
}

/**
 * Registers a `panel:<id>` command for each panel that has none, for as long as the layout has
 * the panel, with a command of yours of the same id merged over it; a panel whose title or icon
 * changes gets its command again.
 */
function usePanelCommands(panels: LayoutData['panels']): void {
  const commands = useCommands();
  const yours = useViewerCommands();
  // Before paint, so a panel's button is there in the first frame.
  useLayoutEffect(() => {
    const definitions = panelCommandsFor(
      panels,
      (id) => commands.hasCommand(id) && !yours.isYours(id),
    ).map(yours.over);
    return definitions.length > 0
      ? commands.registerCommands(definitions, { replace: true })
      : undefined;
  }, [commands, panels, yours]);
}

/**
 * Registers Full Screen for the viewer's box, with a command of yours of the same id merged over
 * it, and again as the box starts or stops filling the screen. `coversWindow` says the root
 * covers the window already.
 */
function useFullscreenCommand(root: RefObject<HTMLElement | null>, coversWindow: boolean): void {
  const commands = useCommands();
  const yours = useViewerCommands();
  const fullscreen = useFullscreen(root);
  // Before paint, like a panel's button.
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    const command = fullscreenCommandOf(fullscreenTargetOf(element), fullscreen, coversWindow);
    return commands.registerCommands([yours.over(command)], { replace: true });
  }, [commands, yours, root, fullscreen, coversWindow]);
}

/** Back to View when the open mode has no tab: its bars show nothing, or the layout lost it. */
function useModeFallback(tabs: readonly string[]): void {
  const commands = useCommands();
  const shell = useOptionalCapability(ShellToken);
  const openMode = useOptionalSelector(ShellToken, openModeSurfaceOf, null);
  useEffect(() => {
    if (openMode === null || tabs.includes(openMode)) return;
    shell?.close(openMode);
    commands.execute(VIEW_MODE_COMMAND).catch(() => {});
  }, [commands, shell, openMode, tabs]);
}

/**
 * Logs each problem with the layout once, with the closest id that exists; `null` while there is
 * no measured layout to check. The viewer still starts.
 */
function useLayoutWarnings(layout: Layout | null): void {
  const commands = useCommands();
  const logged = useRef(new Set<string>());
  useEffect(() => {
    if (layout === null) return;
    // The bundle a page loads from a CDN has no development mode, so this always runs: a typo
    // that quietly loses a button costs more than a console line.
    const problems = validateLayout(layout, {
      commands: commands.listCommandIds(),
      hasCommand: (id) => commands.hasCommand(id),
    });
    for (const problem of problems) {
      if (logged.current.has(problem)) continue;
      logged.current.add(problem);
      console.warn(`[embedpdf] layout: ${problem}`);
    }
  }, [commands, layout]);
}
