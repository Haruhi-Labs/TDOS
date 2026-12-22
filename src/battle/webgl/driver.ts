import type { boundsForSubpaths } from "./geometry.js";

export type BattleGL = WebGLRenderingContext | WebGL2RenderingContext;
type AcquiredGL =
  | { gl: WebGLRenderingContext; mode: "webgl1"; webgl2: false }
  | { gl: WebGL2RenderingContext; mode: "webgl2"; webgl2: true };
export type GLMode = AcquiredGL["mode"];

export type ClipBounds = ReturnType<typeof boundsForSubpaths>;
interface DrawOptions {
  blend: GlobalCompositeOperation;
  clip: ClipBounds;
}
interface RadarOptions extends DrawOptions {
  length: number;
  alpha: number;
}
interface HuntKillOptions extends DrawOptions {
  progress: number;
  seed: number;
}
interface BatchOptions extends DrawOptions {
  _vertexOffset?: number;
  _vertexCount?: number;
}

export type DrawCommand = { vertices: number[] } & (
  | (BatchOptions & { kind: "color" })
  | (BatchOptions & { kind: "texture"; texture: WebGLTexture })
  | (RadarOptions & { kind: "radar" })
  | (HuntKillOptions & { kind: "hunt-kill" })
);

type Pipeline = "color" | "texture" | "radar" | "huntKill";
type StagingKey = `${Pipeline}Staging`;
type CapacityKey = `${Pipeline}BufferCapacity`;
type Uniform = WebGLUniformLocation | null;
type DriverResources = Record<StagingKey, Float32Array> & Record<CapacityKey, number> & {
  colorProgram: WebGLProgram;
  textureProgram: WebGLProgram;
  radarProgram: WebGLProgram;
  huntKillProgram: WebGLProgram | null;
  colorBuffer: WebGLBuffer;
  textureBuffer: WebGLBuffer;
  radarBuffer: WebGLBuffer;
  huntKillBuffer: WebGLBuffer | null;
  color: { position: number; color: number; resolution: Uniform };
  texture: { position: number; uv: number; color: number; resolution: Uniform; sampler: Uniform };
  radar: { position: number; coordinate: number; resolution: Uniform; length: Uniform; alpha: Uniform };
  huntKill: { position: number; local: number; resolution: Uniform; progress: Uniform; seed: Uniform } | null;
};

const CONTEXT_ATTRIBUTES = Object.freeze<WebGLContextAttributes>({
  alpha: false,
  antialias: true,
  depth: false,
  stencil: false,
  premultipliedAlpha: true,
  preserveDrawingBuffer: false,
  powerPreference: "high-performance",
});

const COLOR_VERTEX_WEBGL2 = `#version 300 es
in vec2 a_position;
in vec4 a_color;
uniform vec2 u_resolution;
out vec4 v_color;
void main() {
  vec2 clip = a_position / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_color = a_color;
}`;

const COLOR_FRAGMENT_WEBGL2 = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  outColor = vec4(v_color.rgb * v_color.a, v_color.a);
}`;

const COLOR_VERTEX_WEBGL1 = `
attribute vec2 a_position;
attribute vec4 a_color;
uniform vec2 u_resolution;
varying vec4 v_color;
void main() {
  vec2 clip = a_position / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_color = a_color;
}`;

const COLOR_FRAGMENT_WEBGL1 = `
precision mediump float;
varying vec4 v_color;
void main() {
  gl_FragColor = vec4(v_color.rgb * v_color.a, v_color.a);
}`;

const TEXTURE_VERTEX_WEBGL2 = `#version 300 es
in vec2 a_position;
in vec2 a_uv;
in vec4 a_color;
uniform vec2 u_resolution;
out vec2 v_uv;
out vec4 v_color;
void main() {
  vec2 clip = a_position / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color;
}`;

const TEXTURE_FRAGMENT_WEBGL2 = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
in vec2 v_uv;
in vec4 v_color;
out vec4 outColor;
void main() {
  vec4 sampleColor = texture(u_texture, v_uv) * v_color;
  outColor = vec4(sampleColor.rgb * sampleColor.a, sampleColor.a);
}`;

