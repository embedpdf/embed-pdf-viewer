export { PageRenderReader } from './PageRenderReader';
export { isPageColors, picturesOf, recolorRaster } from './pageColors';
export type { PageColors, PictureQuad } from './pageColors';

// Temporary compatibility alias while downstream code moves to the clearer name.
export { PageRenderReader as PageRasterReader } from './PageRenderReader';
