import type { Metadata } from 'next';

import { SPLIT_COPY } from '@/components/tools/content';
import { ToolPage } from '@/components/tools/shared/tool-page';
import { SplitPageTool } from '@/components/tools/split/split-page-tool';

export const metadata: Metadata = {
  title: SPLIT_COPY.metaTitle,
  description: SPLIT_COPY.metaDescription,
  alternates: { canonical: '/tools/pdf-split' },
};

export default function PdfSplitPage() {
  return (
    <ToolPage copy={SPLIT_COPY}>
      <SplitPageTool />
    </ToolPage>
  );
}
