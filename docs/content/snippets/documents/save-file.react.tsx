import { Viewer, saveFile } from '@embedpdf/react/runtime';
import type { SaveFileContext } from '@embedpdf/react/runtime';
import { engine, plugins } from './pdf';

async function save(file: File, { purpose, documentId }: SaveFileContext) {
  if (purpose !== 'document:download') return saveFile(file); // the browser's download
  const response = await fetch(`/api/documents/${documentId}`, { method: 'PUT', body: file });
  if (!response.ok) throw new Error(`The upload failed: ${response.status}`);
}

export function Reader() {
  return (
    <Viewer engine={engine} plugins={plugins} saveFile={save}>
      {/* your pages */}
    </Viewer>
  );
}
