import { NativeGradient, parseColor, styleColorAt } from "./color.js";
import {
  boundsForSubpaths,
  radialRingTriangles,
  sampleEllipse,
  sampleQuadratic,
  triangulatePolygon,
  triangulateStroke,
} from "./geometry.js";
import {
  copyMatrix,
  identityMatrix,
  matrixScale,
  matrixMaxScale,
  multiplyMatrix,
  transformPoint,
} from "./matrix.js";
import {
  appendColorCommand,
  appendHuntKillCommand,
  appendRadarCommand,
  appendTextureCommand,
} from "./driver.js";
import { NativeTextCache } from "./text-cache.js";
import { drawNativeProjectileBatch } from "./projectile-batch.js";

import type { BattleState } from "../../../shared/protocol/battle-state.types.js";
import type { NativeStyle, RGBA } from "./color.js";
import type { Triangle } from "./geometry.js";
import type { AffineMatrix, Point } from "./matrix.js";
import type { ClipBounds, DrawCommand, NativeWebGLDriver } from "./driver.js";
import type { TextEntry } from "./text-cache.js";
import type { Projectile } from "./projectile-batch.js";

export type Star = Readonly<Point & { r: number; p: number }>;
export type HuntKillEffect = Pick<BattleState["shamisenHuntKillEffects"][number],
  "x" | "y" | "radius" | "life" | "maxLife" | "seed" | "id"
>;

interface NativeState {
  transform: AffineMatrix;
  clip: ClipBounds;
  lineDash: number[];
  fillStyle: NativeStyle;
  strokeStyle: NativeStyle;
  globalAlpha: number;
  globalCompositeOperation: GlobalCompositeOperation;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  lineDashOffset: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  letterSpacing: string;
  shadowColor: string;
  shadowBlur: number;
}

type Quad = [Point, Point, Point, Point];
interface Subpath {
  points: Point[] | null;
  closed: boolean;
  ellipse?: boolean;
  ellipseSpec?: (Omit<Parameters<typeof sampleEllipse>[0], "transform"> & { transform: AffineMatrix }) | null;
  ellipseQuad?: Quad | null;
}

type TextureImage = HTMLImageElement | HTMLCanvasElement | ImageBitmap | OffscreenCanvas;
type ImageRect = [x: number, y: number, width: number, height: number];

const TAU = Math.PI * 2;

function defaultState(): NativeState {
  return {
    transform: identityMatrix(),
    clip: null,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    lineDash: [],
    lineDashOffset: 0,
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    letterSpacing: "0px",
    shadowColor: "transparent",
    shadowBlur: 0,
  };
}

function cloneState(state: NativeState): NativeState {
  return {
    ...state,
    transform: copyMatrix(state.transform),
    clip: state.clip ? { ...state.clip } : null,
    lineDash: [...state.lineDash],
  };
}

function intersectBounds(left: ClipBounds, right: ClipBounds): ClipBounds {
  if (!left) return right ? { ...right } : null;
  if (!right) return { ...left };
  return {
    left: Math.max(left.left, right.left),
    top: Math.max(left.top, right.top),
    right: Math.min(left.right, right.right),
    bottom: Math.min(left.bottom, right.bottom),
  };
}

function styleAsCss(style: NativeStyle) {
  return typeof style === "string" ? style : "#ffffff";
}

function appendVertex(target: number[], point: Point, color: RGBA) {
  target.push(point.x, point.y, color[0], color[1], color[2], color[3]);
}

function appendTexturedVertex(target: number[], point: Point, u: number, v: number, colorOrAlpha: RGBA | number) {
  const color = Array.isArray(colorOrAlpha) ? colorOrAlpha : [1, 1, 1, colorOrAlpha];
  target.push(point.x, point.y, u, v, color[0], color[1], color[2], color[3]);
}

function polygonCenter(points: readonly Point[]) {
  const center = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
  center.x /= Math.max(1, points.length);
  center.y /= Math.max(1, points.length);
  return center;
}

function scaledTriangles(triangles: readonly Triangle[], center: Point, ratio: number): Triangle[] {
  return triangles.map((triangle) => triangle.map((point) => ({
    x: center.x + (point.x - center.x) * ratio,
    y: center.y + (point.y - center.y) * ratio,
  })) as Triangle);
}

function createSoftDiscImage(size = 64) {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const distance = Math.hypot(nx, ny);
      const alpha = Math.max(0, Math.min(1, (1.02 - distance) * size * 0.5));
      const offset = (y * size + x) * 4;
      pixels[offset] = 255;
      pixels[offset + 1] = 255;
      pixels[offset + 2] = 255;
      pixels[offset + 3] = Math.round(alpha * 255);
    }
  }
  return new ImageData(pixels, size, size);
}

