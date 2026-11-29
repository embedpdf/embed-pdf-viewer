import type { EngineError } from '@embedpdf/engine-core/runtime';
import {
  BUTTON_IMAGE_AND_LAYOUT_SINCE,
  FIELD_PLACEHOLDER_SINCE,
  FIELD_PURPOSE_AND_FORMAT_SINCE,
} from '@embedpdf/engine-core/wire';

import { serverLacks } from '../transport/serverVersion';

/**
 * A field write that can name a purpose, a format, a placeholder or
 * whether a push button takes an image: a draft, a patch, or what an op
 * expects.
 */
export type FieldWrite =
  | {
      readonly purpose?: unknown;
      readonly format?: unknown;
      readonly placeholder?: unknown;
      readonly takesImage?: unknown;
    }
  | undefined;

/** The facts a field write can name that an older server lacks, each with the version it arrived in. */
const FIELD_FACTS = [
  ['purpose', FIELD_PURPOSE_AND_FORMAT_SINCE],
  ['format', FIELD_PURPOSE_AND_FORMAT_SINCE],
  ['placeholder', FIELD_PLACEHOLDER_SINCE],
  ['takesImage', BUTTON_IMAGE_AND_LAYOUT_SINCE],
] as const;

/**
 * The refusal of a field write that names a `purpose`, a `format`, a
 * `placeholder` or `takesImage` when the server is older than it
 * ({@link FIELD_PURPOSE_AND_FORMAT_SINCE}, {@link FIELD_PLACEHOLDER_SINCE},
 * {@link BUTTON_IMAGE_AND_LAYOUT_SINCE}), or `null` when it can go out. An
 * older server's request schema refuses a member it doesn't know, `null`
 * and `false` too, so naming one at all is what counts. `serverVersion` is
 * what the server last said it is, `null` before it said so.
 */
export function fieldFactsTheServerLacks(
  serverVersion: string | null,
  ...writes: readonly FieldWrite[]
): EngineError | null {
  for (const write of writes) {
    for (const [fact, since] of FIELD_FACTS) {
      if (write?.[fact] === undefined) continue;
      const lacking = serverLacks(serverVersion, `a field's ${fact}`, since, { field: fact });
      if (lacking) return lacking;
    }
  }
  return null;
}

/** A bundle already checked, as far as these checks read it: its rows as they stand. */
interface BundleOfFields {
  readonly fields: readonly {
    readonly data: {
      readonly purpose?: unknown;
      readonly placeholder?: unknown;
      readonly takesImage?: unknown;
    };
  }[];
}

/**
 * The refusal of an import whose bundle holds a field with a purpose when
 * the server is older than purposes, or `null` when it can go out. `bundle`
 * is one already checked: its rows are read as they stand. Such a
 * server takes the bundle, makes the field without its purpose and lists
 * nothing as left out, so the purpose would be lost unseen. A format needs
 * no such check: an older server reads it from the field's scripts, and
 * lists them among what it left out when it may not write them.
 */
export function bundlePurposeTheServerLacks(
  serverVersion: string | null,
  bundle: BundleOfFields,
): EngineError | null {
  return bundleFactTheServerLacks(serverVersion, bundle, 'purpose', FIELD_PURPOSE_AND_FORMAT_SINCE);
}

/**
 * The refusal of an import whose bundle holds a field with a placeholder
 * when the server is older than placeholders, or `null` when it can go out.
 * As with a purpose ({@link bundlePurposeTheServerLacks}), such a server
 * makes the field without it and lists nothing as left out, so the
 * placeholder would be lost unseen.
 */
export function bundlePlaceholderTheServerLacks(
  serverVersion: string | null,
  bundle: BundleOfFields,
): EngineError | null {
  return bundleFactTheServerLacks(serverVersion, bundle, 'placeholder', FIELD_PLACEHOLDER_SINCE);
}

/**
 * The refusal of an import whose bundle holds an image field (a push button
 * with `takesImage`) when the server is older than the fact, or `null` when
 * it can go out. Such a server knows the field only by its widgets' press
 * script, which it writes with `doc.forms.script` and lists as left out
 * without it, so the field would arrive as a button that takes no image. A
 * push button that takes none is what any server makes, so it goes out.
 */
export function bundleTakesImageTheServerLacks(
  serverVersion: string | null,
  bundle: BundleOfFields,
): EngineError | null {
  return bundleFactTheServerLacks(
    serverVersion,
    bundle,
    'takesImage',
    BUTTON_IMAGE_AND_LAYOUT_SINCE,
  );
}

/**
 * The refusal of a bundle with a field that holds `fact` on its way to a
 * server older than `since`. A field holds a fact it names with a value: no
 * `null`, and for a yes or no, no `false`.
 */
function bundleFactTheServerLacks(
  serverVersion: string | null,
  bundle: BundleOfFields,
  fact: 'purpose' | 'placeholder' | 'takesImage',
  since: string,
): EngineError | null {
  const named = bundle.fields.some(
    ({ data }) => data[fact] !== undefined && data[fact] !== null && data[fact] !== false,
  );
  if (!named) return null;
  return serverLacks(serverVersion, `a field's ${fact}`, since, { field: fact });
}

/** A widget write that can name a layout: a placement, a patch, or what an op expects. */
export type WidgetWrite = { readonly layout?: unknown } | undefined;

/**
 * The refusal of a widget write that names a `layout` when the server is
 * older than it ({@link BUTTON_IMAGE_AND_LAYOUT_SINCE}), or `null` when it can
 * go out. An older server's request schema refuses a member it doesn't
 * know, so naming one at all is what counts, `'caption'` too.
 * `serverVersion` is what the server last said it is, `null` before it said
 * so.
 */
export function widgetLayoutTheServerLacks(
  serverVersion: string | null,
  ...writes: readonly WidgetWrite[]
): EngineError | null {
  if (!writes.some((write) => write?.layout !== undefined)) return null;
  return serverLacks(serverVersion, "a widget's layout", BUTTON_IMAGE_AND_LAYOUT_SINCE, {
    field: 'layout',
  });
}

/**
 * The refusal of an import whose bundle holds a push button that shows an
 * image when the server is older than button images, or `null` when it can
 * go out: a widget that names one (`resources.image`), or whose layout is
 * another than `'caption'`. Such a server makes the button with its caption
 * alone, and refuses a widget that names an image, so either would be lost
 * or refuse the bundle. `bundle` is one already checked: its rows are read
 * as they stand. A row of `'caption'`, or of no layout, is what any server
 * makes, so it goes out.
 */
export function bundleImageTheServerLacks(
  serverVersion: string | null,
  bundle: {
    readonly widgets: readonly {
      readonly data: { readonly layout?: unknown };
      readonly resources?: Readonly<Record<string, unknown>>;
    }[];
  },
): EngineError | null {
  const shows = bundle.widgets.some(
    ({ data, resources }) =>
      resources?.image !== undefined ||
      (data.layout !== undefined && data.layout !== null && data.layout !== 'caption'),
  );
  if (!shows) return null;
  return serverLacks(serverVersion, "a push button's image", BUTTON_IMAGE_AND_LAYOUT_SINCE, {
    field: 'layout',
  });
}
