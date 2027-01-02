export type RGBColor = [number, number, number];

export function parseRGBColor(value: unknown): RGBColor | null {
  if (Array.isArray(value) && value.length === 3) {
    const components = value.map(component => Number(component));
    if (components.every(component => Number.isInteger(component) && component >= 0 && component <= 255))
      return components as RGBColor;
    return null;
  }

  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xFFFFFF) {
    return [value >>> 16, (value >>> 8) & 0xFF, value & 0xFF];
  }

  if (typeof value !== "string")
    return null;

  const trimmed = value.trim();
  const hexMatch = /^(?:0x|#)?([0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const packed = Number.parseInt(hexMatch[1], 16);
    return [packed >>> 16, (packed >>> 8) & 0xFF, packed & 0xFF];
  }

  const components = trimmed.split(",").map(component => Number(component.trim()));
  if (components.length === 3 && components.every(component => Number.isInteger(component) && component >= 0 && component <= 255))
    return components as RGBColor;

  return null;
}

export function formatRGBColor(color: RGBColor): string {
  return color.join(", ");
}

export function colorsEqual(left: RGBColor, right: RGBColor): boolean {
  return left[0] === right[0] && left[1] === right[1] && left[2] === right[2];
}

function rgbToHSV(color: RGBColor): RGBColor {
  const r = color[0] / 255;
  const g = color[1] / 255;
  const b = color[2] / 255;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const difference = maximum - minimum;

  let hue = 0;
  if (difference !== 0) {
    if (maximum === r)
      hue = ((g - b) / difference) % 6;
    else if (maximum === g)
      hue = (b - r) / difference + 2;
    else
      hue = (r - g) / difference + 4;
    hue *= 60;
    if (hue < 0)
      hue += 360;
  }

  const saturation = maximum === 0 ? 0 : difference / maximum;
  return [Math.trunc(hue), Math.trunc(saturation * 100), Math.trunc(maximum * 100)];
}

function hsvToRGB(hue: number, saturation: number, value: number): RGBColor {
  const h = ((hue % 360) + 360) % 360;
  const s = saturation / 100;
  const v = value / 100;
  const chroma = v * s;
  const intermediate = chroma * (1 - Math.abs((h / 60) % 2 - 1));
  const match = v - chroma;

  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60)
    [r, g, b] = [chroma, intermediate, 0];
  else if (h < 120)
    [r, g, b] = [intermediate, chroma, 0];
  else if (h < 180)
    [r, g, b] = [0, chroma, intermediate];
  else if (h < 240)
    [r, g, b] = [0, intermediate, chroma];
  else if (h < 300)
    [r, g, b] = [intermediate, 0, chroma];
  else
    [r, g, b] = [chroma, 0, intermediate];

  return [Math.trunc((r + match) * 255), Math.trunc((g + match) * 255), Math.trunc((b + match) * 255)];
}

export function hsvShiftColor(color: RGBColor, hueShift: number, valueShift: number): RGBColor {
  let [hue, saturation, value] = rgbToHSV(color);
  hue = (hue + hueShift) % 360;

  const originalValue = value;
  value = Math.max(0, Math.min(100, value + valueShift));
  if (value < 30 && originalValue >= 30)
    value = 30;
  if (value > 90 && originalValue <= 90)
    value = 90;
  const valueDifference = value - originalValue;

  const originalSaturation = saturation;
  if (originalSaturation < 15 && valueShift > 0)
    saturation += originalValue < 30 ? valueShift * 2 : valueShift;
  else
    saturation -= valueDifference;

  saturation = Math.max(0, Math.min(100, saturation));
  if (saturation < 5 && originalSaturation >= 5)
    saturation = 5;
  if (saturation > 80 && originalSaturation <= 80)
    saturation = 80;

  return hsvToRGB(hue, saturation, value);
}

export function randomColorShifts(defaultColor: RGBColor): [number, number] {
  const [, saturation, value] = rgbToHSV(defaultColor);
  let minimumValueShift = -40;
  let maximumValueShift = 40;
  if (saturation < 10) {
    minimumValueShift = Math.max(-40, -value);
    maximumValueShift = Math.min(40, 100 - value);
  }
  return [randomInteger(0, 359), randomInteger(minimumValueShift, maximumValueShift)];
}

export function exchangeMaskedPixels(
  pixels: Uint8ClampedArray,
  maskPixels: Uint8ClampedArray,
  baseColor: RGBColor,
  replacementColor: RGBColor,
): void {
  if (pixels.length !== maskPixels.length)
    throw new Error("Preview mask dimensions do not match the preview image.");

  const [, baseSaturation, baseValue] = rgbToHSV(baseColor);
  const [replacementHue, replacementSaturation, replacementValue] = rgbToHSV(replacementColor);
  const saturationChange = replacementSaturation - baseSaturation;
  const valueChange = replacementValue - baseValue;

  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (maskPixels[offset] !== 255 || maskPixels[offset + 1] !== 0 || maskPixels[offset + 2] !== 0 || maskPixels[offset + 3] !== 255)
      continue;

    let [, saturation, value] = rgbToHSV([pixels[offset], pixels[offset + 1], pixels[offset + 2]]);
    if (saturation === 0)
      saturation = baseSaturation;

    saturation = Math.max(0, Math.min(100, saturation + saturationChange));
    value = Math.max(0, Math.min(100, value + valueChange));
    const [r, g, b] = hsvToRGB(replacementHue, saturation, value);
    pixels[offset] = r;
    pixels[offset + 1] = g;
    pixels[offset + 2] = b;
  }
}

function randomInteger(minimum: number, maximum: number): number {
  return Math.floor(Math.random() * (maximum - minimum + 1)) + minimum;
}
