import type { NativeWebGLDriver } from "./driver.js";

type TextDriver = Pick<NativeWebGLDriver, "maxTextureSize" | "createTexture" | "deleteTexture">
  & Partial<Pick<NativeWebGLDriver, "createAtlasTexture" | "uploadTextureRegion">>;
type TextContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type TextCanvas = HTMLCanvasElement | OffscreenCanvas;

interface AtlasPage {
  texture: WebGLTexture;
  size: number;
  bytes: number;
  cursorX: number;
  cursorY: number;
  rowHeight: number;
  keys: Set<string>;
}

interface TextOptions {
  kind: "fill" | "stroke";
  text: string;
  font: string;
  style: string;
  lineWidth: number;
  letterSpacing: string;
  shadowColor: string;
  shadowBlur: number;
  scale: number;
  textureScale?: number;
}

export interface TextEntry {
  texture: WebGLTexture;
  atlasPage: AtlasPage | null;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  width: number;
  height: number;
  contentWidth: number;
  ascent: number;
  descent: number;
  padding: number;
  textureScale: number;
  bytes: number;
}

const MAX_TEXT_TEXTURES = 320;
const MAX_TEXT_BYTES = 32 * 1024 * 1024;
const ATLAS_PAGE_SIZE = 1024;
const ATLAS_MAX_GLYPH = 512;
const ATLAS_GUTTER = 2;

