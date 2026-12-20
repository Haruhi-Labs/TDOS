// 外星魔法使·长门专属战场渲染：纳米僚机、木马劫持环、闪电链、冲击波与超粗激光。
import { DEFAULT_WORLD_SIZE } from "../../../shared/game/foundation/constants.js";
import { WIZARD_YUKI_CONFIG } from "../../../shared/game/characters/wizard-yuki/config.js";
import { clamp } from "../../../shared/game/foundation/math.js";
import { ensureBattleView } from "../battle-view.js";

const TAU = Math.PI * 2;
const LASER_CHARGE_SECONDS = WIZARD_YUKI_CONFIG.inferno.laser.chargeSeconds;
const LASER_DEFAULT_RADIUS = WIZARD_YUKI_CONFIG.inferno.laser.hitRadius;

function prefersReducedMotion() {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function findShip(team, shipId) {
  if (!team || shipId === undefined || shipId === null) return null;
  for (const ship of Object.values(team.ships || {})) {
    if (ship && ship.id === shipId) return ship;
  }
  for (const ship of team.extraShips || []) {
    if (ship && ship.id === shipId) return ship;
  }
  return null;
}

function sourceEffectVisible(battleView, team, effect) {
  if (battleView.isTeamVisibleWithoutFog(team.seat)) return true;
  if (effect.sourceShipId !== undefined && effect.sourceShipId !== null) {
    const source = findShip(team, effect.sourceShipId);
    if (source && battleView.isShipVisible(team, source)) return true;
  }
  return false;
}

function drawLightningEffect(ctx, effect, elapsed, reduced) {
  const x1 = Number(effect.x1) || 0;
  const y1 = Number(effect.y1) || 0;
  const x2 = Number(effect.x2) || 0;
  const y2 = Number(effect.y2) || 0;
  const startedAt = Number(effect.startedAt) || elapsed;
  const expiresAt = Number(effect.expiresAt) || (startedAt + 0.22);
  const life = Math.max(0.001, expiresAt - startedAt);
  const fade = clamp((expiresAt - elapsed) / life, 0, 1);
  if (fade <= 0) return;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / len;
  const ny = dx / len;
  const segments = 10;
  const seed = (Number(effect.id) || 1) * 1.73;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalCompositeOperation = "screen";

  const traceBolt = () => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < segments; i += 1) {
      const t = i / segments;
      const jitter = reduced
        ? (i % 2 === 0 ? 5 : -5)
        : Math.sin(seed + i * 2.9 + elapsed * 38) * 10 * (1 - Math.abs(t - 0.5));
      ctx.lineTo(x1 + dx * t + nx * jitter, y1 + dy * t + ny * jitter);
    }
    ctx.lineTo(x2, y2);
  };

  ctx.globalAlpha = fade * 0.45;
  ctx.strokeStyle = "#b58fff";
  ctx.lineWidth = 7;
  traceBolt();
  ctx.stroke();

  ctx.globalAlpha = fade * 0.95;
  ctx.strokeStyle = "#f2f0ff";
  ctx.lineWidth = 2.2;
  traceBolt();
  ctx.stroke();

  if (effect.blocked) {
    ctx.globalAlpha = fade * 0.9;
    ctx.strokeStyle = "#9beaff";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x2, y2, 9 + (1 - fade) * 8, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPulseRing(ctx, effect, elapsed, color, reduced) {
  const x = Number(effect.x) || 0;
  const y = Number(effect.y) || 0;
  const targetRadius = Math.max(10, Number(effect.radius) || 220);
  const startedAt = Number(effect.startedAt) || elapsed;
  const expiresAt = Number(effect.expiresAt) || (startedAt + 0.45);
  const duration = Math.max(0.001, expiresAt - startedAt);
  if (elapsed >= expiresAt) return;
  const progress = reduced ? 0.72 : clamp((elapsed - startedAt) / duration, 0, 1);
  if (progress >= 1 && !reduced) return;
  const fade = reduced ? 0.65 : 1 - progress;
  const radius = targetRadius * (0.22 + progress * 0.78);

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.strokeStyle = color;
  ctx.globalAlpha = fade * 0.7;
  ctx.lineWidth = effect.kind === "resonance_shock" ? 4.2 : 2.6;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.stroke();

  ctx.globalAlpha = fade * 0.28;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.arc(x, y, targetRadius, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawLaserCharge(ctx, effect, elapsed, reduced) {
  const x1 = Number(effect.x1) || 0;
  const y1 = Number(effect.y1) || 0;
  const x2 = Number(effect.x2) || 0;
  const y2 = Number(effect.y2) || 0;
  const halfWidth = Math.max(8, Number(effect.radius) || LASER_DEFAULT_RADIUS);
  const remaining = Math.max(0, Number(effect.remaining) || 0);
  const progress = clamp(1 - remaining / Math.max(0.001, LASER_CHARGE_SECONDS), 0, 1);

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / len;
  const ny = dx / len;
  const pulse = reduced ? 0.65 : 0.55 + Math.sin(elapsed * 22) * 0.25;

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  // 双边预警导轨，精确表达半宽 28 判定边界
  ctx.strokeStyle = "#b89aff";
  ctx.globalAlpha = 0.5 + progress * 0.35;
  ctx.lineWidth = 1.8;
  ctx.setLineDash([10, 6]);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x1 + nx * halfWidth * side, y1 + ny * halfWidth * side);
    ctx.lineTo(x2 + nx * halfWidth * side, y2 + ny * halfWidth * side);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // 充能进度填充
  ctx.globalAlpha = 0.14 + progress * 0.2;
  ctx.strokeStyle = "#8a7dff";
  ctx.lineWidth = halfWidth * 2 * (0.25 + progress * 0.75);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // 中心充能束
  ctx.globalAlpha = 0.75 * pulse;
  ctx.strokeStyle = "#e8f8ff";
  ctx.lineWidth = 2 + progress * 5;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // 舰首聚能环
  ctx.globalAlpha = 0.8;
  ctx.strokeStyle = "#9deeff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x1, y1, halfWidth * (1.2 - progress * 0.5), 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawLaserBeam(ctx, effect, elapsed, reduced) {
  const x1 = Number(effect.x1) || 0;
  const y1 = Number(effect.y1) || 0;
  const x2 = Number(effect.x2) || 0;
  const y2 = Number(effect.y2) || 0;
  const halfWidth = Math.max(8, Number(effect.radius) || LASER_DEFAULT_RADIUS);
  const wobble = reduced ? 1 : 0.94 + Math.sin(elapsed * 42) * 0.06;

  ctx.save();
  ctx.lineCap = "round";
  ctx.globalCompositeOperation = "screen";

  ctx.strokeStyle = "#7e68ff";
  ctx.globalAlpha = 0.36;
  ctx.lineWidth = halfWidth * 2.25 * wobble;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.strokeStyle = "#7ce8ff";
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = halfWidth * 1.42 * wobble;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.strokeStyle = "#ffffff";
  ctx.globalAlpha = 0.95;
  ctx.lineWidth = halfWidth * 0.66 * wobble;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  if (effect.blocked) {
    const sparkR = halfWidth * (reduced ? 0.95 : 0.9 + Math.sin(elapsed * 30) * 0.16);
    ctx.strokeStyle = "#b5f3ff";
    ctx.fillStyle = "#ffffff";
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(x2, y2, sparkR, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.arc(x2, y2, sparkR * 0.45, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

export function drawWizardYukiEffects(ctx, frame) {
  const battleView = ensureBattleView(frame);
  const state = battleView.state;
  if (!state) return;
  const elapsed = Number(state.elapsed) || 0;
  const reduced = prefersReducedMotion();

  for (const entry of battleView.teams) {
    const team = entry.team;
    const effects = team?.wizardInfernoEffects;
    if (!Array.isArray(effects) || effects.length === 0) continue;
    for (const effect of effects) {
      if (!effect || !sourceEffectVisible(battleView, team, effect)) continue;
      if (effect.kind === "lightning") {
        drawLightningEffect(ctx, effect, elapsed, reduced);
      } else if (effect.kind === "hijack_pulse") {
        drawPulseRing(ctx, effect, elapsed, "#b38eff", reduced);
      } else if (effect.kind === "resonance_shock") {
        drawPulseRing(ctx, effect, elapsed, "#7ce8ff", reduced);
      } else if (effect.kind === "laser_charge") {
        drawLaserCharge(ctx, effect, elapsed, reduced);
      } else if (effect.kind === "laser_beam") {
        drawLaserBeam(ctx, effect, elapsed, reduced);
      }
    }
  }
}

export function drawWizardYukiUnits(ctx, frame, rect = null) {
  const battleView = ensureBattleView(frame);
  const state = battleView.state;
  if (!state) return;
  const size = Number(state.world?.size) || DEFAULT_WORLD_SIZE;
  const elapsed = Number(state.elapsed) || 0;
  const reduced = prefersReducedMotion();

  ctx.save();
  if (rect) {
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.width, rect.height);
    ctx.clip();
  }

  for (const entry of battleView.teams) {
    const team = entry.team;
    if (!team) continue;
    const nanoIds = Array.isArray(team.nanoScoutIds) && team.nanoScoutIds.length > 0
      ? new Set(team.nanoScoutIds)
      : null;
    const hijackedIds = Array.isArray(team.hijackedDroneIds) && team.hijackedDroneIds.length > 0
      ? new Set(team.hijackedDroneIds)
      : null;
    if (!nanoIds && !hijackedIds) continue;

    const visibleWithoutFog = battleView.isTeamVisibleWithoutFog(entry.seat);
    const units = [...(team.scouts || []), ...(team.wingmen || [])];
    for (const unit of units) {
      if (!unit?.alive) continue;
      if (!visibleWithoutFog && !battleView.isEnemyVisible(unit.id)) continue;
      const isNano = Boolean(nanoIds?.has(unit.id));
      const isHijacked = Boolean(hijackedIds?.has(unit.id));
      if (!isNano && !isHijacked) continue;

      const x = rect ? rect.x + (unit.x / size) * rect.width : unit.x;
      const y = rect ? rect.y + (unit.y / size) * rect.height : unit.y;

      if (isNano) {
        if (rect) {
          ctx.fillStyle = "#b99bff";
          ctx.beginPath();
          ctx.arc(x, y, 2.2, 0, TAU);
          ctx.fill();
        } else {
          const angle = Number(unit.angle) || 0;
          const corePulse = reduced ? 2.2 : 1.9 + Math.sin(elapsed * 8 + (Number(unit.id) || 0)) * 0.45;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx.fillStyle = "#8a7dff";
          ctx.strokeStyle = "#8ce8ff";
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(7, 0);
          ctx.lineTo(-4, -6);
          ctx.lineTo(-1.5, 0);
          ctx.lineTo(-4, 6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#e8f8ff";
          ctx.beginPath();
          ctx.arc(0.5, 0, corePulse, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
      }

      if (isHijacked) {
        const ringR = rect ? 4 : Math.max(8, (Number(unit.radius) || 4.2) + 6);
        ctx.save();
        ctx.strokeStyle = "#c98cff";
        ctx.globalAlpha = reduced ? 0.85 : 0.65 + Math.sin(elapsed * 14 + (Number(unit.id) || 0)) * 0.25;
        ctx.lineWidth = rect ? 1.1 : 1.8;
        ctx.setLineDash(rect ? [2, 2] : [4, 3]);
        ctx.beginPath();
        ctx.arc(x, y, ringR, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }
  }

  ctx.restore();
}
