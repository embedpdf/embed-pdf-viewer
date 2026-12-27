<script lang="ts">
  import { useActionsUiAdapter } from '@embedpdf/svelte/actions';
  import { toast } from './toast';

  useActionsUiAdapter({ alert: (message) => toast(message) });
</script>

<!-- your viewer -->
