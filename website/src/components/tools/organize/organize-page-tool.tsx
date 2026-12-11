'use client';

import { ORGANIZE_COPY } from '../content';
import { OrganizeTool } from './organize-tool';
import { SingleFileTool } from '../shared/single-file';

/** The organize tool as its page shows it: one PDF in, then its pages to arrange. */
export function OrganizePageTool() {
  return (
    <SingleFileTool drop={ORGANIZE_COPY.drop}>
      {(file) => file.doc && <OrganizeTool file={{ ...file, doc: file.doc }} />}
    </SingleFileTool>
  );
}
