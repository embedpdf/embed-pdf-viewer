import { useDocuments } from '@embedpdf/react/runtime';

export function SaveButton() {
  const documents = useDocuments();
  return <button onClick={() => documents.save()}>Save</button>;
}