const TEXTURE_VERTEX_WEBGL1 = `
attribute vec2 a_position;
attribute vec2 a_uv;
attribute vec4 a_color;
uniform vec2 u_resolution;
varying vec2 v_uv;
varying vec4 v_color;
void main() {
  vec2 clip = a_position / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color;
}`;

const TEXTURE_FRAGMENT_WEBGL1 = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_texture;
varying vec2 v_uv;
varying vec4 v_color;
void main() {
  vec4 sampleColor = texture2D(u_texture, v_uv) * v_color;
  gl_FragColor = vec4(sampleColor.rgb * sampleColor.a, sampleColor.a);
}`;

// 雷达主扫线是全图高速旋转的长线。这里让片元着色器直接生成中央亮线，整条扫线
// 始终只提交一个四边形；校准节点和数据包仍走共享矢量绘制，避免恢复 CPU 路径开销。
const RADAR_VERTEX_WEBGL2 = `#version 300 es
in vec2 a_position;
in vec2 a_radarCoord;
uniform vec2 u_resolution;
out vec2 v_radarCoord;
void main() {
  vec2 clip = a_position / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_radarCoord = a_radarCoord;
}`;

const RADAR_FRAGMENT_WEBGL2 = `#version 300 es
precision highp float;
uniform float u_length;
uniform float u_alpha;
in vec2 v_radarCoord;
out vec4 outColor;

float band(float distanceToCenter, float halfWidth) {
  return 1.0 - smoothstep(halfWidth, halfWidth + 0.72, distanceToCenter);
}

void main() {
  float along = v_radarCoord.x;
  float across = v_radarCoord.y;
  float progress = clamp(along / max(1.0, u_length), 0.0, 1.0);
  vec3 rayColor = progress < 0.5
    ? mix(vec3(0.863, 1.0, 0.973), vec3(0.494, 0.929, 0.878), progress * 2.0)
    : mix(vec3(0.494, 0.929, 0.878), vec3(0.239, 0.667, 0.745), (progress - 0.5) * 2.0);
  float rayFade = progress < 0.5 ? mix(0.82, 0.62, progress * 2.0) : mix(0.62, 0.08, (progress - 0.5) * 2.0);

  float alpha = band(abs(across), 0.41) * 0.92 * rayFade * u_alpha;
  outColor = vec4(rayColor * alpha, alpha);
}`;

const RADAR_VERTEX_WEBGL1 = `
attribute vec2 a_position;
attribute vec2 a_radarCoord;
uniform vec2 u_resolution;
varying vec2 v_radarCoord;
void main() {
  vec2 clip = a_position / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_radarCoord = a_radarCoord;
}`;

const RADAR_FRAGMENT_WEBGL1 = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform float u_length;
uniform float u_alpha;
varying vec2 v_radarCoord;

float band(float distanceToCenter, float halfWidth) {
  return 1.0 - smoothstep(halfWidth, halfWidth + 0.72, distanceToCenter);
}

void main() {
  float along = v_radarCoord.x;
  float across = v_radarCoord.y;
  float progress = clamp(along / max(1.0, u_length), 0.0, 1.0);
  vec3 rayColor = progress < 0.5
    ? mix(vec3(0.863, 1.0, 0.973), vec3(0.494, 0.929, 0.878), progress * 2.0)
    : mix(vec3(0.494, 0.929, 0.878), vec3(0.239, 0.667, 0.745), (progress - 0.5) * 2.0);
  float rayFade = progress < 0.5 ? mix(0.82, 0.62, progress * 2.0) : mix(0.62, 0.08, (progress - 0.5) * 2.0);

  float alpha = band(abs(across), 0.41) * 0.92 * rayFade * u_alpha;
  gl_FragColor = vec4(rayColor * alpha, alpha);
}`;

// 三味线猎杀目标被击毁时的 WebGL2 专属程序化特效。冲击波、能量碎片与三道猫爪切痕
// 全部由单个四边形上的片元着色器生成，不上传逐帧纹理，也不会增加 CPU 粒子数量。
const HUNT_KILL_VERTEX_WEBGL2 = `#version 300 es
in vec2 a_position;
in vec2 a_local;
uniform vec2 u_resolution;
out vec2 v_local;
void main() {
  vec2 clip = a_position / u_resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_local = a_local;
}`;

