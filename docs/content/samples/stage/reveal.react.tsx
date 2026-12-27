import { useEffect, useState } from 'react';
import { Viewer, DocumentGate } from '@embedpdf/react/runtime';
import type { OpenInput } from '@embedpdf/react/runtime';
import { Stage, stagePlugin, useStage } from '@embedpdf/react/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/react/render';
import { localEngine } from '@embedpdf/engine';

import './reveal.css';

const engine = localEngine();
const plugins = [stagePlugin(), renderPlugin()];

// [!doc-source welcome]
const welcome = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/welcome.pdf');
  return { kind: 'bytes', id: 'welcome', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// Three facts, each with the passage it comes from: a page index and a box in
// page coordinates (points from the page's top-left).
const SPOTS = [
  { label: "John Warnock's idea", page: 1, rect: { x: 40, y: 482, width: 262, height: 130 } },
  { label: 'Launched in 1993', page: 2, rect: { x: 40, y: 307, width: 532, height: 67 } },
  { label: 'Used everywhere', page: 3, rect: { x: 40, y: 630, width: 532, height: 91 } },
];

export default function App() {
  const [active, setActive] = useState(0);

  return (
    <Viewer engine={engine} plugins={plugins} initialDocuments={[{ source: welcome }]}>
      <DocumentGate fallback={<p className="loading">Loading…</p>}>
        <SpotPicker active={active} onActive={setActive} />
        <Stage
          className="stage"
          pageChrome={(page) =>
            SPOTS.map((spot, index) => {
              if (spot.page !== page.pageIndex) return null;
              // Page coordinates become pixels only here, as the spot is drawn.
              const box = page.transform.pageToViewRect(spot.rect);
              return (
                <div
                  key={spot.label}
                  className="spot"
                  data-active={index === active}
                  style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
                />
              );
            })
          }
        >
          {() => <RenderLayer />}
        </Stage>
      </DocumentGate>
    </Viewer>
  );
}

function SpotPicker({ active, onActive }: { active: number; onActive: (index: number) => void }) {
  const stage = useStage();

  const reveal = (index: number) => {
    const spot = SPOTS[index];
    // The box spans the view and lands in the middle of it.
    stage.reveal(spot.page, { rect: spot.rect, zoom: 'fit-width', align: { y: 'center' } });
    onActive(index);
  };

  // Open on the first spot.
  useEffect(() => {
    stage.reveal(SPOTS[0].page, { rect: SPOTS[0].rect, zoom: 'fit-width', align: { y: 'center' } });
  }, [stage]);

  return (
    <div className="toolbar">
      {SPOTS.map((spot, index) => (
        <button
          key={spot.label}
          type="button"
          className="button"
          aria-pressed={index === active}
          onClick={() => reveal(index)}
        >
          {spot.label}
        </button>
      ))}
    </div>
  );
}
