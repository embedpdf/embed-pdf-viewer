---
'@embedpdf/angular': minor
---

Every method a docs page's Methods table lists is on its Angular service. Twenty were missing, though React, Vue and Svelte had them:

- `EpdfForm`: `getFieldSettings()`, `addWidget()`, `updateWidget()`, `setButtonImage()`.
- `EpdfCommands`: `getRefusal()`, `disableCommand()`, `enableCommand()`, `setDisabledCommands()`, `getDisabledCommands()`, `isCommandDisabled()`.
- `EpdfRender`: `canRenderThumbnail()`, `handOverPictures()`, `getPicturePainter()`.
- `EpdfDocuments`: `identify()`, `declineIdentity()`.
- `EpdfAnnotation`: `isEditable()`.
- `EpdfInteraction`: `canUseTool()`.
- The Stage (`EpdfStage`, `EpdfStageRef`): `getCurrentDestination()`, `lockSettings()`, `getLock()`.

Each has the plugin's own name and does what the plugin's method does. A read (`get*`, `is*`, `can*`) updates a template or a `computed()` that calls it, as the service's other reads do.