const HUNT_KILL_FRAGMENT_WEBGL2 = `#version 300 es
precision highp float;
uniform float u_progress;
uniform float u_seed;
in vec2 v_local;
out vec4 outColor;

float band(float value, float center, float width) {
  return 1.0 - smoothstep(width, width + 0.018, abs(value - center));
}

void main() {
  vec2 p = v_local;
  float radius = length(p);
  float angle = atan(p.y, p.x);
  float progress = clamp(u_progress, 0.0, 1.0);
  float fade = pow(1.0 - progress, 1.28);
  float eased = 1.0 - pow(1.0 - progress, 3.0);

  float shockRadius = mix(0.12, 0.91, eased);
  float shock = band(radius, shockRadius, mix(0.048, 0.013, progress));
  float echo = band(radius, shockRadius * 0.72, 0.012) * (1.0 - progress);
  float core = (1.0 - smoothstep(0.0, mix(0.34, 0.08, progress), radius))
    * (1.0 - smoothstep(0.0, 0.24, progress));

  float angular = max(0.0, cos(angle * 11.0 + u_seed * 6.2831 + progress * 7.0));
  float shards = pow(angular, 18.0)
    * (1.0 - smoothstep(0.18, 0.82, radius))
    * smoothstep(0.04, 0.24, radius)
    * fade;

  // 三条斜向切痕先闪白，再被猩红能量拖曳拉开。
  float slashSpan = 1.0 - smoothstep(0.38, 0.96, abs(p.x + p.y) * 0.72);
  float slash0 = band(p.y - p.x * -0.72, -0.17, 0.018);
  float slash1 = band(p.y - p.x * -0.72, 0.00, 0.025);
  float slash2 = band(p.y - p.x * -0.72, 0.17, 0.018);
  float slashWindow = smoothstep(0.0, 0.08, progress) * (1.0 - smoothstep(0.62, 0.98, progress));
  float slashes = (slash0 + slash1 * 1.35 + slash2) * slashSpan * slashWindow;

  float turbulence = 0.5 + 0.5 * sin(radius * 46.0 - progress * 18.0 + angle * 5.0 + u_seed * 9.0);
  float mist = (1.0 - smoothstep(0.16, 0.88, radius)) * turbulence * fade * 0.13;

  float alpha = clamp(
    shock * 0.78 * fade
    + echo * 0.38 * fade
    + core * 1.15
    + shards * 0.72
    + slashes * 0.82
    + mist,
    0.0,
    1.0
  );
  vec3 crimson = mix(vec3(0.82, 0.015, 0.11), vec3(1.0, 0.24, 0.38), radius);
  vec3 hot = vec3(1.0, 0.88, 0.91);
  float heat = clamp(core + slashes * 0.75 + shock * 0.22, 0.0, 1.0);
  vec3 color = mix(crimson, hot, heat);
  outColor = vec4(color * alpha, alpha);
}`;

function compileShader(gl: BattleGL, type: GLenum, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("无法创建原生战场着色器");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || "未知编译错误";
    gl.deleteShader(shader);
    throw new Error(`原生战场着色器编译失败：${message}`);
  }
  return shader;
}

function createProgram(gl: BattleGL, vertexSource: string, fragmentSource: string) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) || "未知链接错误";
    gl.deleteProgram(program);
    throw new Error(`原生战场着色器链接失败：${message}`);
  }
  return program;
}

function sameClip(left: ClipBounds, right: ClipBounds) {
  if (!left && !right) return true;
  return Boolean(left && right
    && left.left === right.left
    && left.top === right.top
    && left.right === right.right
    && left.bottom === right.bottom);
}

function appendAll(target: number[], source: readonly number[]) {
  const base = target.length;
  const count = source.length;
  target.length = base + count;
  for (let i = 0; i < count; i += 1) {
    target[base + i] = source[i];
  }
}

export function appendColorCommand(
  commands: DrawCommand[], vertices: readonly number[], blend: GlobalCompositeOperation, clip: ClipBounds,
) {
  if (!vertices.length) return;
  const previous = commands.at(-1);
  if (previous?.kind === "color" && previous.blend === blend && sameClip(previous.clip, clip)) {
    appendAll(previous.vertices, vertices);
    return;
  }
  commands.push({ kind: "color", vertices: vertices.slice(), blend, clip: clip ? { ...clip } : null });
}

