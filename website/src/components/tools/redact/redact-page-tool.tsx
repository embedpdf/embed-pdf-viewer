'use client';

import { REDACT_COPY } from '../content';
import { RedactTool } from './redact-tool';
import { SingleFileTool } from '../shared/single-file';

/** The redaction tool as its page shows it: one PDF in, then the viewer in its Redact mode. */
export function RedactPageTool() {
  return (
    <SingleFileTool drop={REDACT_COPY.drop} keepOpen={false}>
      {(file) => <RedactTool file={file} />}
    </SingleFileTool>
  );
}
