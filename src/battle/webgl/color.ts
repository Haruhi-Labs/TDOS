export type RGBA = [number, number, number, number];
type ColorInput = string | readonly number[];
export type NativeStyle = (string & { readonly nativeGradient?: never }) | NativeGradient;

interface GradientGeometry {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface GradientShapes {
  linear: GradientGeometry;
  radial: GradientGeometry & { r0: number; r1: number };
}

const NAMED_COLORS: Readonly<Record<string, Readonly<RGBA>>> = Object.freeze({
  transparent: Object.freeze<RGBA>([0, 0, 0, 0]),
  black: Object.freeze<RGBA>([0, 0, 0, 1]),
  white: Object.freeze<RGBA>([1, 1, 1, 1]),
  red: Object.freeze<RGBA>([1, 0, 0, 1]),
});

const COLOR_CACHE_MAX = 512;
const colorCache = new Map<string, Readonly<RGBA>>();

function byte(value: string) {
  return Math.max(0, Math.min(255, Number(value) || 0)) / 255;
}

export function parseColorCached(value: ColorInput): Readonly<RGBA> {
  if (Array.isArray(value)) {
    return [value[0] || 0, value[1] || 0, value[2] || 0, value[3] ?? 1];
  }
  const raw = String(value || "transparent");
  const cached = colorCache.get(raw);
  if (cached) return cached;
  const source = raw.trim().toLowerCase();
  let parsed: Readonly<RGBA> | null = null;
  if (NAMED_COLORS[source]) {
    parsed = NAMED_COLORS[source];
  } else if (source.startsWith("#")) {
    const hex = source.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      parsed = Object.freeze([
        parseInt(hex[0] + hex[0], 16) / 255,
        parseInt(hex[1] + hex[1], 16) / 255,
        parseInt(hex[2] + hex[2], 16) / 255,
        hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1,
      ]);
    } else if (hex.length === 6 || hex.length === 8) {
      parsed = Object.freeze([
        parseInt(hex.slice(0, 2), 16) / 255,
        parseInt(hex.slice(2, 4), 16) / 255,
        parseInt(hex.slice(4, 6), 16) / 255,
        hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      ]);
    }
  } else {
    const rgb = source.match(/^rgba?\(([^)]+)\)$/);
    if (rgb) {
      const values = rgb[1].split(",");
      parsed = Object.freeze([
        byte(values[0]),
        byte(values[1]),
        byte(values[2]),
        values[3] === undefined ? 1 : Math.max(0, Math.min(1, Number(values[3]) || 0)),
      ]);
    }
  }
  if (!parsed) parsed = NAMED_COLORS.white;
  if (colorCache.size >= COLOR_CACHE_MAX) colorCache.clear();
  colorCache.set(raw, parsed);
  return parsed;
}

export function parseColor(value: ColorInput): RGBA {
  const c = parseColorCached(value);
  return [c[0], c[1], c[2], c[3]];
}

function mixColor(left: RGBA, right: RGBA, ratio: number): RGBA {
  const t = Math.max(0, Math.min(1, ratio));
  return [
    left[0] + (right[0] - left[0]) * t,
    left[1] + (right[1] - left[1]) * t,
    left[2] + (right[2] - left[2]) * t,
    left[3] + (right[3] - left[3]) * t,
  ];
}

export class NativeGradient<Kind extends keyof GradientShapes = keyof GradientShapes> {
  declare readonly nativeGradient: true;
  declare readonly type: Kind;
  declare readonly geometry: GradientShapes[Kind];
  declare readonly stops: { offset: number; color: RGBA }[];

  constructor(type: Kind, geometry: GradientShapes[Kind]) {
    this.nativeGradient = true;
    this.type = type;
    this.geometry = geometry;
    this.stops = [];
  }

  addColorStop(offset: number, color: string) {
    const stop = Math.max(0, Math.min(1, Number(offset) || 0));
    this.stops.push({ offset: stop, color: parseColor(color) });
    this.stops.sort((a, b) => a.offset - b.offset);
  }

  ratioAt(x: number, y: number) {
    if (this.type === "linear") {
      const { x0, y0, x1, y1 } = this.geometry;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const lengthSquared = dx * dx + dy * dy;
      return lengthSquared > 1e-9 ? ((x - x0) * dx + (y - y0) * dy) / lengthSquared : 0;
    }
    const { x1, y1, r0, r1 } = this.geometry as GradientShapes["radial"];
    const span = Math.max(1e-6, r1 - r0);
    return (Math.hypot(x - x1, y - y1) - r0) / span;
  }

  colorAt(x: number, y: number): RGBA {
    if (this.stops.length === 0) return [0, 0, 0, 0];
    const ratio = Math.max(0, Math.min(1, this.ratioAt(x, y)));
    if (ratio <= this.stops[0].offset) return [...this.stops[0].color];
    const last = this.stops.at(-1)!;
    if (ratio >= last.offset) return [...last.color];
    for (let index = 1; index < this.stops.length; index += 1) {
      const right = this.stops[index];
      if (ratio > right.offset) continue;
      const left = this.stops[index - 1];
      const span = Math.max(1e-6, right.offset - left.offset);
      return mixColor(left.color, right.color, (ratio - left.offset) / span);
    }
    return [...last.color];
  }
}

export function styleColorAt(style: NativeStyle, x: number, y: number, alpha = 1): RGBA {
  const color = style?.nativeGradient ? style.colorAt(x, y) : parseColorCached(style);
  return [color[0], color[1], color[2], color[3] * alpha];
}
