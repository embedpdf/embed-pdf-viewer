import type { Metadata } from 'next';

import { ORGANIZE_COPY } from '@/components/tools/content';
import { OrganizePageTool } from '@/components/tools/organize/organize-page-tool';
import { ToolPage } from '@/components/tools/shared/tool-page';

export const metadata: Metadata = {
  title: ORGANIZE_COPY.metaTitle,
  description: ORGANIZE_COPY.metaDescription,
  alternates: { canonical: '/tools/pdf-organize' },
};

export default function PdfOrganizePage() {
  return (
    <ToolPage copy={ORGANIZE_COPY}>
      <OrganizePageTool />
    </ToolPage>
  );
}
