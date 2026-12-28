import { Viewer, DocumentGate, usePageList } from '@embedpdf/react/runtime';
import type { OpenInput, PageDestination, PageInfo } from '@embedpdf/react/runtime';
import { Stage, stagePlugin, useStage, useStageState } from '@embedpdf/react/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/react/render';
import { localEngine } from '@embedpdf/engine';

import './destination.css';

const engine = localEngine();
const plugins = [stagePlugin(), renderPlugin()];

// [!doc-source welcome]
const welcome = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/welcome.pdf');
  return { kind: 'bytes', id: 'welcome', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// A short table of contents. Each entry is a destination, as a bookmark or a link gives one.
const contentsOf = (pages: readonly PageInfo[]) =>
  [
    // The title in the top-left corner, at 100%.
    { label: 'Title', destination: { kind: 'xyz', page: pages[0].ref, x: 40, y: 120, zoom: 1 } },
    // The quote, filling the view.
    {
      label: 'Quote',
      destination: { kind: 'fitR', page: pages[1].ref, x: 310, y: 473, width: 262, height: 123 },
    },
    // The page's full width, from the first row of the timeline.
    { label: 'Timeline', destination: { kind: 'fitH', page: pages[2].ref, y: 242 } },
    // The whole page, since it's one diagram.
    { label: 'Workflows', destination: { kind: 'fit', page: pages[3].ref } },
  ] satisfies { label: string; destination: PageDestination }[];

function Destinations() {
  const stage = useStage();
  const pages = usePageList();
  const { zoomLevel, currentPageIndex } = useStageState();

  return (
    <div className="toolbar">
      {contentsOf(pages).map(({ label, destination }) => (
        <button
          key={label}
          type="button"
          className="button"
          onClick={() => stage.goToDestination(destination)}
        >
          {label} <code>{destination.kind}</code>
        </button>
      ))}
      <output className="badge">
        page <strong>{currentPageIndex + 1}</strong> ·{' '}
        <strong>{Math.round(zoomLevel * 100)}%</strong>
      </output>
    </div>
  );
}

export default function App() {
  return (
    <Viewer engine={engine} plugins={plugins} initialDocuments={[{ source: welcome }]}>
      <DocumentGate fallback={<p className="loading">Loading…</p>}>
        <Destinations />
        <Stage className="stage">{() => <RenderLayer />}</Stage>
      </DocumentGate>
    </Viewer>
  );
}
