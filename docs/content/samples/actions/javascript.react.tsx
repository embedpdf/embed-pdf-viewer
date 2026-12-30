import { useEffect, useRef, useState } from 'react';
import { Viewer, DocumentGate } from '@embedpdf/react/runtime';
import type { OpenInput } from '@embedpdf/react/runtime';
import {
  actionsPlugin,
  useActions,
  useActionsEvent,
  type ActionContext,
  type PdfActionTree,
} from '@embedpdf/react/actions';
import { localEngine } from '@embedpdf/engine';

import './javascript.css';

const engine = localEngine();
// JavaScript on, and two fields scripts often ask for about the user.
const plugins = [
  actionsPlugin({
    javascript: { enabled: true, identity: { name: 'Dana Smith', corporation: 'Acme' } },
  }),
];

// [!doc-source links]
const links = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/links.pdf');
  return { kind: 'bytes', id: 'links', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

// A JavaScript action, as a PDF carries it behind a button or a link.
const script = (code: string): PdfActionTree => ({
  root: { type: 'javascript', subtype: 'JavaScript', script: code, next: [] },
  incomplete: false,
  warnings: [],
});
const click: ActionContext = {
  origin: 'user',
  source: { kind: 'api' },
  event: { type: 'activate' },
};

const GREETING = "app.alert('Hello, ' + identity.name + ' from ' + identity.corporation + '!');";

interface OutputLine {
  kind: 'alert' | 'error';
  text: string;
}
interface ScriptConsoleProps {
  output: OutputLine[];
  show: (kind: OutputLine['kind'], text: string) => void;
}

// Edit the script and run it. Its alerts and its errors show below it.
function ScriptConsole({ output, show }: ScriptConsoleProps) {
  const actions = useActions();
  const [code, setCode] = useState(GREETING);
  useActionsEvent(
    (capability) => capability.onScriptFailed,
    ({ error }) => show('error', error.message),
  );

  // The greeting runs once on load.
  const greeted = useRef(false);
  useEffect(() => {
    if (greeted.current) return;
    greeted.current = true;
    void actions.execute(script(GREETING), click);
  });

  return (
    <section className="panel">
      <label className="name" htmlFor="script">
        Script {actions.isScriptingEnabled() ? '' : '(JavaScript is off)'}
      </label>
      <textarea
        id="script"
        className="code"
        spellCheck={false}
        rows={3}
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      <div className="actions">
        <button
          type="button"
          className="button primary"
          onClick={() => actions.execute(script(code), click)}
        >
          Run
        </button>
        <button type="button" className="button" onClick={() => setCode('app.alrt("typo");')}>
          A script with a mistake
        </button>
      </div>
      <ol className="output" aria-live="polite">
        {output.map((line, index) => (
          <li key={output.length - index} className={line.kind}>
            {line.text}
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function App() {
  const [output, setOutput] = useState<OutputLine[]>([]);
  const show = (kind: OutputLine['kind'], text: string) =>
    setOutput((lines) => [{ kind, text }, ...lines].slice(0, 5));

  return (
    <Viewer
      engine={engine}
      plugins={plugins}
      initialDocuments={[{ source: links }]}
      // Instead of the browser's alert, a line below the script.
      alert={(message) => show('alert', message)}
    >
      <DocumentGate fallback={<p className="loading">Loading…</p>}>
        <ScriptConsole output={output} show={show} />
      </DocumentGate>
    </Viewer>
  );
}
