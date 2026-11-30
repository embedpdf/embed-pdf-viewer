<!--
  A list: a visible native `<select>` in the field's own look, the settings where it has none,
  in the widget's font as the engine picks it. It draws its own border, so the box gets no edge.
-->
<script lang="ts">
  import { FontsToken } from '@embedpdf/plugin-fonts';
  import type { FormWidgetItem } from '@embedpdf/plugin-form';
  import { FormToken as FormHostToken } from '@embedpdf/plugin-form/contract/host';
  import { cssText, listBoxControlStyleOf, rectInPixels } from '@embedpdf/web';
  import type { FormColors } from '@embedpdf/web';
  import { useFontMounts } from '../runtime/font-mounts.svelte';
  import { usePage } from '../runtime/page';
  import { useCapability, useOptionalSelector } from '../runtime/readers.svelte';
  import FormFocusRing from './FormFocusRing.svelte';
  import NativeListBox from './NativeListBox.svelte';
  import { useWidgetActivation } from './widget';
  import WidgetBox from './WidgetBox.svelte';

  let {
    item,
    colors,
  }: { item: Extract<FormWidgetItem, { control: 'choice' }>; colors: FormColors } = $props();

  const page = usePage();
  const form = useCapability(FormHostToken);
  const activate = useWidgetActivation(() => item.annotationRef);
  let focused = $state(false);

  // The rows in the widget's font: again once the document's fonts are read or reach the browser.
  const fontsEpoch = useOptionalSelector(FontsToken, (fonts) => fonts.getPaintFontsEpoch(), 0);
  const font = $derived.by(() => {
    void fontsEpoch.current;
    return item.annotationRef ? form.getWidgetFontCss(item.annotationRef) : null;
  });
  useFontMounts(() => font?.programs ?? []);

  const listStyle = $derived(
    cssText(listBoxControlStyleOf(item, rectInPixels(item.box, page.transform), colors, font)),
  );

  async function select(values: string[]) {
    await form.setValue(item.fieldRef, { selectedValues: values });
  }
</script>

<WidgetBox {item} {colors} edge={false} onclick={activate}>
  <NativeListBox
    ariaLabel={item.label}
    required={item.required}
    disabled={item.disabled}
    multi={item.multi}
    options={item.options}
    selected={item.selected}
    onSelect={select}
    onfocus={() => (focused = true)}
    onblur={() => (focused = false)}
    style={listStyle}
  />
  <FormFocusRing visible={focused} color={colors.focus} />
</WidgetBox>