export function appendTextureCommand(
  commands: DrawCommand[], texture: WebGLTexture | null, vertices: readonly number[],
  blend: GlobalCompositeOperation, clip: ClipBounds,
) {
  if (!texture || !vertices.length) return;
  const previous = commands.at(-1);
  if (
    previous?.kind === "texture"
    && previous.texture === texture
    && previous.blend === blend
    && sameClip(previous.clip, clip)
  ) {
    appendAll(previous.vertices, vertices);
    return;
  }
  commands.push({ kind: "texture", texture, vertices: vertices.slice(), blend, clip: clip ? { ...clip } : null });
}

export function appendRadarCommand(commands: DrawCommand[], vertices: readonly number[], options: RadarOptions) {
  if (!vertices.length) return;
  commands.push({
    kind: "radar",
    vertices: [...vertices],
    blend: options.blend,
    clip: options.clip ? { ...options.clip } : null,
    length: options.length,
    alpha: options.alpha,
  });
}

export function appendHuntKillCommand(commands: DrawCommand[], vertices: readonly number[], options: HuntKillOptions) {
  if (!vertices.length) return;
  commands.push({
    kind: "hunt-kill",
    vertices: [...vertices],
    blend: options.blend,
    clip: options.clip ? { ...options.clip } : null,
    progress: options.progress,
    seed: options.seed,
  });
}

export function acquireBattleGl(
  canvas: HTMLCanvasElement,
  { preferWebGL1 = false, mode = "auto" }: { preferWebGL1?: boolean; mode?: GLMode | "auto" } = {},
): AcquiredGL | null {
  let gl = null;
  const requestedMode = preferWebGL1 ? "webgl1" : mode;
  if (requestedMode !== "webgl1") {
    gl = canvas.getContext("webgl2", CONTEXT_ATTRIBUTES);
    if (gl) return { gl, mode: "webgl2", webgl2: true };
    if (requestedMode === "webgl2") return null;
  }
  gl = canvas.getContext("webgl", CONTEXT_ATTRIBUTES);
  return gl ? { gl, mode: "webgl1", webgl2: false } : null;
}

export class NativeWebGLDriver {
  declare readonly gl: BattleGL;
  declare readonly canvas: HTMLCanvasElement;
  declare readonly webgl2: boolean;
  declare readonly maxTextureSize: number;
  declare readonly maxCanvasDimension: number;
  declare resources: DriverResources | null;
  declare stats: { drawCalls: number; triangles: number; textureUploads: number; huntShaderEffects: number };

  constructor(gl: BattleGL, canvas: HTMLCanvasElement, webgl2: boolean) {
    this.gl = gl;
    this.canvas = canvas;
    this.webgl2 = webgl2;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.maxCanvasDimension = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    this.resources = null;
    this.stats = { drawCalls: 0, triangles: 0, textureUploads: 0, huntShaderEffects: 0 };
    this.buildResources();
  }

