import { useState } from 'react';
import { DocumentGate, Viewer, openExternalUri } from '@embedpdf/react/runtime';
import type { OpenInput } from '@embedpdf/react/runtime';
import { Stage, stagePlugin } from '@embedpdf/react/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/react/render';
import { interactionPlugin } from '@embedpdf/react/interaction';
import { actionsPlugin } from '@embedpdf/react/actions';
import { LinkLayer, linkPlugin } from '@embedpdf/react/link';
import { localEngine } from '@embedpdf/engine';

import './ask-first.css';

const engine = localEngine();
// The actions plugin runs a link that names a viewer command, such as the footer's Next.
const plugins = [stagePlugin(), renderPlugin(), interactionPlugin(), actionsPlugin(), linkPlugin()];

// [!doc-source links]
const links = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
  return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

export default function App() {
  // The website the document wants to open, while the user decides.
  const [asking, setAsking] = useState<string | null>(null);

  return (
    <Viewer
      engine={engine}
      plugins={plugins}
      initialDocuments={[{ source: links }]}
      openUri={(uri) => setAsking(uri)}
    >
      <DocumentGate fallback={<p className="loading">Loading…</p>}>
        <p className="hint">Click a link to a website: your app asks before it opens.</p>
        <div className="pages">
          <Stage className="stage">
            {() => (
              <>
                <RenderLayer />
                <LinkLayer />
              </>
            )}
          </Stage>
          {asking && (
            <OpenPrompt
              uri={asking}
              onAnswer={(open) => {
                // The viewer's own way to open a website: a new tab.
                if (open) openExternalUri(asking);
                setAsking(null);
              }}
            />
          )}
        </div>
      </DocumentGate>
    </Viewer>
  );
}

function OpenPrompt({ uri, onAnswer }: { uri: string; onAnswer: (open: boolean) => void }) {
  return (
    <div className="prompt" role="alertdialog" aria-label="Open a website">
      <p className="prompt-text">
        This document wants to open <strong>{uri}</strong>.
      </p>
      <div className="prompt-actions">
        <button type="button" className="button" autoFocus onClick={() => onAnswer(false)}>
          Stay here
        </button>
        <button type="button" className="button primary" onClick={() => onAnswer(true)}>
          Open in a new tab
        </button>
      </div>
    </div>
  );
}
