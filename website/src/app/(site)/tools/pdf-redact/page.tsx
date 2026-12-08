import type { Metadata } from 'next';

import { REDACT_COPY } from '@/components/tools/content';
import { RedactPageTool } from '@/components/tools/redact/redact-page-tool';
import { ToolPage } from '@/components/tools/shared/tool-page';

export const metadata: Metadata = {
  title: REDACT_COPY.metaTitle,
  description: REDACT_COPY.metaDescription,
  alternates: { canonical: '/tools/pdf-redact' },
};

export default function PdfRedactPage() {
  return (
    <ToolPage copy={REDACT_COPY}>
      <RedactPageTool />
    </ToolPage>
  );
}
