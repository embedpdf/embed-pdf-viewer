import { FormLayer } from '@embedpdf/react/form';
import { RenderLayer } from '@embedpdf/react/render';
import { DocumentGate, Viewer } from '@embedpdf/react/runtime';
import { Stage } from '@embedpdf/react/stage';
import { Guide } from './guide';
import { NextTag } from './next-tag';
import { contract, engine, plugins } from './setup';

export function SignerViewer() {
  return (
    <Viewer
      engine={engine}
      plugins={plugins}
      identity={{ userId: 'u_381', displayName: 'Dana Smith', email: 'dana@example.com' }}
      scope={[
        'doc.open',
        'doc.render',
        'doc.forms.read',
        'fields:fill:group=buyer',
        'fields:sign:group=buyer',
      ]}
      initialDocuments={[{ source: contract }]}
    >
      <DocumentGate>
        <Guide />
        <Stage overlay={<NextTag />}>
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
