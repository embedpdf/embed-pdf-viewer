import { useState } from 'react';
import { Viewer, pickFile } from '@embedpdf/react/runtime';
import { engine, plugins } from './pdf';
import { StampPicker } from './stamp-picker';

export function Review() {
  // Your own dialog is open while there is a function waiting for its picture
  const [done, setDone] = useState<((picture: File | null) => void) | null>(null);
  return (
    <>
      <Viewer
        engine={engine}
        plugins={plugins}
        pickFile={(request) => {
          if (request.kind !== 'stamp') return pickFile(request); // the browser's dialog
          return new Promise((resolve) => setDone(() => resolve));
        }}
      >
        {/* your pages */}
      </Viewer>
      {done && (
        <StampPicker
          onClose={(picture: File | null) => {
            setDone(null);
            done(picture); // null when the user picked none
          }}
        />
      )}
    </>
  );
}
