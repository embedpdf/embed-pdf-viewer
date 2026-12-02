import {
  EngineError,
  EngineErrorCode,
  PdfAnnotationSubtypeCode,
  pdfPointsBounds,
  rgbOf,
  type BlendMode,
  type PdfPoint,
  type PdfQuad,
} from '@embedpdf/engine-core/runtime';
import type { PdfFunctions, PdfRuntimeMemory, Ptr } from '@embedpdf/engine-runtime';

import { setAnnotRect } from './annotationWritePrimitives';
import { writeEmbedMetadataString } from './writeEmbedMetadata';
import { TEXT_MARKUP_BLEND_MODE_KEY } from '../blendMode';
import { readAnnotColor, readAnnotOpacity, readQuadPoints } from '../read/annotationReadPrimitives';

const NORMAL_APPEARANCE = 0;

const PDF_BLEND_MODE_NAMES: Record<BlendMode, string> = {
  normal: 'Normal',
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  darken: 'Darken',
  lighten: 'Lighten',
  'color-dodge': 'ColorDodge',
  'color-burn': 'ColorBurn',
  'hard-light': 'HardLight',
  'soft-light': 'SoftLight',
  difference: 'Difference',
  exclusion: 'Exclusion',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
};

const textEncoder = new TextEncoder();

const numberOf = (value: number): string => Number(value.toFixed(6)).toString();

/** Removes the fallback blend-mode metadata entry used when wrapping custom markup `/AP` streams. */
export function clearTextMarkupBlendMode(fn: PdfFunctions, annotPtr: Ptr): void {
  fn.EPDFAnnot_ClearEmbedMetadataKey(annotPtr, TEXT_MARKUP_BLEND_MODE_KEY);
}

interface MarkupQuadLayout {
  readonly quad: PdfQuad;
  readonly normal: PdfPoint;
  readonly direction: PdfPoint;
  readonly lw: number;
  readonly amp: number;
  readonly half: number;
  readonly segments: number;
}

function layoutQuad(quad: PdfQuad): MarkupQuadLayout | null {
  const down = {
    x: quad.lowerLeft.x - quad.upperLeft.x,
    y: quad.lowerLeft.y - quad.upperLeft.y,
  };
  const inkHeight = Math.hypot(down.x, down.y);
  const wVec = {
    x: quad.lowerRight.x - quad.lowerLeft.x,
    y: quad.lowerRight.y - quad.lowerLeft.y,
  };
  const baselineLength = Math.hypot(wVec.x, wVec.y);
  if (baselineLength <= 0 || inkHeight <= 0) return null;
  const amp = Math.min(2, Math.max(1, inkHeight * 0.08));
  const half = Math.max(2, amp * 1.5);
  return {
    quad,
    normal: { x: down.x / inkHeight, y: down.y / inkHeight },
    direction: { x: wVec.x / baselineLength, y: wVec.y / baselineLength },
    lw: Math.min(2.5, Math.max(0.75, inkHeight * 0.06)),
    amp,
    half,
    segments: Math.max(1, Math.floor((baselineLength + 0.5) / half)),
  };
}

function quadEnvelopePoints(
  layout: MarkupQuadLayout,
  subtype: 'underline' | 'squiggly',
): PdfPoint[] {
  const { quad, normal, direction, lw, amp, half, segments } = layout;
  const halfLw = lw / 2;
  if (subtype === 'underline') {
    const topOffset = 0.5 * lw;
    const bottomOffset = 1.5 * lw;
    const out: PdfPoint[] = [];
    for (const corner of [quad.lowerLeft, quad.lowerRight]) {
      out.push(
        { x: corner.x + normal.x * topOffset, y: corner.y + normal.y * topOffset },
        { x: corner.x + normal.x * bottomOffset, y: corner.y + normal.y * bottomOffset },
      );
    }
    return out;
  }
  const waveEnd = segments * half;
  const capAlong = halfLw * (amp / Math.hypot(amp, half / 2));
  const minNormalOffset = 0.5 * lw;
  const maxNormalOffset = lw + (segments >= 2 ? amp : 0.5 * amp) + halfLw;
  const out: PdfPoint[] = [];
  for (const along of [-capAlong, waveEnd + capAlong]) {
    for (const normalOffset of [minNormalOffset, maxNormalOffset]) {
      out.push({
        x: quad.lowerLeft.x + direction.x * along + normal.x * normalOffset,
        y: quad.lowerLeft.y + direction.y * along + normal.y * normalOffset,
      });
    }
  }
  return out;
}

