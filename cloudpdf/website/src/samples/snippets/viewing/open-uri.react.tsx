import { Viewer, openExternalUri } from '@embedpdf/react/runtime';
import { useRouter } from 'next/navigation';
import { engine, plugins } from './pdf';

const APP = 'https://app.acme.com';

export function Reader() {
  const router = useRouter();
  return (
    <Viewer
      engine={engine}
      plugins={plugins}
      openUri={(uri) =>
        uri.startsWith(`${APP}/`) ? router.push(uri.slice(APP.length)) : openExternalUri(uri)
      }
    >
      {/* your pages */}
    </Viewer>
  );
}
