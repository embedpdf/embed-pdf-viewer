import {
  Attachment01Icon,
  Bookmark02Icon,
  FileEditIcon,
  Files02Icon,
  HighlighterIcon,
  LayoutGridIcon,
  Scissor01Icon,
  ViewOffSlashIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';

import type { ToolSlug } from './content';

const ICONS = {
  'pdf-merge': Files02Icon,
  'pdf-split': Scissor01Icon,
  'pdf-organize': LayoutGridIcon,
  'pdf-annotate': HighlighterIcon,
  'pdf-redact': ViewOffSlashIcon,
  'pdf-metadata-editor': FileEditIcon,
  'pdf-outline-editor': Bookmark02Icon,
  'pdf-attachment-editor': Attachment01Icon,
} satisfies Record<ToolSlug, unknown>;

/** A tool's icon, wherever the tool is listed: its cards, the header's Tools menu. */
export function ToolIcon({ slug, size = 22 }: { slug: ToolSlug; size?: number }) {
  return <HugeiconsIcon icon={ICONS[slug]} size={size} strokeWidth={2} />;
}