function squigglyCommands(layout: MarkupQuadLayout): string[] {
  const { quad, normal, direction, lw, amp, half, segments } = layout;
  const centerOffset = lw + 0.5 * amp;
  const start = {
    x: quad.lowerLeft.x + normal.x * centerOffset,
    y: quad.lowerLeft.y + normal.y * centerOffset,
  };
  const waveNormal = { x: -normal.x, y: -normal.y };
  const at = (distance: number, offset: number): PdfPoint => ({
    x: start.x + direction.x * distance + waveNormal.x * offset,
    y: start.y + direction.y * distance + waveNormal.y * offset,
  });
  const commands = [`${numberOf(lw)} w`, `${numberOf(start.x)} ${numberOf(start.y)} m`];
  for (let index = 0; index < segments; index++) {
    const sign = index % 2 === 0 ? 1 : -1;
    const segStart = at(index * half, 0);
    const peak = at(index * half + half / 2, sign * amp);
    const segEnd = at((index + 1) * half, 0);
    const control1 = {
      x: segStart.x + (2 / 3) * (peak.x - segStart.x),
      y: segStart.y + (2 / 3) * (peak.y - segStart.y),
    };
    const control2 = {
      x: segEnd.x + (2 / 3) * (peak.x - segEnd.x),
      y: segEnd.y + (2 / 3) * (peak.y - segEnd.y),
    };
    commands.push(
      `${numberOf(control1.x)} ${numberOf(control1.y)} ${numberOf(control2.x)} ${numberOf(control2.y)} ${numberOf(segEnd.x)} ${numberOf(segEnd.y)} c`,
    );
  }
  commands.push('S');
  return commands;
}

function buildAppearancePdf(
  width: number,
  height: number,
  blendMode: BlendMode,
  opacity: number,
  contentStream: string,
): Uint8Array {
  const blendName = PDF_BLEND_MODE_NAMES[blendMode];
  const alpha = numberOf(opacity);
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${numberOf(width)} ${numberOf(height)}] /Resources << /ExtGState << /GS << /Type /ExtGState /BM /${blendName} /CA ${alpha} /ca ${alpha} /AIS false >> >> >> /Contents 4 0 R >>\nendobj\n`,
    `4 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const pdfObject of objects) {
    offsets.push(body.length);
    body += pdfObject;
  }
  const xrefOffset = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index++) {
    body += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return textEncoder.encode(body);
}

/**
 * Bakes the normal appearance (`/AP /N`) and enclosing `/Rect` for `underline`
 * and `squiggly` annotations outside each quad's bottom edge so strokes clear
 * glyph descenders even when the font's loose box has zero descent padding.
 */
