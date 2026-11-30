import { useEffect, useRef } from 'react';
import { Viewer, DocumentGate } from '@embedpdf/react/runtime';
import type { OpenInput } from '@embedpdf/react/runtime';
import { Stage, stagePlugin } from '@embedpdf/react/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/react/render';
import { interactionPlugin } from '@embedpdf/react/interaction';
import { FormLayer, formPlugin, toFieldRef, useForm, useFormState } from '@embedpdf/react/form';
import { localEngine } from '@embedpdf/engine';

import './validate.css';

const engine = localEngine();
const plugins = [
  stagePlugin(),
  renderPlugin(),
  interactionPlugin(),
  // A required field that is still empty has an edge in this color.
  formPlugin({ fields: { required: '#b45309' } }),
];

// [!doc-source forms]
const forms = async (): Promise<OpenInput> => {
  const response = await fetch('https://www.embedpdf.com/pdfs/forms.pdf');
  return { kind: 'bytes', id: 'forms', bytes: new Uint8Array(await response.arrayBuffer()) };
};
// [!/doc-source]

/** Fill in a name once the form is read, so one of its required fields is done. */
function useFilledInName() {
  const form = useForm();
  const status = useFormState((state) => state.status);
  const started = useRef(false);

  useEffect(() => {
    if (status !== 'ready' || started.current) return;
    started.current = true;
    void form.setValue(toFieldRef('name'), { value: 'Ada Lovelace' });
  }, [form, status]);
}

function SubmitToolbar() {
  const form = useForm();
  useFilledInName();

  // The required fields, and the ones still empty.
  useFormState((state) => state.fields); // again when a field is filled in
  const { valid, missing, required } = form.validate();

  // Submit: put the cursor in the first field the form still asks for.
  const submit = () => {
    const first = missing[0];
    if (first) form.focus(first.ref);
  };

  return (
    <div className="toolbar">
      <button type="button" className="button" onClick={submit}>
        Submit
      </button>
      <output className={valid ? 'readout' : 'readout missing'}>
        {required.length - missing.length} of {required.length} required fields filled in
      </output>
    </div>
  );
}

export default function App() {
  return (
    <Viewer engine={engine} plugins={plugins} initialDocuments={[{ source: forms }]}>
      <DocumentGate fallback={<p className="loading">Loading…</p>}>
        <SubmitToolbar />
        <Stage className="stage">
          {() => (
            <>
              <RenderLayer />
              <FormLayer />
            </>
          )}
        </Stage>
      </DocumentGate>
    </Viewer>
  );
}
