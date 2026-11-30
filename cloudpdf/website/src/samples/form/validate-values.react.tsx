import { useState } from 'react';
import { Viewer, DocumentGate } from '@embedpdf/react/runtime';
import type { OpenInput } from '@embedpdf/react/runtime';
import { Stage, stagePlugin } from '@embedpdf/react/stage';
import { RenderLayer, renderPlugin } from '@embedpdf/react/render';
import { interactionPlugin } from '@embedpdf/react/interaction';
import { actionsPlugin } from '@embedpdf/react/actions';
import { FormLayer, formPlugin, useForm } from '@embedpdf/react/form';
import type { FormValuesValidation } from '@embedpdf/react/form';
import { cloudEngine } from '@cloudpdf/engine';

import './validate-values.css';

const engine = cloudEngine();
// The form's own rules are scripts: they run with JavaScript on in the actions plugin.
const plugins = [
  stagePlugin(),
  renderPlugin(),
  interactionPlugin(),
  formPlugin(),
  actionsPlugin({ javascript: { enabled: true } }),
];

const invoice: OpenInput = { kind: 'grant', grant: 'shr_NCOaGzAKFsdI2r-UaVUJG7zL' };

// An order as a backend might send it: a quantity that is no number, a date that is no date.
const ORDER = { 'billing.name': 'Ada Lovelace', 'invoice.license.qty': 'two', date: 'next week' };

function CheckToolbar() {
  const form = useForm();
  const [check, setCheck] = useState<FormValuesValidation | null>(null);

  // importValues() writes the values as one change. It runs no field's own rule.
  const importOrder = async () => {
    await form.importValues(ORDER);
    setCheck(null);
  };

  // Check every value against its field's own rules, and go to the first problem.
  const checkValues = async () => {
    const result = await form.validateValues();
    setCheck(result);
    const first = result.missing[0] ?? result.invalid[0]?.field;
    if (first) form.focus(first.ref);
  };

  return (
    <>
      <div className="toolbar">
        <button type="button" className="button" onClick={importOrder}>
          Import an order
        </button>
        <button type="button" className="button" onClick={checkValues}>
          Check the values
        </button>
      </div>
      {check === null ? (
        <output className="readout">Not checked yet</output>
      ) : check.valid ? (
        <output className="readout passed">Every value passes its field’s rules</output>
      ) : (
        <ul className="problems">
          {check.missing.map((field) => (
            <li key={field.name}>
              <b>{field.name}</b>: the form asks for a value
            </li>
          ))}
          {check.invalid.map(({ field, message }) => (
            <li key={field.name}>
              <b>{field.name}</b>: {message ?? 'its rule refuses the value'}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function App() {
  return (
    <Viewer engine={engine} plugins={plugins} initialDocuments={[{ source: invoice }]}>
      <DocumentGate fallback={<p className="loading">Loading…</p>}>
        <CheckToolbar />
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
