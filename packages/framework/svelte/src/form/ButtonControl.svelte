<!--
  A push button: a transparent native `<button>` over the field's picture that runs the widget's
  action. It never has an edge: the picture is the button. While it holds the cursor it shows the
  form's focus ring, as every control does.
-->
<script lang="ts">
  import type { FormWidgetItem } from '@embedpdf/plugin-form';
  import type { FormColors } from '@embedpdf/web';
  import FormFocusRing from './FormFocusRing.svelte';
  import { BUTTON_FILL, useWidgetActivation } from './widget';
  import WidgetBox from './WidgetBox.svelte';

  let {
    item,
    colors,
  }: { item: Extract<FormWidgetItem, { control: 'button' }>; colors: FormColors } = $props();

  const activate = useWidgetActivation(() => item.annotationRef);
  let focused = $state(false);
</script>

<WidgetBox {item} {colors} edge={false} style="cursor: {item.disabled ? 'default' : 'pointer'}">
  <!--
    The box is the event surface: a disabled button must not swallow the pointer. A button that
    turns disabled keeps no cursor, and may tell no blur, so its ring goes then. The ring follows
    the button with no blank between them: Svelte keeps a blank as a text node, in every box.
  -->
  <button
    type="button"
    aria-label={item.label}
    disabled={item.disabled}
    onclick={activate}
    onfocus={() => (focused = true)}
    onblur={() => (focused = false)}
    style={BUTTON_FILL}
    style:pointer-events={item.disabled ? 'none' : 'auto'}
  ></button><FormFocusRing visible={focused && !item.disabled} color={colors.focus} />
</WidgetBox>