  buildResources() {
    const gl = this.gl;
    const colorProgram = createProgram(
      gl,
      this.webgl2 ? COLOR_VERTEX_WEBGL2 : COLOR_VERTEX_WEBGL1,
      this.webgl2 ? COLOR_FRAGMENT_WEBGL2 : COLOR_FRAGMENT_WEBGL1,
    );
    const textureProgram = createProgram(
      gl,
      this.webgl2 ? TEXTURE_VERTEX_WEBGL2 : TEXTURE_VERTEX_WEBGL1,
      this.webgl2 ? TEXTURE_FRAGMENT_WEBGL2 : TEXTURE_FRAGMENT_WEBGL1,
    );
    const radarProgram = createProgram(
      gl,
      this.webgl2 ? RADAR_VERTEX_WEBGL2 : RADAR_VERTEX_WEBGL1,
      this.webgl2 ? RADAR_FRAGMENT_WEBGL2 : RADAR_FRAGMENT_WEBGL1,
    );
    const huntKillProgram = this.webgl2
      ? createProgram(gl, HUNT_KILL_VERTEX_WEBGL2, HUNT_KILL_FRAGMENT_WEBGL2)
      : null;
    this.resources = {
      colorProgram,
      textureProgram,
      radarProgram,
      huntKillProgram,
      colorBuffer: gl.createBuffer(),
      textureBuffer: gl.createBuffer(),
      radarBuffer: gl.createBuffer(),
      huntKillBuffer: this.webgl2 ? gl.createBuffer() : null,
      // 复用可扩容顶点暂存数组与显存容量记录，避免每帧每个 drawCall 反复分配 Float32Array 与 VBO。
      colorStaging: new Float32Array(16384),
      colorBufferCapacity: 0,
      textureStaging: new Float32Array(8192),
      textureBufferCapacity: 0,
      radarStaging: new Float32Array(128),
      radarBufferCapacity: 0,
      huntKillStaging: new Float32Array(128),
      huntKillBufferCapacity: 0,
      color: {
        position: gl.getAttribLocation(colorProgram, "a_position"),
        color: gl.getAttribLocation(colorProgram, "a_color"),
        resolution: gl.getUniformLocation(colorProgram, "u_resolution"),
      },
      texture: {
        position: gl.getAttribLocation(textureProgram, "a_position"),
        uv: gl.getAttribLocation(textureProgram, "a_uv"),
        color: gl.getAttribLocation(textureProgram, "a_color"),
        resolution: gl.getUniformLocation(textureProgram, "u_resolution"),
        sampler: gl.getUniformLocation(textureProgram, "u_texture"),
      },
      radar: {
        position: gl.getAttribLocation(radarProgram, "a_position"),
        coordinate: gl.getAttribLocation(radarProgram, "a_radarCoord"),
        resolution: gl.getUniformLocation(radarProgram, "u_resolution"),
        length: gl.getUniformLocation(radarProgram, "u_length"),
        alpha: gl.getUniformLocation(radarProgram, "u_alpha"),
      },
      huntKill: huntKillProgram ? {
        position: gl.getAttribLocation(huntKillProgram, "a_position"),
        local: gl.getAttribLocation(huntKillProgram, "a_local"),
        resolution: gl.getUniformLocation(huntKillProgram, "u_resolution"),
        progress: gl.getUniformLocation(huntKillProgram, "u_progress"),
        seed: gl.getUniformLocation(huntKillProgram, "u_seed"),
      } : null,
    };
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
  }

