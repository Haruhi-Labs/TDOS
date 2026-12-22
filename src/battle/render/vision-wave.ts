import type { BattleTeam } from "../../../shared/protocol/battle-state.types.js";
import type { BattleContext, MinimapRect } from "../render.types.js";

type Wave = BattleTeam["visionWaves"][number] & { readonly kind?: "koizumi" };
type Palette = ReadonlyMap<string, string> | null;

import { DEFAULT_WORLD_SIZE } from "../../../shared/game/foundation/constants.js";
import { clamp } from "../../../shared/game/foundation/math.js";

const TAU = Math.PI * 2;

function wavePalette(team: BattleTeam, wave: Wave, waveColorBySeat: Palette = null) {
  if (wave?.kind === "koizumi") return { band: "#ff526f" };
  const mapped = waveColorBySeat instanceof Map && team?.seat ? waveColorBySeat.get(team.seat) : null;
  if (mapped) return { band: mapped };
  return team?.seat === "B"
    ? { band: "#ff6f9f" }
    : { band: "#5ec8ff" };
}

function waveFrame(wave: Wave, elapsed: number) {
  const emittedAt = Number(wave?.emittedAt) || 0;
  const expiresAt = Number(wave?.expiresAt) || emittedAt;
  const age = elapsed - emittedAt;
  if (age < 0 || elapsed >= expiresAt) return null;
  const fadeIn = clamp(age / 0.09, 0, 1);
  const fadeOut = clamp((expiresAt - elapsed) / 0.16, 0, 1);
  return {
    age,
    radius: age * (Number(wave.speed) || 0),
    width: Math.max(1, Number(wave.width) || 1),
    alpha: fadeIn * fadeOut,
  };
}

function traceCircle(ctx: BattleContext, wave: Wave, radius: number) {
  ctx.beginPath();
  ctx.arc(wave.x, wave.y, Math.max(0, radius), 0, TAU);
}

function drawWave(ctx: BattleContext, team: BattleTeam, wave: Wave, elapsed: number, waveColorBySeat: Palette = null) {
  const frame = waveFrame(wave, elapsed);
  if (!frame || frame.radius <= 1 || frame.alpha <= 0) return;
  const palette = wavePalette(team, wave, waveColorBySeat);
  const phase = frame.age * 5.4 + (Number(wave.id) || 0) * 1.37;
  const breath = 0.5 + Math.sin(phase) * 0.5;

  ctx.save();
  ctx.globalCompositeOperation = "screen";

  // 共用圆形波带表现：朝仓显示视野覆盖，古泉用更醒目的红色显示眩晕波。
  ctx.globalAlpha = frame.alpha * (wave.kind === "koizumi" ? 0.16 + breath * 0.05 : 0.052 + breath * 0.018);
  ctx.strokeStyle = palette.band;
  ctx.lineWidth = frame.width;
  traceCircle(ctx, wave, frame.radius);
  ctx.stroke();
  ctx.restore();
}

export function drawAsakuraVisionWaves(ctx: BattleContext, teams: BattleTeam | readonly BattleTeam[], elapsed: number, worldSize: number = DEFAULT_WORLD_SIZE, options: { waveColorBySeat?: Palette } = {}) {
  const activeTeams: readonly BattleTeam[] = (Array.isArray(teams) ? teams : [teams]).filter(Boolean);
  if (activeTeams.length === 0) return;
  const waveColorBySeat = options?.waveColorBySeat || null;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, worldSize, worldSize);
  ctx.clip();
  for (const team of activeTeams) {
    for (const wave of [...(team.visionWaves || []), ...(team.koizumiImpactWaves || [])]) {
      drawWave(ctx, team, wave, elapsed, waveColorBySeat);
    }
  }
  ctx.restore();
}

export function drawAsakuraVisionWavesMinimap(
  ctx: BattleContext,
  teams: BattleTeam | readonly BattleTeam[],
  elapsed: number,
  rect: MinimapRect,
  worldSize: number = DEFAULT_WORLD_SIZE,
  options: { waveColorBySeat?: Palette } = {},
) {
  if (!rect) return;
  const activeTeams: readonly BattleTeam[] = (Array.isArray(teams) ? teams : [teams]).filter(Boolean);
  const waveColorBySeat = options?.waveColorBySeat || null;
  const scaleX = rect.width / worldSize;
  const scaleY = rect.height / worldSize;
  const radiusScale = Math.min(scaleX, scaleY);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  ctx.globalCompositeOperation = "screen";
  for (const team of activeTeams) {
    for (const wave of [...(team.visionWaves || []), ...(team.koizumiImpactWaves || [])]) {
      const palette = wavePalette(team, wave, waveColorBySeat);
      const frame = waveFrame(wave, elapsed);
      if (!frame || frame.radius <= 1 || frame.alpha <= 0) continue;
      const x = rect.x + wave.x * scaleX;
      const y = rect.y + wave.y * scaleY;
      ctx.globalAlpha = frame.alpha * 0.2;
      ctx.strokeStyle = palette.band;
      ctx.lineWidth = clamp(frame.width * radiusScale, 1.4, 6);
      ctx.beginPath();
      ctx.arc(x, y, frame.radius * radiusScale, 0, TAU);
      ctx.stroke();
    }
  }
  ctx.restore();
}