export class NativeBattleContext {
  declare readonly canvas: HTMLCanvasElement;
  declare readonly driver: NativeWebGLDriver;
  declare readonly nativeWebGL: true;
  declare state: NativeState;
  declare readonly stack: NativeState[];
  declare readonly commands: DrawCommand[];
  declare path: Subpath[];
  declare currentSubpath: Subpath | null;
  declare readonly textCache: NativeTextCache;
  declare imageTextures: WeakMap<TextureImage, WebGLTexture>;
  declare readonly liveImageTextures: Set<WebGLTexture>;
  declare discTexture: WebGLTexture | null;
  declare frameStats: NativeWebGLDriver["stats"];

  constructor(canvas: HTMLCanvasElement, driver: NativeWebGLDriver) {
    this.canvas = canvas;
    this.driver = driver;
    this.nativeWebGL = true;
    this.state = defaultState();
    this.stack = [];
    this.commands = [];
    this.path = [];
    this.currentSubpath = null;
    this.textCache = new NativeTextCache(driver);
    this.imageTextures = new WeakMap<TextureImage, WebGLTexture>();
    this.liveImageTextures = new Set<WebGLTexture>();
    this.discTexture = driver.createTexture(createSoftDiscImage(), { flipY: false });
    this.frameStats = driver.stats;
  }

  get fillStyle() { return this.state.fillStyle; }
  set fillStyle(value: NativeStyle) { this.state.fillStyle = value; }
  get strokeStyle() { return this.state.strokeStyle; }
  set strokeStyle(value: NativeStyle) { this.state.strokeStyle = value; }
  get globalAlpha() { return this.state.globalAlpha; }
  set globalAlpha(value: number) { this.state.globalAlpha = Math.max(0, Math.min(1, Number(value) || 0)); }
  get globalCompositeOperation() { return this.state.globalCompositeOperation; }
  set globalCompositeOperation(value: GlobalCompositeOperation) { this.state.globalCompositeOperation = value || "source-over"; }
  get lineWidth() { return this.state.lineWidth; }
  set lineWidth(value: number) { this.state.lineWidth = Math.max(0, Number(value) || 0); }
  get lineCap() { return this.state.lineCap; }
  set lineCap(value: CanvasLineCap) { this.state.lineCap = value || "butt"; }
  get lineJoin() { return this.state.lineJoin; }
  set lineJoin(value: CanvasLineJoin) { this.state.lineJoin = value || "miter"; }
  get lineDashOffset() { return this.state.lineDashOffset; }
  set lineDashOffset(value: number) { this.state.lineDashOffset = Number(value) || 0; }
  get font() { return this.state.font; }
  set font(value: string) { this.state.font = String(value || "10px sans-serif"); }
  get textAlign() { return this.state.textAlign; }
  set textAlign(value: CanvasTextAlign) { this.state.textAlign = value || "start"; }
  get textBaseline() { return this.state.textBaseline; }
  set textBaseline(value: CanvasTextBaseline) { this.state.textBaseline = value || "alphabetic"; }
  get letterSpacing() { return this.state.letterSpacing; }
  set letterSpacing(value: string) { this.state.letterSpacing = String(value || "0px"); }
  get shadowColor() { return this.state.shadowColor; }
  set shadowColor(value: string) { this.state.shadowColor = value || "transparent"; }
  get shadowBlur() { return this.state.shadowBlur; }
  set shadowBlur(value: number) { this.state.shadowBlur = Math.max(0, Number(value) || 0); }

  beginFrame({ skipDriver = false } = {}) {
    this.textCache.beginFrame();
    this.commands.length = 0;
    this.path.length = 0;
    this.currentSubpath = null;
    this.stack.length = 0;
    this.state = defaultState();
    if (!skipDriver) this.driver.beginFrame();
  }

  present() {
    this.driver.present(this.commands);
    this.textCache.endFrame();
    this.frameStats = { ...this.driver.stats };
  }

  save() {
    this.stack.push(cloneState(this.state));
  }

  restore() {
    if (this.stack.length) this.state = this.stack.pop()!;
  }

  setTransform(matrix: AffineMatrix): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setTransform(a: number | AffineMatrix, b?: number, c?: number, d?: number, e?: number, f?: number) {
    if (typeof a === "object" && a) {
      this.state.transform = {
        a: Number(a.a) || 0,
        b: Number(a.b) || 0,
        c: Number(a.c) || 0,
        d: Number(a.d) || 0,
        e: Number(a.e) || 0,
        f: Number(a.f) || 0,
      };
      return;
    }
    this.state.transform = {
      a: Number(a) || 0,
      b: Number(b) || 0,
      c: Number(c) || 0,
      d: Number(d) || 0,
      e: Number(e) || 0,
      f: Number(f) || 0,
    };
  }

