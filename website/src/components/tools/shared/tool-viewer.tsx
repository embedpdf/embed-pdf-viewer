'use client';

import type { LocalEngine } from '@embedpdf/engine';
import { PDFViewer, type Viewer } from '@embedpdf/viewer-react';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';

import { toolEngine } from './engine';

type ViewerStrings = ComponentProps<typeof PDFViewer>['strings'];
type ViewerFeatures = NonNullable<ComponentProps<typeof PDFViewer>['features']>;
type ViewerPlugins = ComponentProps<typeof PDFViewer>['plugins'];

/**
 * A file can ask to open somewhere of its own: a page, or a zoom such as 100% (an open
 * destination, or a GoTo in its /OpenAction). A tool shows every file the same way, the first
 * page at the viewer's own zoom, so the file's opening actions don't run.
 */
const PLUGINS: ViewerPlugins = { actions: { openSequence: 'off' } };

/** Open `panel` once the document is: the panels belong to an open document, and the viewer is ready before the file is. */
function openPanel(viewer: Viewer, panel: string) {
  const stop = viewer.watch(
    () => viewer.tryGet('shell'),
    (shell) => {
      if (!shell) return;
      shell.open(panel);
      stop();
    },
  );
}

/**
 * A file in the EmbedPDF viewer, for the tools whose work is the viewer's: `panel` open, the
 * features the tool doesn't need turned off, the file's opening actions off, and the viewer's
 * words changed where the tool says it differently. The viewer borrows the tools' engine, or the one `loadEngine` gives. Its own
 * Download is always off: the tool's button keeps the file's name, and `onViewer` hands it the
 * viewer to download from.
 */
export function ToolViewer({
  name,
  bytes,
  password,
  features,
  panel,
  strings,
  loadEngine = toolEngine,
  onViewer,
}: {
  name: string;
  bytes: Uint8Array;
  password?: string;
  features: ViewerFeatures;
  panel?: string;
  strings?: ViewerStrings;
  loadEngine?: () => Promise<LocalEngine>;
  onViewer: (viewer: Viewer) => void;
}) {
  // The tool already started the tools' engine, so that resolves at once.
  const [engine, setEngine] = useState<LocalEngine | null>(null);
  useEffect(() => {
    void loadEngine().then(setEngine);
  }, [loadEngine]);
  const documents = useMemo(
    () => [
      {
        src: new File([bytes as BlobPart], name, { type: 'application/pdf' }),
        name,
        ...(password ? { password } : {}),
      },
    ],
    [bytes, name, password],
  );
  const toolFeatures = useMemo(
    () => ({
      ...features,
      'documents.download': false,
      'documents.open': false,
      'documents.tabs': false,
    }),
    [features],
  );
  if (!engine) return null;
  return (
    <PDFViewer
      documents={documents}
      engine={engine}
      theme="light"
      features={toolFeatures}
      plugins={PLUGINS}
      strings={strings}
      onReady={(viewer) => {
        if (panel) openPanel(viewer, panel);
        onViewer(viewer);
      }}
      style={{ display: 'block', height: '100%', width: '100%' }}
    />
  );
}