export function writeTextMarkupAppearance(
  fn: PdfFunctions,
  mem: PdfRuntimeMemory,
  annotPtr: Ptr,
  blendMode?: BlendMode,
): boolean | null {
  const subtypeCode = fn.FPDFAnnot_GetSubtype(annotPtr);
  const subtype =
    subtypeCode === PdfAnnotationSubtypeCode.UNDERLINE
      ? 'underline'
      : subtypeCode === PdfAnnotationSubtypeCode.SQUIGGLY
        ? 'squiggly'
        : null;
  if (!subtype) return null;

  const quadPoints = readQuadPoints(fn, mem, annotPtr);
  if (quadPoints.length === 0) return null;

  const boundsPoints: PdfPoint[] = [];
  const strokeCommands: string[] = [];
  for (const quad of quadPoints) {
    boundsPoints.push(quad.upperLeft, quad.upperRight, quad.lowerLeft, quad.lowerRight);
    const layout = layoutQuad(quad);
    if (!layout) continue;
    boundsPoints.push(...quadEnvelopePoints(layout, subtype));
    if (subtype === 'underline') {
      const { normal, lw } = layout;
      const ax = quad.lowerLeft.x + normal.x * lw;
      const ay = quad.lowerLeft.y + normal.y * lw;
      const bx = quad.lowerRight.x + normal.x * lw;
      const by = quad.lowerRight.y + normal.y * lw;
      strokeCommands.push(
        `${numberOf(lw)} w`,
        `${numberOf(ax)} ${numberOf(ay)} m ${numberOf(bx)} ${numberOf(by)} l S`,
      );
    } else {
      strokeCommands.push(...squigglyCommands(layout));
    }
  }

  const visualRect = pdfPointsBounds(boundsPoints);
  if (visualRect.right <= visualRect.left || visualRect.top <= visualRect.bottom) return null;

  const color = readAnnotColor(fn, mem, annotPtr) ?? '#000000';
  const { r, g, b } = rgbOf(color);
  const colorCommand = `${numberOf(r / 255)} ${numberOf(g / 255)} ${numberOf(b / 255)} RG`;
  const opacity = Math.max(0, Math.min(1, readAnnotOpacity(fn, mem, annotPtr) ?? 1));
  const effectiveBlend = blendMode ?? 'normal';

  setAnnotRect(fn, mem, annotPtr, visualRect);

  if (effectiveBlend === 'normal') {
    const stream = [
      'q',
      opacity < 1 ? '/GS gs' : '',
      colorCommand,
      '0 J',
      '0 j',
      '10 M',
      ...strokeCommands,
      'Q',
    ]
      .filter(Boolean)
      .join('\n');
    const buffer = mem.writeU16String(stream);
    try {
      if (!fn.FPDFAnnot_SetAP(annotPtr, NORMAL_APPEARANCE, buffer)) {
        throw new EngineError(EngineErrorCode.Unknown, `Could not bake the ${subtype} appearance`);
      }
    } finally {
      mem.free(buffer);
    }
    clearTextMarkupBlendMode(fn, annotPtr);
    return true;
  }

  const width = visualRect.right - visualRect.left;
  const height = visualRect.top - visualRect.bottom;
  const contentStream = [
    'q',
    `1 0 0 1 ${numberOf(-visualRect.left)} ${numberOf(-visualRect.bottom)} cm`,
    '/GS gs',
    colorCommand,
    '0 J',
    '0 j',
    '10 M',
    ...strokeCommands,
    'Q',
  ].join('\n');
  const pdfBytes = buildAppearancePdf(width, height, effectiveBlend, opacity, contentStream);
  const dataPtr = mem.alloc(pdfBytes.byteLength);
  try {
    mem.writeBytes(dataPtr, pdfBytes);
    const sourceDoc = fn.FPDF_LoadMemDocument(dataPtr, pdfBytes.byteLength, '');
    if (!sourceDoc) {
      throw new EngineError(
        EngineErrorCode.Unknown,
        `Could not open ${subtype} appearance document`,
      );
    }
    try {
      if (!fn.EPDFAnnot_SetAppearanceFromPage(annotPtr, sourceDoc, NORMAL_APPEARANCE)) {
        throw new EngineError(EngineErrorCode.Unknown, `Could not write ${subtype} appearance`);
      }
    } finally {
      fn.FPDF_CloseDocument(sourceDoc);
    }
  } finally {
    mem.free(dataPtr);
  }
  writeEmbedMetadataString(fn, mem, annotPtr, TEXT_MARKUP_BLEND_MODE_KEY, effectiveBlend);
  return true;
}
