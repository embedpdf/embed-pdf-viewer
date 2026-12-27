/** Saving a stamp library as the PDF it is: the stamps panel's, and a signature's of its own. */
import { PlatformToken, useKernel } from '@embedpdf/react/runtime';
import { useStamp } from '@embedpdf/react/stamp';
import { fileOf } from '../config/file-of';

/**
 * Save the library `libraryId` as a PDF named `name`. A library belongs to the viewer and not to
 * the document open beside it, so the platform is the viewer's: an app's `saveFile` gets no
 * document id.
 */
export function useLibraryExport() {
  const stamp = useStamp();
  const kernel = useKernel();
  return async (
    libraryId: string,
    name: string,
    purpose: 'stamp:export' | 'signature:export',
  ): Promise<void> => {
    try {
      const file = fileOf(await stamp.exportLibrary(libraryId), name, 'application/pdf');
      await kernel.capability(PlatformToken).saveFile(file, { purpose });
    } catch (error) {
      console.error('[embedpdf] library export failed:', error);
    }
  };
}
