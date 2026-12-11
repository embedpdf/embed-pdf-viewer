'use client';

import { AnnotateTool } from './annotate-tool';
import { ANNOTATE_COPY } from '../content';
import { SingleFileTool } from '../shared/single-file';

/** The annotation tool as its page shows it: one PDF in, then the viewer in its Annotate mode. */
export function AnnotatePageTool() {
  return (
    <SingleFileTool drop={ANNOTATE_COPY.drop} keepOpen={false}>
      {(file) => <AnnotateTool file={file} />}
    </SingleFileTool>
  );
}
