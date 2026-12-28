import { Viewer, browserPrinter } from '@embedpdf/react/runtime';
import type { HostPrinter } from '@embedpdf/react/runtime';
import { desktop } from './desktop'; // your app's own
import { engine, plugins } from './pdf';

const browser = browserPrinter();
const printer: HostPrinter = {
  ...browser, // pictures print as they do in the browser
  stagePdf: async (pdf, { name }) => ({
    print: () => desktop.printPdf(pdf, name),
    destroy: () => {},
  }),
};

export function Reader() {
  return (
    <Viewer engine={engine} plugins={plugins} printer={printer}>
      {/* your pages */}
    </Viewer>
  );
}
