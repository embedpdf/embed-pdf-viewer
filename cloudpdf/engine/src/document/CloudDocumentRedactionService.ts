import {
  opIdOf,
  AbortablePromise,
  EngineError,
  EngineErrorCode,
  type DocumentRedactionService,
  type RedactionApplyResult,
  type RedactionApplyScope,
  type SessionEventPublisher,
  type WriteOptions,
} from '@embedpdf/engine-core/runtime';
import { RedactionApplyResultSchema, wirePaths } from '@embedpdf/engine-core/wire';

import type { ManifestAccessor } from './CloudDocumentHandle';
import type { CloudWrites } from './CloudWrites';
import type { HttpClient } from '../transport/HttpClient';

/**
 * Cloud-side redaction apply. Mirrors `LocalDocumentRedactionService` over
 * HTTP (POST /redactions/apply); the server enforces the capability gate
 * (`doc.pages.modify` + `doc.annotate.modify` + `doc.redact`) and persists
 * the rewritten layer artifact. See `DocumentRedactionService` for the
 * two-stage model and the layer trust boundary — an apply rewrites this
 * layer's bytes; the immutable base keeps the original.
 */
export class CloudDocumentRedactionService implements DocumentRedactionService {
  constructor(
    private readonly http: HttpClient,
    private readonly docId: string,
    private readonly layerName: string,
    private readonly isClosed: () => boolean,
    private readonly manifest: ManifestAccessor,
    private readonly publisher: SessionEventPublisher,
    private readonly writes: CloudWrites,
  ) {}

  apply(
    scope: RedactionApplyScope,
    options?: WriteOptions,
  ): AbortablePromise<RedactionApplyResult> {
    if (this.isClosed()) {
      return AbortablePromise.rejectReason(
        new EngineError(EngineErrorCode.DocNotOpen, `document ${this.docId} is closed`),
      );
    }
    return AbortablePromise.run<RedactionApplyResult>(async (signal) => {
      const opId = opIdOf(options);
      const request = { kind: 'redaction.apply', scope };
      return this.writes.run(opId, signal, request, async (write, { scope }) => {
        const result = await write.send((sent) =>
          this.http.postJson(
            wirePaths.layerRedactionsApply(this.docId, this.layerName),
            scope,
            (raw) => RedactionApplyResultSchema.parse(raw),
            signal,
            sent,
          ),
        );
        // Nothing applied comes back without a cache delta: no artifact, no
        // coherence bump, no event.
        if (result.meta.cacheDelta === null) return result;
        // Redaction-apply rewrites content and consumes the marks, so both
        // planes flip.
        this.manifest.apply(result.meta, ['content', 'annotations', 'forms']);
        this.publisher.publishWrite(opId, {
          type: 'redaction.applied',
          ...result,
        });
        return result;
      });
    });
  }
}