  resetTransform() {
    this.state.transform = identityMatrix();
  }

  getTransform() {
    return copyMatrix(this.state.transform);
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.state.transform = multiplyMatrix(this.state.transform, { a, b, c, d, e, f });
  }

  translate(x: number, y: number) {
    this.state.transform = multiplyMatrix(this.state.transform, {
      a: 1, b: 0, c: 0, d: 1, e: Number(x) || 0, f: Number(y) || 0,
    });
  }

  rotate(angle: number) {
    const cosine = Math.cos(Number(angle) || 0);
    const sine = Math.sin(Number(angle) || 0);
    this.state.transform = multiplyMatrix(this.state.transform, {
      a: cosine, b: sine, c: -sine, d: cosine, e: 0, f: 0,
    });
  }

  scale(x: number, y = x) {
    this.state.transform = multiplyMatrix(this.state.transform, {
      a: Number(x) || 0, b: 0, c: 0, d: Number(y) || 0, e: 0, f: 0,
    });
  }

  point(x: number, y: number) {
    return transformPoint(this.state.transform, Number(x) || 0, Number(y) || 0);
  }

  beginPath() {
    this.path = [];
    this.currentSubpath = null;
  }

  moveTo(x: number, y: number) {
    const point = this.point(x, y);
    const subpath = { points: [point], closed: false };
    this.path.push(subpath);
    this.currentSubpath = subpath;
  }

  lineTo(x: number, y: number) {
    const point = this.point(x, y);
    if (!this.currentSubpath) {
      this.moveTo(x, y);
      return;
    }
    this.currentSubpath.ellipseQuad = null;
    this.ensureSubpathPoints(this.currentSubpath).push(point);
  }

  quadraticCurveTo(controlX: number, controlY: number, x: number, y: number) {
    if (!this.currentSubpath || !this.ensureSubpathPoints(this.currentSubpath).length) {
      this.moveTo(controlX, controlY);
    }
    this.currentSubpath!.ellipseQuad = null;
    const points = this.ensureSubpathPoints(this.currentSubpath);
    const start = points.at(-1)!;
    const control = this.point(controlX, controlY);
    const end = this.point(x, y);
    points.push(...sampleQuadratic(start, control, end));
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, rotation: number, start: number, end: number, anticlockwise = false) {
    const safeCx = Number(cx) || 0;
    const safeCy = Number(cy) || 0;
    const safeRx = Math.max(0, Number(rx) || 0);
    const safeRy = Math.max(0, Number(ry) || 0);
    const safeRot = Number(rotation) || 0;
    const safeStart = Number(start) || 0;
    const safeEnd = Number(end) || 0;
    const full = Math.abs(safeEnd - safeStart) >= TAU - 1e-5;
    if (!this.currentSubpath && full) {
      // 小半径实心圆直接走软圆盘纹理四边形，延迟三角采样直到描边/大圆/渐变真正需要顶点时再计算。
      const center = this.point(safeCx, safeCy);
      const cosRotation = Math.cos(safeRot);
      const sinRotation = Math.sin(safeRot);
      const axisX = this.point(safeCx + cosRotation * safeRx, safeCy + sinRotation * safeRx);
      const axisY = this.point(safeCx - sinRotation * safeRy, safeCy + cosRotation * safeRy);
      const vx = axisX.x - center.x;
      const vy = axisX.y - center.y;
      const ux = axisY.x - center.x;
      const uy = axisY.y - center.y;
      const transformSnapshot = copyMatrix(this.state.transform);
      const subpath: Subpath = {
        points: null,
        closed: true,
        ellipse: true,
        ellipseSpec: {
          cx: safeCx,
          cy: safeCy,
          rx: safeRx,
          ry: safeRy,
          rotation: safeRot,
          start: safeStart,
          end: safeEnd,
          anticlockwise: Boolean(anticlockwise),
          transform: transformSnapshot,
        },
        ellipseQuad: [
          { x: center.x - vx - ux, y: center.y - vy - uy },
          { x: center.x + vx - ux, y: center.y + vy - uy },
          { x: center.x + vx + ux, y: center.y + vy + uy },
          { x: center.x - vx + ux, y: center.y - vy + uy },
        ],
      };
      this.path.push(subpath);
      this.currentSubpath = subpath;
      return;
    }
    const sampled = sampleEllipse({
      cx: safeCx,
      cy: safeCy,
      rx: safeRx,
      ry: safeRy,
      rotation: safeRot,
      start: safeStart,
      end: safeEnd,
      anticlockwise: Boolean(anticlockwise),
      transform: (x, y) => this.point(x, y),
    });
    const first = sampled.points[0];
    if (!this.currentSubpath) {
      const subpath = {
        points: sampled.points,
        closed: sampled.full,
        ellipse: sampled.full,
        ellipseQuad: null,
      };
      this.path.push(subpath);
      this.currentSubpath = subpath;
      return;
    }
    const points = this.ensureSubpathPoints(this.currentSubpath);
    if (points.length && first) {
      const latest = points.at(-1)!;
      if (Math.hypot(latest.x - first.x, latest.y - first.y) > 1e-5) points.push(first);
    }
    const startIndex = points.length && first === points.at(-1) ? 1 : 0;
    for (let i = startIndex; i < sampled.points.length; i += 1) points.push(sampled.points[i]);
    if (sampled.full) {
      this.currentSubpath.closed = true;
      this.currentSubpath.ellipse = true;
    }
  }

