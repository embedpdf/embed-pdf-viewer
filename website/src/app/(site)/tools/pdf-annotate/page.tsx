import type { Metadata } from 'next';

import { AnnotatePageTool } from '@/components/tools/annotate/annotate-page-tool';
import { ANNOTATE_COPY } from '@/components/tools/content';
import { ToolPage } from '@/components/tools/shared/tool-page';

export const metadata: Metadata = {
  title: ANNOTATE_COPY.metaTitle,
  description: ANNOTATE_COPY.metaDescription,
  alternates: { canonical: '/tools/pdf-annotate' },
};

export default function PdfAnnotatePage() {
  return (
    <ToolPage copy={ANNOTATE_COPY}>
      <AnnotatePageTool />
    </ToolPage>
  );
}
