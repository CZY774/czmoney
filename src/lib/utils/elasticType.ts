// Large type that fills a box. Anybody has a width axis from 50 to 150 and is
// drawn at 50, 100 and 150; between those the advance is linear, so the axis
// value that fits a box is solved from three measured advances per character.

const FACE = "Anybody";
const SIZE = 200;
const DIGITS = "0123456789.−";

type Advances = [number, number, number];

let ready: Promise<void> | null = null;
let context: CanvasRenderingContext2D | null = null;
/** Figure height, and the gap above it when line-height is 1, both in em */
let capHeight = 0.7;
let capGap = 0.1;
const advances = new Map<string, Advances>();
const bearings = new Map<string, [number, number]>();

/** Resolves once the display font can be measured. Never rejects. */
export function displayFontReady() {
  ready ??= document.fonts
    .load(`800 100px ${FACE}`, "0")
    .catch(() => undefined)
    .then(() => {
      context = document.createElement("canvas").getContext("2d");
      if (!context) return;
      context.font = `800 ${SIZE}px ${FACE}`;
      const box = context.measureText("H");
      const middle =
        (box.fontBoundingBoxAscent - box.fontBoundingBoxDescent) / 2;
      capHeight = box.actualBoundingBoxAscent / SIZE;
      capGap = (SIZE / 2 + middle) / SIZE - capHeight;
    });
  return ready;
}

/** Measures every missing character of one weight in a single layout pass */
function measure(chars: string, weight: number) {
  const missing = [...new Set(chars)].filter(
    (c) => !advances.has(`${weight}${c}`),
  );
  if (missing.length === 0) return;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;white-space:pre;font:${SIZE}px/1 ${FACE};font-kerning:none`;
  const spans = missing.map((char) =>
    [50, 100, 150].map((width) => {
      const span = document.createElement("span");
      span.style.cssText = `position:absolute;font-variation-settings:"wdth" ${width},"wght" ${weight}`;
      span.textContent = char.repeat(4);
      host.append(span);
      return span;
    }),
  );
  document.body.append(host);
  spans.forEach((set, i) =>
    advances.set(
      `${weight}${missing[i]}`,
      set.map((s) => s.getBoundingClientRect().width / (4 * SIZE)) as Advances,
    ),
  );
  host.remove();
}

function bearing(char: string): [number, number] {
  let found = bearings.get(char);
  if (!found) {
    const box = context?.measureText(char);
    found = box
      ? [
          -box.actualBoundingBoxLeft / SIZE,
          (box.width - box.actualBoundingBoxRight) / SIZE,
        ]
      : [0, 0];
    bearings.set(char, found);
  }
  return found;
}

/** Advances of a whole text at widths 50, 100 and 150, in em */
function advanceOf(text: string, weight: number): Advances {
  measure(/^[\d.−]+$/.test(text) ? DIGITS : text, weight);
  const total: Advances = [0, 0, 0];
  for (const char of text) {
    const a = advances.get(`${weight}${char}`)!;
    total[0] += a[0];
    total[1] += a[1];
    total[2] += a[2];
  }
  return total;
}

/** The width axis value at which the advance is `wanted` em */
function axisFor([low, mid, high]: Advances, wanted: number) {
  if (wanted <= low) return 50;
  if (wanted < mid) return 50 + (50 * (wanted - low)) / (mid - low);
  if (wanted < high) return 100 + (50 * (wanted - mid)) / (high - mid);
  return 150;
}

export type Shape = {
  /** Value for font-variation-settings */
  variation: string;
  /** Drawn width in em, side bearings left out */
  ink: number;
  /** Left side bearing in em */
  left: number;
};

/** The width axis value that brings `text` closest to a width by height box */
export function shapeFor(
  text: string,
  weight: number,
  width: number,
  height: number,
): Shape {
  const total = advanceOf(text, weight);
  const wanted = width / (height / capHeight);
  const axis = axisFor(total, wanted);
  const advance = axis === 50 ? total[0] : axis === 150 ? total[2] : wanted;
  // Side bearings are measured at 100. They are close to 0 at 50 and twice as
  // wide at 150.
  const open = (axis - 50) / 50;
  const left = bearing(text[0])[0] * open;
  const right = bearing(text[text.length - 1])[1] * open;
  return {
    variation: `"wdth" ${axis.toFixed(1)}, "wght" ${weight}`,
    ink: advance - left - right,
    left,
  };
}

/** Font size at which figures are `height` tall */
export const sizeFor = (height: number) => height / capHeight;

/** Offset that puts the top of the figures at 0, for a font size in px */
export const topOffset = (fontSize: number) => -capGap * fontSize;

/** Inline style that makes `text` fill the box, stretched at most `maxStretch` times past the font's widest */
export function fitStyle(
  text: string,
  weight: number,
  width: number,
  height: number,
  maxStretch = 1.6,
) {
  const shape = shapeFor(text, weight, width, height);
  const size = sizeFor(height);
  const stretch = Math.min(maxStretch, width / (shape.ink * size));
  const x = -shape.left * size * stretch;
  return `font-size:${size}px;font-variation-settings:${shape.variation};transform:translate(${x.toFixed(2)}px,${topOffset(size).toFixed(2)}px) scaleX(${stretch.toFixed(4)})`;
}

/** A figure as wide as its box. One or two digits keep upright proportions: a 0 drawn out over the whole box looks squashed. */
export function figureStyle(
  text: string,
  weight: number,
  width: number,
  height: number,
) {
  const short = Math.min(width / 3, height * 0.8) * text.length;
  return fitStyle(text, weight, text.length < 3 ? short : width, height);
}

const FIELD_SIZE = 32;
const FIELD_WEIGHT = 600;

/** Inline style for text being typed into a field: wide while it is short, narrower and then smaller as it grows */
export function fieldStyle(text: string, width: number) {
  const total = advanceOf(text, FIELD_WEIGHT);
  const axis = Math.min(125, axisFor(total, width / FIELD_SIZE));
  // Under 16px iOS zooms the page when the field gets focus
  const size = Math.max(17, Math.min(FIELD_SIZE, width / total[0]));
  return `--size:${size.toFixed(2)}px;font-variation-settings:"wdth" ${axis.toFixed(1)},"wght" ${FIELD_WEIGHT}`;
}

let gsap: typeof import("gsap").gsap | null = null;

/** Loads GSAP after the page has painted. Until it is here, changes are instant. */
export async function loadMotion() {
  if (gsap || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  try {
    gsap = (await import("gsap")).gsap;
  } catch {
    // Not cached yet and no network: everything still works, without motion
  }
}

/** GSAP, or null when it is not loaded or the user asked for reduced motion */
export const motion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches ? null : gsap;
