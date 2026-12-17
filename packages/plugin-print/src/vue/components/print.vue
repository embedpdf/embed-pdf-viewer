<template>
  <iframe
    ref="iframeRef"
    title="Print Document"
    src="about:blank"
    :style="{ position: 'absolute', display: 'none' }"
  />
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { PdfErrorCode } from '@embedpdf/models';
import { usePrintCapability, usePrintPlugin } from '../hooks';

const iframeRef = ref<HTMLIFrameElement | null>(null);
const urlRef = ref<string | null>(null);

const { provides: printCapability } = usePrintCapability();
const { plugin: printPlugin } = usePrintPlugin();

let unsubscribe: (() => void) | undefined;

onMounted(() => {
  if (!printCapability.value || !printPlugin.value) return;

  unsubscribe = printPlugin.value.onPrintRequest(({ buffer, task }) => {
    const iframe = iframeRef.value;
    if (!iframe) return;

    if (urlRef.value) {
      URL.revokeObjectURL(urlRef.value);
      urlRef.value = null;
    }

    const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
    urlRef.value = url;

    iframe.onload = () => {
      if (iframe.src === url) {
        task.progress({ stage: 'iframe-ready', message: 'Ready to print' });
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch (error) {
          // Without a built-in PDF viewer (Chrome on Android, Chrome set to download PDFs) the
          // frame is cross-origin and reading its `print` throws. Settle the task instead of
          // leaving an uncaught exception and a task that never ends.
          task.reject({
            code: PdfErrorCode.Security,
            message: `Cannot open the print dialog: ${error instanceof Error ? error.message : String(error)}`,
          });
          return;
        }
        task.progress({ stage: 'printing', message: 'Print dialog opened' });
        task.resolve(buffer);
      }
    };

    iframe.src = url;
  });
});

onUnmounted(() => {
  unsubscribe?.();
  if (urlRef.value) {
    URL.revokeObjectURL(urlRef.value);
  }
});
</script>