  beginFrame() {
    const gl = this.gl;
    this.stats = { drawCalls: 0, triangles: 0, textureUploads: 0, huntShaderEffects: 0 };
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0.02, 0.05, 0.09, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  applyBlend(mode: GlobalCompositeOperation) {
    const gl = this.gl;
    if (mode === "lighter") {
      gl.blendFunc(gl.ONE, gl.ONE);
    } else if (mode === "screen") {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    } else {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }

  applyClip(clip: ClipBounds) {
    const gl = this.gl;
    if (!clip) {
      gl.disable(gl.SCISSOR_TEST);
      return;
    }
    const left = Math.max(0, Math.floor(clip.left));
    const top = Math.max(0, Math.floor(clip.top));
    const right = Math.min(this.canvas.width, Math.ceil(clip.right));
    const bottom = Math.min(this.canvas.height, Math.ceil(clip.bottom));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(left, Math.max(0, this.canvas.height - bottom), Math.max(0, right - left), Math.max(0, bottom - top));
  }

  ensureStaging(stagingKey: StagingKey, neededFloats: number) {
    const res = this.resources!;
    let buf = res[stagingKey];
    if (buf.length < neededFloats) {
      let nextCap = Math.max(1024, buf.length);
      while (nextCap < neededFloats) nextCap *= 2;
      buf = new Float32Array(nextCap);
      res[stagingKey] = buf;
    }
    return buf;
  }

  uploadBuffer(buffer: WebGLBuffer, capacityKey: CapacityKey, staging: Float32Array, floatCount: number) {
    const gl = this.gl;
    const res = this.resources!;
    const view = staging.subarray(0, floatCount);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    if (res[capacityKey] < floatCount) {
      let nextCap = Math.max(1024, res[capacityKey] || 1024);
      while (nextCap < floatCount) nextCap *= 2;
      gl.bufferData(gl.ARRAY_BUFFER, nextCap * 4, gl.DYNAMIC_DRAW);
      res[capacityKey] = nextCap;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
  }

  present(commands: readonly DrawCommand[]) {
    const gl = this.gl;
    const res = this.resources;
    if (!res || !commands.length) return;
    const width = this.canvas.width;
    const height = this.canvas.height;

    // 预汇总本帧所有 color 与 texture 命令的顶点数据，单次上传 GPU，绘制阶段按 offset 切片提交。
    let totalColorFloats = 0;
    let totalTextureFloats = 0;
    for (let i = 0; i < commands.length; i += 1) {
      const cmd = commands[i];
      if (cmd.kind === "color") totalColorFloats += cmd.vertices.length;
      else if (cmd.kind === "texture") totalTextureFloats += cmd.vertices.length;
    }

    let colorStaging = null;
    if (totalColorFloats > 0) {
      colorStaging = this.ensureStaging("colorStaging", totalColorFloats);
      let cursor = 0;
      for (let i = 0; i < commands.length; i += 1) {
        const cmd = commands[i];
        if (cmd.kind !== "color") continue;
        cmd._vertexOffset = cursor / 6;
        cmd._vertexCount = cmd.vertices.length / 6;
        colorStaging.set(cmd.vertices, cursor);
        cursor += cmd.vertices.length;
      }
      this.uploadBuffer(res.colorBuffer, "colorBufferCapacity", colorStaging, totalColorFloats);
    }

    let textureStaging = null;
    if (totalTextureFloats > 0) {
      textureStaging = this.ensureStaging("textureStaging", totalTextureFloats);
      let cursor = 0;
      for (let i = 0; i < commands.length; i += 1) {
        const cmd = commands[i];
        if (cmd.kind !== "texture") continue;
        cmd._vertexOffset = cursor / 8;
        cmd._vertexCount = cmd.vertices.length / 8;
        textureStaging.set(cmd.vertices, cursor);
        cursor += cmd.vertices.length;
      }
      this.uploadBuffer(res.textureBuffer, "textureBufferCapacity", textureStaging, totalTextureFloats);
    }

    let activeProgram = null;
    let activeBlend = null;
    let activeClip = undefined;
    let activeTexture = null;
    let colorUniformReady = false;
    let textureUniformReady = false;
    let radarUniformReady = false;
    let huntUniformReady = false;

    for (let i = 0; i < commands.length; i += 1) {
      const command = commands[i];
      if (command.blend !== activeBlend) {
        this.applyBlend(command.blend);
        activeBlend = command.blend;
      }
      if (activeClip === undefined || !sameClip(activeClip, command.clip)) {
        this.applyClip(command.clip);
        activeClip = command.clip;
      }

      if (command.kind === "color") {
        if (activeProgram !== res.colorProgram) {
          gl.useProgram(res.colorProgram);
          gl.bindBuffer(gl.ARRAY_BUFFER, res.colorBuffer);
          gl.enableVertexAttribArray(res.color.position);
          gl.vertexAttribPointer(res.color.position, 2, gl.FLOAT, false, 24, 0);
          gl.enableVertexAttribArray(res.color.color);
          gl.vertexAttribPointer(res.color.color, 4, gl.FLOAT, false, 24, 8);
          if (!colorUniformReady) {
            gl.uniform2f(res.color.resolution, width, height);
            colorUniformReady = true;
          }
          activeProgram = res.colorProgram;
        }
        gl.drawArrays(gl.TRIANGLES, command._vertexOffset!, command._vertexCount!);
        this.stats.drawCalls += 1;
        this.stats.triangles += command._vertexCount! / 3;
      } else if (command.kind === "texture") {
        if (activeProgram !== res.textureProgram) {
          gl.useProgram(res.textureProgram);
          gl.bindBuffer(gl.ARRAY_BUFFER, res.textureBuffer);
          gl.enableVertexAttribArray(res.texture.position);
          gl.vertexAttribPointer(res.texture.position, 2, gl.FLOAT, false, 32, 0);
          gl.enableVertexAttribArray(res.texture.uv);
          gl.vertexAttribPointer(res.texture.uv, 2, gl.FLOAT, false, 32, 8);
          gl.enableVertexAttribArray(res.texture.color);
          gl.vertexAttribPointer(res.texture.color, 4, gl.FLOAT, false, 32, 16);
          if (!textureUniformReady) {
            gl.uniform2f(res.texture.resolution, width, height);
            gl.activeTexture(gl.TEXTURE0);
            gl.uniform1i(res.texture.sampler, 0);
            textureUniformReady = true;
          }
          activeProgram = res.textureProgram;
        }
        if (activeTexture !== command.texture) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, command.texture);
          activeTexture = command.texture;
        }
        gl.drawArrays(gl.TRIANGLES, command._vertexOffset!, command._vertexCount!);
        this.stats.drawCalls += 1;
        this.stats.triangles += command._vertexCount! / 3;
      } else if (command.kind === "radar") {
        const count = command.vertices.length;
        const staging = this.ensureStaging("radarStaging", count);
        staging.set(command.vertices, 0);
        this.uploadBuffer(res.radarBuffer, "radarBufferCapacity", staging, count);
        gl.useProgram(res.radarProgram);
        gl.enableVertexAttribArray(res.radar.position);
        gl.vertexAttribPointer(res.radar.position, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(res.radar.coordinate);
        gl.vertexAttribPointer(res.radar.coordinate, 2, gl.FLOAT, false, 16, 8);
        if (!radarUniformReady) {
          gl.uniform2f(res.radar.resolution, width, height);
          radarUniformReady = true;
        }
        gl.uniform1f(res.radar.length, Math.max(1, Number(command.length) || 1));
        gl.uniform1f(res.radar.alpha, Math.max(0, Math.min(1, Number(command.alpha) || 0)));
        gl.drawArrays(gl.TRIANGLES, 0, count / 4);
        activeProgram = res.radarProgram;
        this.stats.drawCalls += 1;
        this.stats.triangles += count / 12;
      } else if (command.kind === "hunt-kill") {
        if (!this.webgl2 || !res.huntKillProgram || !res.huntKillBuffer || !res.huntKill) continue;
        const count = command.vertices.length;
        const staging = this.ensureStaging("huntKillStaging", count);
        staging.set(command.vertices, 0);
        this.uploadBuffer(res.huntKillBuffer, "huntKillBufferCapacity", staging, count);
        gl.useProgram(res.huntKillProgram);
        gl.enableVertexAttribArray(res.huntKill.position);
        gl.vertexAttribPointer(res.huntKill.position, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(res.huntKill.local);
        gl.vertexAttribPointer(res.huntKill.local, 2, gl.FLOAT, false, 16, 8);
        if (!huntUniformReady) {
          gl.uniform2f(res.huntKill.resolution, width, height);
          huntUniformReady = true;
        }
        gl.uniform1f(res.huntKill.progress, Math.max(0, Math.min(1, Number(command.progress) || 0)));
        gl.uniform1f(res.huntKill.seed, Number(command.seed) || 0);
        gl.drawArrays(gl.TRIANGLES, 0, count / 4);
        activeProgram = res.huntKillProgram;
        this.stats.drawCalls += 1;
        this.stats.triangles += count / 12;
        this.stats.huntShaderEffects += 1;
      }
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  createTexture(source: TexImageSource, { flipY = true } = {}) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.stats.textureUploads += 1;
    return texture;
  }

  createAtlasTexture(width: number, height: number) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return texture;
  }

  uploadTextureRegion(texture: WebGLTexture, x: number, y: number, source: TexImageSource) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.stats.textureUploads += 1;
  }

  deleteTexture(texture: WebGLTexture | null) {
    if (texture) this.gl.deleteTexture(texture);
  }

  rebuild() {
    this.destroyResources();
    this.buildResources();
  }

  destroyResources() {
    if (!this.resources) return;
    const gl = this.gl;
    gl.deleteBuffer(this.resources.colorBuffer);
    gl.deleteBuffer(this.resources.textureBuffer);
    gl.deleteBuffer(this.resources.radarBuffer);
    if (this.resources.huntKillBuffer) gl.deleteBuffer(this.resources.huntKillBuffer);
    gl.deleteProgram(this.resources.colorProgram);
    gl.deleteProgram(this.resources.textureProgram);
    gl.deleteProgram(this.resources.radarProgram);
    if (this.resources.huntKillProgram) gl.deleteProgram(this.resources.huntKillProgram);
    this.resources = null;
  }

  destroy() {
    this.destroyResources();
    // SPA 切页或测试切换后主动归还上下文，避免浏览器保留多套战场 GPU 状态，
    // 达到上下文上限后偷偷驱逐仍在使用的 WebGL 场景。
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
