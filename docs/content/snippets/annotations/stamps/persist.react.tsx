import { useEffect } from 'react';
import {
  indexedDbByteStore,
  persistStampLibraries,
  restoreStampLibraries,
  useStamp,
  useStampLibraries,
} from '@embedpdf/react/stamp';

const store = indexedDbByteStore('stamps');

export function StampLibraries() {
  const stamp = useStamp();
  const libraries = useStampLibraries();

  useEffect(() => {
    // Import every stored library. A browser can refuse its storage.
    restoreStampLibraries(stamp, store).catch((error) => console.warn(error));
    return persistStampLibraries(stamp, store, { except: ['embedpdf-standard'] });
  }, [stamp]);

  return (
    <ul>
      {libraries.map((library) => (
        <li key={library.id}>{library.name}</li>
      ))}
    </ul>
  );
}