  ensureSubpathPoints(subpath: Subpath | null): Point[] {
    if (!subpath) return [];
    if (subpath.points) return subpath.points;
    if (subpath.ellipseSpec) {
      const spec = subpath.ellipseSpec;
      const m = spec.transform;
      subpath.points = sampleEllipse({
        cx: spec.cx,
        cy: spec.cy,
        rx: spec.rx,
        ry: spec.ry,
        rotation: spec.rotation,
        start: spec.start,
        end: spec.end,
        anticlockwise: spec.anticlockwise,
        transform: (x, y) => transformPoint(m, x, y),
      }).points;
      subpath.ellipseSpec = null;
      return subpath.points;
    }
    subpath.points = [];
    return subpath.points;
  }

  arc(cx: number, cy: number, radius: number, start: number, end: number, anticlockwise = false) {
    this.ellipse(cx, cy, radius, radius, 0, start, end, anticlockwise);
  }

  rect(x: number, y: number, width: number, height: number) {
    const subpath = {
      points: [
        this.point(x, y),
        this.point(x + width, y),
        this.point(x + width, y + height),
        this.point(x, y + height),
      ],
      closed: true,
    };
    this.path.push(subpath);
    this.currentSubpath = subpath;
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number) {
    if (!this.currentSubpath || !this.ensureSubpathPoints(this.currentSubpath).length) {
      this.moveTo(x1, y1);
      return;
    }
    this.currentSubpath.ellipseQuad = null;
    const points = this.ensureSubpathPoints(this.currentSubpath);
    const current = points.at(-1)!;
    const corner = this.point(x1, y1);
    const next = this.point(x2, y2);
    const safeRadius = Math.max(0, Number(radius) || 0) * matrixScale(this.state.transform);
    const firstLength = Math.hypot(current.x - corner.x, current.y - corner.y);
    const secondLength = Math.hypot(next.x - corner.x, next.y - corner.y);
    if (safeRadius <= 0 || firstLength < 1e-6 || secondLength < 1e-6) {
      this.currentSubpath.points!.push(corner);
      return;
    }
    const first = { x: (current.x - corner.x) / firstLength, y: (current.y - corner.y) / firstLength };
    const second = { x: (next.x - corner.x) / secondLength, y: (next.y - corner.y) / secondLength };
    const angle = Math.acos(Math.max(-1, Math.min(1, first.x * second.x + first.y * second.y)));
    const tangentLength = Math.min(firstLength, secondLength, safeRadius / Math.max(1e-5, Math.tan(angle * 0.5)));
    const tangentA = { x: corner.x + first.x * tangentLength, y: corner.y + first.y * tangentLength };
    const tangentB = { x: corner.x + second.x * tangentLength, y: corner.y + second.y * tangentLength };
    this.currentSubpath.points!.push(tangentA);
    this.currentSubpath.points!.push(...sampleQuadratic(tangentA, corner, tangentB));
  }

  closePath() {
    if (this.currentSubpath) this.currentSubpath.closed = true;
  }

  setLineDash(values: readonly number[]) {
    this.state.lineDash = Array.from(values || [], (value) => Math.max(0, Number(value) || 0));
  }

