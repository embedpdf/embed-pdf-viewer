import { createRenderCommands } from '@embedpdf/plugin-render/commands';
import { copyImage } from '@embedpdf/web';

/**
 * The snapshot's commands: the snapshot tool, and copy, save and clear for the snapshot it
 * holds, made with the browser's clipboard.
 */
export const renderCommands = /* @__PURE__ */ createRenderCommands({ copyImage });
