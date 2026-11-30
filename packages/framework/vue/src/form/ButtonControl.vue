<!--
  A push button: a native click target over its picture that runs its action.
  A button never has an edge. While it holds the cursor it shows the form's
  focus ring, as every control does.
-->
<script setup lang="ts">
import { ref } from 'vue';
import type { FormWidgetItem } from '@embedpdf/plugin-form';
import { FORM_BUTTON_FILL } from '@embedpdf/web';
import type { FormColors } from '@embedpdf/web';
import FormFocusRing from './FormFocusRing.vue';
import { useWidgetActivation } from './composables';
import { useWidgetBox } from './widget-box';

const props = defineProps<{
  item: Extract<FormWidgetItem, { control: 'button' }>;
  colors: FormColors;
}>();

const activate = useWidgetActivation(() => props.item.annotationRef);
const { element: box, style: boxStyle } = useWidgetBox(
  () => props.item,
  () => props.colors,
  { edge: false },
);
const focused = ref(false);
</script>

<template>
  <div ref="box" :style="[boxStyle, { cursor: item.disabled ? 'default' : 'pointer' }]">
    <!-- The box is the event surface; a disabled button must not swallow the pointer. -->
    <button
      type="button"
      :aria-label="item.label"
      :disabled="item.disabled"
      :style="{ ...FORM_BUTTON_FILL, pointerEvents: item.disabled ? 'none' : 'auto' }"
      @click="activate"
      @focus="focused = true"
      @blur="focused = false"
    />
    <!-- A button that turns disabled keeps no cursor, and may tell no blur. -->
    <FormFocusRing :visible="focused && !item.disabled" :color="colors.focus" />
  </div>
</template>
