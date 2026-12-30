import { useDocuments } from '@embedpdf/react/runtime';

export function DownloadButton() {
  const documents = useDocuments();
  return <button onClick={() => documents.save()}>Download</button>;
}
