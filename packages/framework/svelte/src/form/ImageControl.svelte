<!--
  An image field. With the signature plugin, a press makes the field the target, where the next
  mark the person picks goes in as its picture, empty or filled, as a signature box's press does.
  It runs no script. Without the plugin, or for a read-only field, it is only its picture. An
  empty field with a purpose shows what it is for, button or not. While its button holds the
  cursor it shows the form's focus ring, as every control does. The placeholder's block and the
  ring follow the button's with no blank between them: Svelte keeps a blank between two blocks
  as a text node, in every box.
-->
<script lang="ts">
  import type { FormWidgetItem } from '@embedpdf/plugin-form';
  import { SignatureToken } from '@embedpdf/plugin-signature/contract';
  import type { FormColors } from '@embedpdf/web';
  import { useOptionalCapability } from '../runtime/readers.svelte';
  import FieldPlaceholder from './FieldPlaceholder.svelte';
  import FormFocusRing from './FormFocusRing.svelte';
  import { BUTTON_FILL } from './widget';
  import WidgetBox from './WidgetBox.svelte';

  let {
    item,
    colors,
  }: { item: Extract<FormWidgetItem, { control: 'image' }>; colors: FormColors } = $props();

  const signature = useOptionalCapability(SignatureToken);
  const actionable = $derived(signature.current !== null && !item.disabled);
  let focused = $state(false);
  // A button that goes away while it holds the cursor tells no blur: its focus ends with it.
  $effect(() => {
    if (!actionable) focused = false;
  });

  function onClick() {
    signature.current?.setTarget(item.fieldRef);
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
      data-has-image={item.hasImage ? '' : undefined}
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
