/**
 * What an embedder may set about the engine host itself, wherever it runs (a worker, or this
 * thread): how much it keeps in memory between jobs, and the colours it draws pages in. This
 * module holds only the option types and their mapping onto the host's own options, so the
 * main thread of a page whose engine runs in a worker imports nothing of the host.
 */

/**
 * How much the engine keeps in its memory between jobs, so that the next job
 * on the same page is fast. Its WebAssembly memory grows to hold it and is
 * never given back while the engine lives, so on documents of thousands of
 * pages these set how large it gets.
 */
export interface EngineMemoryOptions {
  /** Bytes of parsed pages kept between jobs. Default: 384 MB; 0 keeps none. */
  parsedPagesBytes?: number;
  /** Bytes of decoded images kept between jobs that write nothing. Default: 128 MB; 0 keeps none. */
  decodedImagesBytes?: number;
}

/**
 * The colours pages are drawn in for the screen, for a dark or a tinted theme: every pixel's
 * lightness is mapped between `foreground` (what black becomes) and `background` (what white
 * becomes), each `[red, green, blue]` from 0 to 255. The page's pictures are left exactly as
 * they are, and a print picture is never recoloured.
 */
export interface EnginePageColors {
  readonly background: readonly [number, number, number];
  readonly foreground: readonly [number, number, number];
}

/** The engine host's settings an embedder gives with the engine. */
export interface EngineHostSettings {
  memory?: EngineMemoryOptions;
  pageColors?: EnginePageColors;
}

/** The engine host's own options for those settings; one left out keeps the host's default. */
export function hostOptionsOf(settings: EngineHostSettings | undefined): {
  parsedPageBudgetBytes?: number;
  decodedImageBudgetBytes?: number;
  pageColors?: EnginePageColors;
} {
  const memory = settings?.memory;
  return {
    ...(memory?.parsedPagesBytes !== undefined
      ? { parsedPageBudgetBytes: memory.parsedPagesBytes }
      : {}),
    ...(memory?.decodedImagesBytes !== undefined
      ? { decodedImageBudgetBytes: memory.decodedImagesBytes }
      : {}),
    ...(settings?.pageColors ? { pageColors: settings.pageColors } : {}),
  };
}
