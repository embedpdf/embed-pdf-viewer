<!--
  A signature field. With the signature plugin, an empty field is "sign here" (a click makes it
  the target the next mark goes to), and a signed one asks your UI to show its details
  (`onInspectionRequested`). Without the plugin, or for a read-only empty field, it is only its
  picture. An empty field with a purpose shows what it is for, button or not. While its button
  holds the cursor it shows the form's focus ring, as every control does. The placeholder's
  block and the ring follow the button's with no blank between them: Svelte keeps a blank
  between two blocks as a text node, in every box.
-->
<script lang="ts">
  import type { FormWidgetItem } from '@embedpdf/plugin-form';
  import { SignatureToken } from '@embedpdf/plugin-signature/contract';
  import type { FormColors } from '@embedpdf/web';
  import { useOptionalCapability, useOptionalSelector } from '../runtime/readers.svelte';
  import FieldPlaceholder from './FieldPlaceholder.svelte';
  import FormFocusRing from './FormFocusRing.svelte';
  import { BUTTON_FILL } from './widget';
  import WidgetBox from './WidgetBox.svelte';

  let {
    item,
    colors,
  }: { item: Extract<FormWidgetItem, { control: 'signature' }>; colors: FormColors } = $props();

  const signature = useOptionalCapability(SignatureToken);
  // The signature plugin knows best whether it's signed (it reads again after every new
  // version); the field's own value is the fallback.
  const known = useOptionalSelector(
    SignatureToken,
    (plugin) => plugin.getSignature(item.fieldRef)?.signed ?? null,
    null,
  );
  const signed = $derived(known.current ?? item.signed);
  const actionable = $derived(signature.current !== null && (signed || !item.disabled));
  let focused = $state(false);
  // A button that goes away while it holds the cursor tells no blur: its focus ends with it.
  $effect(() => {
    if (!actionable) focused = false;
  });

  function onClick() {
    const plugin = signature.current;
    if (!plugin) return;
    if (signed) plugin.requestInspection(item.fieldRef);
    else plugin.setTarget(item.fieldRef);
  }
</script>

<WidgetBox
  {item}
  {colors}
  focusable={actionable}
  style="cursor: {actionable ? 'pointer' : 'default'}"
>
  {#if actionable}
    <button
      type="button"
      aria-label={item.label}
      data-signed={signed ? '' : undefined}
      onclick={onClick}
      onfocus={() => (focused = true)}
      onblur={() => (focused = false)}
      style={BUTTON_FILL}
    ></button>
  {/if}{#if item.placeholder !== null}<FieldPlaceholder {item} />{/if}<FormFocusRing
    visible={focused && actionable}
    color={colors.focus}
  />
</WidgetBox>