  getLineDash() {
    return [...this.state.lineDash];
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
    const start = this.point(x0, y0);
    const end = this.point(x1, y1);
    return new NativeGradient("linear", { x0: start.x, y0: start.y, x1: end.x, y1: end.y });
  }

  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
    const start = this.point(x0, y0);
    const end = this.point(x1, y1);
    const scale = matrixScale(this.state.transform);
    return new NativeGradient("radial", {
      x0: start.x,
      y0: start.y,
      r0: Math.max(0, Number(r0) || 0) * scale,
      x1: end.x,
      y1: end.y,
      r1: Math.max(0, Number(r1) || 0) * scale,
    });
  }

  pushTriangles(triangles: readonly Triangle[], style: NativeStyle, alpha = this.state.globalAlpha) {
    if (!triangles.length) return;
    const vertices: number[] = [];
    if (style?.nativeGradient) {
      for (let i = 0; i < triangles.length; i += 1) {
        const triangle = triangles[i];
        appendVertex(vertices, triangle[0], styleColorAt(style, triangle[0].x, triangle[0].y, alpha));
        appendVertex(vertices, triangle[1], styleColorAt(style, triangle[1].x, triangle[1].y, alpha));
        appendVertex(vertices, triangle[2], styleColorAt(style, triangle[2].x, triangle[2].y, alpha));
      }
    } else {
      const color = styleColorAt(style, 0, 0, alpha);
      const r = color[0], g = color[1], b = color[2], a = color[3];
      for (let i = 0; i < triangles.length; i += 1) {
        const t = triangles[i];
        vertices.push(
          t[0].x, t[0].y, r, g, b, a,
          t[1].x, t[1].y, r, g, b, a,
          t[2].x, t[2].y, r, g, b, a,
        );
      }
    }
    appendColorCommand(
      this.commands,
      vertices,
      this.state.globalCompositeOperation,
      this.state.clip,
    );
  }

  // 批量绘制静态背景星点，直接复用软圆盘纹理，避免每帧逐星触发路径创建与三角采样。
  drawStarBatch(stars: readonly Star[], elapsed: number) {
    if (!stars || !stars.length) return;
    const m = this.state.transform;
    const baseColor = parseColor("#b7dbff");
    const r = baseColor[0], g = baseColor[1], b = baseColor[2];
    const vertices: number[] = [];
    for (let i = 0; i < stars.length; i += 1) {
      const star = stars[i];
      const alpha = (0.24 + Math.sin(elapsed * 1.6 + star.p) * 0.24 + 0.34) * baseColor[3];
      const cx = m.a * star.x + m.c * star.y + m.e;
      const cy = m.b * star.x + m.d * star.y + m.f;
      const vx = m.a * star.r;
      const vy = m.b * star.r;
      const ux = m.c * star.r;
      const uy = m.d * star.r;
      const tlx = cx - vx - ux, tly = cy - vy - uy;
      const trx = cx + vx - ux, try_ = cy + vy - uy;
      const brx = cx + vx + ux, bry = cy + vy + uy;
      const blx = cx - vx + ux, bly = cy - vy + uy;
      vertices.push(
        tlx, tly, 0, 1, r, g, b, alpha,
        blx, bly, 0, 0, r, g, b, alpha,
        brx, bry, 1, 0, r, g, b, alpha,
        tlx, tly, 0, 1, r, g, b, alpha,
        brx, bry, 1, 0, r, g, b, alpha,
        trx, try_, 1, 1, r, g, b, alpha,
      );
    }
    appendTextureCommand(
      this.commands,
      this.discTexture,
      vertices,
      this.state.globalCompositeOperation,
      this.state.clip,
    );
  }

  pushTexturedQuad(
    texture: WebGLTexture | null, corners: Quad, color: RGBA,
    uv: [number, number, number, number] = [0, 0, 1, 1],
  ) {
    const [u0, v0, u1, v1] = uv;
    const [topLeft, topRight, bottomRight, bottomLeft] = corners;
    const vertices: number[] = [];
    appendTexturedVertex(vertices, topLeft, u0, v1, color);
    appendTexturedVertex(vertices, bottomLeft, u0, v0, color);
    appendTexturedVertex(vertices, bottomRight, u1, v0, color);
    appendTexturedVertex(vertices, topLeft, u0, v1, color);
    appendTexturedVertex(vertices, bottomRight, u1, v0, color);
    appendTexturedVertex(vertices, topRight, u1, v1, color);
    appendTextureCommand(
      this.commands,
      texture,
      vertices,
      this.state.globalCompositeOperation,
      this.state.clip,
    );
  }

  drawProjectileBatch(
    projectiles: readonly Projectile[], ownSeat: string | null,
    projectileColorBySeat: ReadonlyMap<string, string> | null = null,
  ) {
    drawNativeProjectileBatch(this, projectiles, ownSeat, projectileColorBySeat);
  }

  drawRadarSweep(sourceX: number, sourceY: number, edgeX: number, edgeY: number) {
    const source = this.point(sourceX, sourceY);
    const edge = this.point(edgeX, edgeY);
    const dx = edge.x - source.x;
    const dy = edge.y - source.y;
    const screenLength = Math.max(1e-6, Math.hypot(dx, dy));
    const logicalLength = Math.max(1e-6, Math.hypot(edgeX - sourceX, edgeY - sourceY));
    const nx = -dy / screenLength;
    const ny = dx / screenLength;
    const halfWidth = 1.2 * matrixScale(this.state.transform);
    const corners = [
      { x: source.x - nx * halfWidth, y: source.y - ny * halfWidth, along: 0, across: -1.2 },
      { x: source.x + nx * halfWidth, y: source.y + ny * halfWidth, along: 0, across: 1.2 },
      { x: edge.x + nx * halfWidth, y: edge.y + ny * halfWidth, along: logicalLength, across: 1.2 },
      { x: edge.x - nx * halfWidth, y: edge.y - ny * halfWidth, along: logicalLength, across: -1.2 },
    ];
    const vertices: number[] = [];
    for (const index of [0, 1, 2, 0, 2, 3]) {
      const point = corners[index];
      vertices.push(point.x, point.y, point.along, point.across);
    }
    appendRadarCommand(this.commands, vertices, {
      blend: this.state.globalCompositeOperation,
      clip: this.state.clip,
      length: logicalLength,
      alpha: this.state.globalAlpha,
    });
  }

  drawShamisenHuntKillEffect(effect: HuntKillEffect) {
    if (!this.driver.webgl2 || !effect) {
      return false;
    }
    const maxLife = Math.max(0.01, Number(effect.maxLife) || 1.65);
    const progress = Math.max(0, Math.min(1, 1 - (Number(effect.life) || 0) / maxLife));
    const radius = Math.max(12, Number(effect.radius) || 12);
    const extent = Math.max(92, radius * 8.5);
    const corners = [
      { ...this.point(effect.x - extent, effect.y - extent), u: -1, v: -1 },
      { ...this.point(effect.x + extent, effect.y - extent), u: 1, v: -1 },
      { ...this.point(effect.x + extent, effect.y + extent), u: 1, v: 1 },
      { ...this.point(effect.x - extent, effect.y + extent), u: -1, v: 1 },
    ];
    const vertices: number[] = [];
    for (const index of [0, 1, 2, 0, 2, 3]) {
      const point = corners[index];
      vertices.push(point.x, point.y, point.u, point.v);
    }
    appendHuntKillCommand(this.commands, vertices, {
      blend: "lighter",
      clip: this.state.clip,
      progress,
      seed: Number(effect.seed) || Number(effect.id) || 0,
    });
    return true;
  }

  shadowTriangles(triangles: readonly Triangle[]) {
    const shadow = parseColor(this.state.shadowColor);
    if (this.state.shadowBlur <= 0 || shadow[3] <= 0 || !triangles.length) return;
    const allPoints = triangles.flat();
    const center = polygonCenter(allPoints);
    const extent = Math.max(1, ...allPoints.map((point) => Math.hypot(point.x - center.x, point.y - center.y)));
    const scale = 1 + (this.state.shadowBlur * matrixScale(this.state.transform) * 0.6) / extent;
    this.pushTriangles(
      scaledTriangles(triangles, center, scale),
      this.state.shadowColor,
      this.state.globalAlpha * 0.22,
    );
  }

  fill() {
    if (
      this.path.length === 1
      && this.path[0]?.ellipseQuad
      && !this.state.fillStyle?.nativeGradient
    ) {
      const color = styleColorAt(this.state.fillStyle, 0, 0, this.state.globalAlpha);
      if (this.state.shadowBlur > 0 && parseColor(this.state.shadowColor)[3] > 0) {
        const corners = this.path[0].ellipseQuad;
        const center = polygonCenter(corners);
        const extent = Math.max(1, ...corners.map((point) => Math.hypot(point.x - center.x, point.y - center.y)));
        const ratio = 1 + (this.state.shadowBlur * matrixScale(this.state.transform) * 0.65) / extent;
        const shadowCorners = corners.map((point) => ({
          x: center.x + (point.x - center.x) * ratio,
          y: center.y + (point.y - center.y) * ratio,
        })) as Quad;
        this.pushTexturedQuad(
          this.discTexture,
          shadowCorners,
          styleColorAt(this.state.shadowColor, 0, 0, this.state.globalAlpha * 0.22),
        );
      }
      const corners = this.path[0].ellipseQuad;
      const diameter = Math.max(Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y), Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y));
      if (diameter > 64) {
        // 大光球直接生成最终像素，避免把小圆盘纹理放大成模糊边缘。
        const center = polygonCenter(corners);
        const points = this.ensureSubpathPoints(this.path[0]);
        const triangles: Triangle[] = points.slice(1).map((point, index) => [center, points[index], point]);
        this.pushTriangles(triangles, this.state.fillStyle);
      } else this.pushTexturedQuad(this.discTexture, corners, color);
      return;
    }
    const triangles: Triangle[] = [];
    for (const subpath of this.path) {
      const points = this.ensureSubpathPoints(subpath);
      if (!points || points.length < 3) continue;
      if (this.state.fillStyle?.nativeGradient && this.state.fillStyle.type === "radial" && subpath.ellipse) {
        const ratios = this.state.fillStyle.stops.map((stop) => stop.offset);
        triangles.push(...radialRingTriangles(points, ratios));
      } else {
        triangles.push(...triangulatePolygon(points));
      }
    }
    this.shadowTriangles(triangles);
    this.pushTriangles(triangles, this.state.fillStyle);
  }

  stroke() {
    const scale = matrixScale(this.state.transform);
    const options = {
      width: Math.max(0.01, this.state.lineWidth * scale),
      dash: this.state.lineDash.map((value) => value * scale),
      dashOffset: this.state.lineDashOffset * scale,
      lineCap: this.state.lineCap,
      lineJoin: this.state.lineJoin,
    };
    if (this.state.shadowBlur > 0 && parseColor(this.state.shadowColor)[3] > 0) {
      const glow = [];
      for (const subpath of this.path) {
        glow.push(...triangulateStroke(this.ensureSubpathPoints(subpath), {
          ...options,
          closed: subpath.closed,
          fastRing: subpath.ellipse,
          width: options.width + this.state.shadowBlur * scale * 0.7,
          lineCap: "round",
          lineJoin: "round",
        }));
      }
      this.pushTriangles(glow, this.state.shadowColor, this.state.globalAlpha * 0.2);
    }
    const triangles: Triangle[] = [];
    for (const subpath of this.path) {
      triangles.push(...triangulateStroke(this.ensureSubpathPoints(subpath), {
        ...options,
        closed: subpath.closed,
        fastRing: subpath.ellipse,
      }));
    }
    this.pushTriangles(triangles, this.state.strokeStyle);
  }

  fillRect(x: number, y: number, width: number, height: number) {
    const points = [
      this.point(x, y),
      this.point(x + width, y),
      this.point(x + width, y + height),
      this.point(x, y + height),
    ];
    const triangles: Triangle[] = [[points[0], points[1], points[2]], [points[0], points[2], points[3]]];
    this.shadowTriangles(triangles);
    this.pushTriangles(triangles, this.state.fillStyle);
  }

  strokeRect(x: number, y: number, width: number, height: number) {
    const previousPath = this.path;
    const previousSubpath = this.currentSubpath;
    this.path = [{
      points: [
        this.point(x, y),
        this.point(x + width, y),
        this.point(x + width, y + height),
        this.point(x, y + height),
      ],
      closed: true,
    }];
    this.currentSubpath = this.path[0];
    this.stroke();
    this.path = previousPath;
    this.currentSubpath = previousSubpath;
  }

  clearRect() {
    // 战场每帧由 beginFrame 清空；保留接口以兼容诊断代码。
  }

  clip() {
    for (const subpath of this.path) this.ensureSubpathPoints(subpath);
    const bounds = boundsForSubpaths(this.path);
    if (bounds) this.state.clip = intersectBounds(this.state.clip, bounds);
  }

  measureText(text: string) {
    const metrics = this.textCache.measure(String(text ?? ""), this.state.font, this.state.letterSpacing);
    return {
      width: metrics.width,
      actualBoundingBoxAscent: metrics.ascent,
      actualBoundingBoxDescent: metrics.descent,
    };
  }

  textTopLeft(entry: TextEntry, x: number, y: number) {
    const align = this.state.textAlign;
    let left = Number(x) || 0;
    if (align === "center") left -= entry.contentWidth * 0.5;
    else if (align === "right" || align === "end") left -= entry.contentWidth;
    left -= entry.padding;
    let top = Number(y) || 0;
    const contentHeight = entry.ascent + entry.descent;
    if (this.state.textBaseline === "top" || this.state.textBaseline === "hanging") {
      top -= entry.padding;
    } else if (this.state.textBaseline === "middle") {
      top -= contentHeight * 0.5 + entry.padding;
    } else if (this.state.textBaseline === "bottom" || this.state.textBaseline === "ideographic") {
      top -= contentHeight + entry.padding;
    } else {
      top -= entry.ascent + entry.padding;
    }
    return { left, top };
  }

  drawText(kind: "fill" | "stroke", text: string, x: number, y: number) {
    const style = kind === "stroke" ? this.state.strokeStyle : this.state.fillStyle;
    const entry = this.textCache.get({
      kind,
      text: String(text ?? ""),
      font: this.state.font,
      style: styleAsCss(style),
      lineWidth: this.state.lineWidth,
      letterSpacing: this.state.letterSpacing,
      shadowColor: this.state.shadowColor,
      shadowBlur: this.state.shadowBlur,
      scale: matrixMaxScale(this.state.transform),
    });
    const { left, top } = this.textTopLeft(entry, x, y);
    const topLeft = this.point(left, top);
    const topRight = this.point(left + entry.width, top);
    const bottomRight = this.point(left + entry.width, top + entry.height);
    const bottomLeft = this.point(left, top + entry.height);
    const u0 = entry.u0 ?? 0;
    const vTop = entry.v0 ?? 1;
    const u1 = entry.u1 ?? 1;
    const vBottom = entry.v1 ?? 0;
    const vertices: number[] = [];
    appendTexturedVertex(vertices, topLeft, u0, vTop, this.state.globalAlpha);
    appendTexturedVertex(vertices, bottomLeft, u0, vBottom, this.state.globalAlpha);
    appendTexturedVertex(vertices, bottomRight, u1, vBottom, this.state.globalAlpha);
    appendTexturedVertex(vertices, topLeft, u0, vTop, this.state.globalAlpha);
    appendTexturedVertex(vertices, bottomRight, u1, vBottom, this.state.globalAlpha);
    appendTexturedVertex(vertices, topRight, u1, vTop, this.state.globalAlpha);
    appendTextureCommand(
      this.commands,
      entry.texture,
      vertices,
      this.state.globalCompositeOperation,
      this.state.clip,
    );
  }

  fillText(text: string, x: number, y: number) {
    this.drawText("fill", text, x, y);
  }

  strokeText(text: string, x: number, y: number) {
    this.drawText("stroke", text, x, y);
  }

  textureForImage(image: TextureImage) {
    let texture = this.imageTextures.get(image);
    if (texture) return texture;
    if (!image || !image.width || !image.height) return null;
    texture = this.driver.createTexture(image);
    this.imageTextures.set(image, texture);
    this.liveImageTextures.add(texture);
    return texture;
  }

  drawImage(image: TextureImage, ...args: [number, number] | ImageRect | [...ImageRect, ...ImageRect]) {
    const texture = this.textureForImage(image);
    if (!texture) return;
    let sx = 0;
    let sy = 0;
    let sw = image.width;
    let sh = image.height;
    let dx;
    let dy;
    let dw;
    let dh;
    if (args.length === 2) {
      [dx, dy] = args;
      dw = image.width;
      dh = image.height;
    } else if (args.length === 4) {
      [dx, dy, dw, dh] = args;
    } else {
      [sx, sy, sw, sh, dx, dy, dw, dh] = args;
    }
    const u0 = sx / image.width;
    const v0 = 1 - sy / image.height;
    const u1 = (sx + sw) / image.width;
    const v1 = 1 - (sy + sh) / image.height;
    const topLeft = this.point(dx, dy);
    const topRight = this.point(dx + dw, dy);
    const bottomRight = this.point(dx + dw, dy + dh);
    const bottomLeft = this.point(dx, dy + dh);
    const vertices: number[] = [];
    appendTexturedVertex(vertices, topLeft, u0, v0, this.state.globalAlpha);
    appendTexturedVertex(vertices, bottomLeft, u0, v1, this.state.globalAlpha);
    appendTexturedVertex(vertices, bottomRight, u1, v1, this.state.globalAlpha);
    appendTexturedVertex(vertices, topLeft, u0, v0, this.state.globalAlpha);
    appendTexturedVertex(vertices, bottomRight, u1, v1, this.state.globalAlpha);
    appendTexturedVertex(vertices, topRight, u1, v0, this.state.globalAlpha);
    appendTextureCommand(
      this.commands,
      texture,
      vertices,
      this.state.globalCompositeOperation,
      this.state.clip,
    );
  }

  handleContextRestored() {
    this.textCache.clear({ deleteTextures: false });
    this.imageTextures = new WeakMap<TextureImage, WebGLTexture>();
    this.liveImageTextures.clear();
    this.discTexture = this.driver.createTexture(createSoftDiscImage(), { flipY: false });
  }

  destroy() {
    this.textCache.clear();
    for (const texture of this.liveImageTextures) this.driver.deleteTexture(texture);
    this.liveImageTextures.clear();
    this.driver.deleteTexture(this.discTexture);
    this.discTexture = null;
  }
}
