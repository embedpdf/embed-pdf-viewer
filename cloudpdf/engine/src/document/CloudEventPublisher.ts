import { SessionEventPublisher, type DocumentEventInit } from '@embedpdf/engine-core/runtime';

/** How many `opId`s a handle remembers having published: far more than any retry spans. */
const PUBLISHED_MEMORY = 4096;

/**
 * Publishes a handle's own writes, each once. A write asked again under its
 * `opId` gets the first answer from the server and changes nothing, so it
 * publishes nothing: the `opId`s published are remembered here.
 */
export class CloudEventPublisher extends SessionEventPublisher {
  /** Oldest first. */
  private readonly published = new Set<string>();

  override publishChange(
    opId: string,
    events: readonly DocumentEventInit[],
    undoOf?: string,
  ): void {
    if (this.published.has(opId)) return;
    this.published.add(opId);
    if (this.published.size > PUBLISHED_MEMORY) {
      this.published.delete(this.published.values().next().value!);
    }
    super.publishChange(opId, events, undoOf);
  }

  /**
   * Publish what one call of a signing did. The server tells a repeat by the
   * signing, not by its `opId`, which all calls of one signing may share: the
   * caller publishes only what its answer says was done.
   */
  publishSigning(opId: string, ...events: DocumentEventInit[]): void {
    super.publishChange(opId, events);
  }
}
