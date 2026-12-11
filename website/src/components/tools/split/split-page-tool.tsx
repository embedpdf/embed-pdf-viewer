'use client';

import { SPLIT_COPY } from '../content';
import { SplitTool } from './split-tool';
import { SingleFileTool } from '../shared/single-file';

/** The split tool as its page shows it: one PDF in, then its pages with where to split them. */
export function SplitPageTool() {
  return (
    <SingleFileTool drop={SPLIT_COPY.drop}>
      {(file) =>
        file.doc && file.pageCount > 1 ? (
          <SplitTool file={{ ...file, doc: file.doc }} />
        ) : (
          <p className="text-ep-muted m-0 px-1 py-6 text-center font-sans text-[15px]">
            This PDF has one page, so there’s nothing to split. Choose a PDF with more pages.
          </p>
        )
      }
    </SingleFileTool>
  );
}