function createCanvas(width = 1, height = 1) {
  // 页面字形沿用文档的语言与字体环境；无 DOM 的渲染环境再使用 OffscreenCanvas。
  if (typeof document === "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function parseLetterSpacing(value: string) {
  const parsed = Number.parseFloat(String(value || "0"));
  return Number.isFinite(parsed) ? parsed : 0;
}

function drawSpacedText(
  ctx: TextContext, text: string, x: number, y: number, spacing: number, method: "strokeText" | "fillText",
) {
  if (!spacing || text.length < 2) {
    ctx[method](text, x, y);
    return;
  }
  let cursor = x;
  for (const character of text) {
    ctx[method](character, cursor, y);
    cursor += ctx.measureText(character).width + spacing;
  }
}

export class NativeTextCache {
  declare readonly driver: TextDriver;
  declare readonly measureCanvas: TextCanvas;
  declare readonly measureContext: TextContext;
  declare readonly rasterCanvas: TextCanvas;
  declare readonly rasterContext: TextContext;
  declare readonly entries: Map<string, TextEntry>;
  declare atlasPages: AtlasPage[];
  declare readonly maxBytes: number;
  declare bytes: number;
  declare inFrame: boolean;
  declare readonly used: Set<string>;
  declare readonly useAtlas: boolean;

  constructor(driver: TextDriver, { maxBytes = MAX_TEXT_BYTES } = {}) {
    this.driver = driver;
    this.measureCanvas = createCanvas();
    this.measureContext = this.measureCanvas.getContext("2d")!;
    this.rasterCanvas = createCanvas();
    this.rasterContext = this.rasterCanvas.getContext("2d")!;
    this.entries = new Map<string, TextEntry>();
    this.atlasPages = [];
    this.maxBytes = maxBytes;
    this.bytes = 0;
    this.inFrame = false;
    this.used = new Set<string>();
    this.useAtlas = typeof driver?.createAtlasTexture === "function" && typeof driver?.uploadTextureRegion === "function";
  }

  measure(text: string, font: string, letterSpacing = "0px") {
    const source = String(text ?? "");
    const spacing = parseLetterSpacing(letterSpacing);
    this.measureContext.font = font;
    const metrics = this.measureContext.measureText(source);
    // 零边距是合法测量值；仅缺少字形度量时兜底，并从 px 字号取值，避免把字重当字号。
    const fontSize = Number(this.measureContext.font.match(/(?:^|\s)(\d+(?:\.\d+)?)px(?:\s|\/|$)/)?.[1]) || 12;
    return {
      width: metrics.width + Math.max(0, source.length - 1) * spacing,
      ascent: Number.isFinite(metrics.actualBoundingBoxAscent) ? metrics.actualBoundingBoxAscent : Math.max(8, fontSize * 0.82),
      descent: Number.isFinite(metrics.actualBoundingBoxDescent) ? metrics.actualBoundingBoxDescent : Math.max(2, fontSize * 0.22),
    };
  }

  keyFor(options: TextOptions) {
    return [
      options.kind,
      options.text,
      options.font,
      options.style,
      options.lineWidth,
      options.letterSpacing,
      options.shadowColor,
      options.shadowBlur,
      options.textureScale,
    ].join("\u001f");
  }

  allocateAtlasSlot(pixelWidth: number, pixelHeight: number) {
    if (pixelWidth > ATLAS_MAX_GLYPH || pixelHeight > ATLAS_MAX_GLYPH) return null;
    const pageSize = Math.min(ATLAS_PAGE_SIZE, this.driver.maxTextureSize || ATLAS_PAGE_SIZE);
    const neededW = pixelWidth + ATLAS_GUTTER;
    const neededH = pixelHeight + ATLAS_GUTTER;
    if (neededW > pageSize || neededH > pageSize) return null;

    for (const page of this.atlasPages) {
      if (page.cursorX + neededW <= page.size && page.cursorY + neededH <= page.size) {
        const x = page.cursorX;
        const y = page.cursorY;
        page.cursorX += neededW;
        if (neededH > page.rowHeight) page.rowHeight = neededH;
        return { page, x, y };
      }
      const nextY = page.cursorY + page.rowHeight;
      if (nextY + neededH <= page.size) {
        page.cursorX = neededW;
        page.cursorY = nextY;
        page.rowHeight = neededH;
        return { page, x: 0, y: nextY };
      }
    }

    const pageBytes = pageSize * pageSize * 4;
    // 单页显存超出预算上限时不再分配新图集页，交由独立纹理走细粒度淘汰。
    if (pageBytes > this.maxBytes) return null;
    const texture = this.driver.createAtlasTexture!(pageSize, pageSize);
    const page = {
      texture,
      size: pageSize,
      bytes: pageBytes,
      cursorX: neededW,
      cursorY: 0,
      rowHeight: neededH,
      keys: new Set<string>(),
    };
    this.atlasPages.push(page);
    // 按图集页实际分配的 GPU 显存计账，确保预算约束与真实显存占用一致。
    this.bytes += pageBytes;
    return { page, x: 0, y: 0 };
  }

  get(options: TextOptions): TextEntry {
    // 整数密度档位避免平滑缩放每帧上传；既有的两倍采样作为最低精度保留。
    options = { ...options, textureScale: Math.max(2, Math.ceil(Number(options.scale) || 1)) };
    const key = this.keyFor(options);
    const cached = this.entries.get(key);
    if (cached) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      if (this.inFrame) this.used.add(key);
      return cached;
    }
    const metrics = this.measure(options.text, options.font, options.letterSpacing);
    const padding = Math.ceil(Math.max(3, options.shadowBlur * 1.5 + options.lineWidth + 2));
    const logicalWidth = Math.max(1, Math.ceil(metrics.width + padding * 2));
    const logicalHeight = Math.max(1, Math.ceil(metrics.ascent + metrics.descent + padding * 2));
    const textureScale = Math.min(options.textureScale!, (this.driver.maxTextureSize || 8192) / Math.max(logicalWidth, logicalHeight));
    const pixelWidth = Math.ceil(logicalWidth * textureScale);
    const pixelHeight = Math.ceil(logicalHeight * textureScale);

    const slot = this.useAtlas ? this.allocateAtlasSlot(pixelWidth, pixelHeight) : null;
    const surface = slot ? this.rasterCanvas : createCanvas(pixelWidth, pixelHeight);
    if (slot) {
      surface.width = pixelWidth;
      surface.height = pixelHeight;
    }
    const ctx = slot ? this.rasterContext : surface.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    ctx.scale(textureScale, textureScale);
    ctx.font = options.font;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.shadowColor = options.shadowColor || "transparent";
    ctx.shadowBlur = Math.max(0, options.shadowBlur || 0);
    const spacing = parseLetterSpacing(options.letterSpacing);
    const baseline = padding + metrics.ascent;
    if (options.kind === "stroke") {
      ctx.strokeStyle = options.style;
      ctx.lineWidth = Math.max(0.1, options.lineWidth || 1);
      drawSpacedText(ctx, options.text, padding, baseline, spacing, "strokeText");
    } else {
      ctx.fillStyle = options.style;
      drawSpacedText(ctx, options.text, padding, baseline, spacing, "fillText");
    }

    let texture;
    let u0 = 0;
    let v0 = 1;
    let u1 = 1;
    let v1 = 0;
    let atlasPage = null;
    if (slot) {
      atlasPage = slot.page;
      atlasPage.keys.add(key);
      texture = atlasPage.texture;
      this.driver.uploadTextureRegion!(texture, slot.x, slot.y, surface);
      u0 = slot.x / atlasPage.size;
      v0 = slot.y / atlasPage.size;
      u1 = (slot.x + pixelWidth) / atlasPage.size;
      v1 = (slot.y + pixelHeight) / atlasPage.size;
    } else {
      texture = this.driver.createTexture(surface);
    }

    const entryBytes = pixelWidth * pixelHeight * 4;
    const entry = {
      texture,
      atlasPage,
      u0,
      v0,
      u1,
      v1,
      width: logicalWidth,
      height: logicalHeight,
      contentWidth: metrics.width,
      ascent: metrics.ascent,
      descent: metrics.descent,
      padding,
      textureScale,
      bytes: atlasPage ? 0 : entryBytes,
    };
    this.entries.set(key, entry);
    if (!atlasPage) this.bytes += entryBytes;
    if (this.inFrame) this.used.add(key);
    this.prune();
    return entry;
  }

  beginFrame() { this.inFrame = true; this.used.clear(); }
  endFrame() { this.inFrame = false; this.used.clear(); this.prune(); }

  evictAtlasPage(page: AtlasPage) {
    this.driver.deleteTexture(page.texture);
    const idx = this.atlasPages.indexOf(page);
    if (idx >= 0) this.atlasPages.splice(idx, 1);
    this.bytes -= page.bytes;
    for (const pageKey of page.keys) {
      this.entries.delete(pageKey);
    }
    page.keys.clear();
  }

  prune() {
    if (this.bytes > this.maxBytes) {
      // 优先淘汰未在本帧使用的独立纹理，再按页回收无本帧引用的图集页，保证实际显存严格受控。
      for (const [oldestKey, oldest] of this.entries) {
        if (this.bytes <= this.maxBytes) break;
        if (oldest.atlasPage || this.used.has(oldestKey)) continue;
        this.driver.deleteTexture(oldest.texture);
        this.entries.delete(oldestKey);
        this.bytes -= oldest.bytes;
      }
      if (this.bytes > this.maxBytes && this.atlasPages.length > 0) {
        for (const page of [...this.atlasPages]) {
          if (this.bytes <= this.maxBytes) break;
          let pageInUse = false;
          for (const pageKey of page.keys) {
            if (this.used.has(pageKey)) {
              pageInUse = true;
              break;
            }
          }
          if (!pageInUse) this.evictAtlasPage(page);
        }
      }
    }
    for (const [oldestKey, oldest] of this.entries) {
      if (this.entries.size <= MAX_TEXT_TEXTURES) break;
      // GPU 尚未提交的本帧字形不能提前删除；提交后再完成预算回收。
      if (this.used.has(oldestKey)) continue;
      if (oldest.atlasPage) {
        oldest.atlasPage.keys.delete(oldestKey);
        this.entries.delete(oldestKey);
        if (oldest.atlasPage.keys.size === 0) {
          this.evictAtlasPage(oldest.atlasPage);
        }
      } else {
        this.driver.deleteTexture(oldest.texture);
        this.entries.delete(oldestKey);
        this.bytes -= oldest.bytes;
      }
    }
  }

  clear({ deleteTextures = true } = {}) {
    if (deleteTextures) {
      for (const page of this.atlasPages) this.driver.deleteTexture(page.texture);
      for (const entry of this.entries.values()) {
        if (!entry.atlasPage) this.driver.deleteTexture(entry.texture);
      }
    }
    this.atlasPages = [];
    this.entries.clear();
    this.used.clear();
    this.bytes = 0;
  }
}
