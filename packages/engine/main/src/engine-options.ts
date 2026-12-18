/**
 * What an embedder may set about the engine host itself, wherever it runs (a worker, or this
 * thread): how much it keeps in memory between jobs. This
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

/** The engine host's settings an embedder gives with the engine. */
export interface EngineHostSettings {
  memory?: EngineMemoryOptions;
}

/** The engine host's own options for those settings; one left out keeps the host's default. */
export function hostOptionsOf(settings: EngineHostSettings | undefined): {
  parsedPageBudgetBytes?: number;
  decodedImageBudgetBytes?: number;
} {
  const memory = settings?.memory;
  return {
    ...(memory?.parsedPagesBytes !== undefined
      ? { parsedPageBudgetBytes: memory.parsedPagesBytes }
      : {}),
    ...(memory?.decodedImagesBytes !== undefined
      ? { decodedImageBudgetBytes: memory.decodedImagesBytes }
      : {}),
  };
}
