import { DEFAULT_WORLD_SIZE } from "../../../shared/game/foundation/constants.js";
import { clamp } from "../../../shared/game/foundation/math.js";
import { characterShortName } from "../../i18n.js";
import { ensureBattleView } from "../battle-view.js";

const TAU = Math.PI * 2;
const LOGICAL = DEFAULT_WORLD_SIZE;

export function radarAngleAt(radar, elapsed) {
  const sampledAt = Number(radar?.sampledAt) || 0;
  const angularVelocity = Number(radar?.angularVelocity) || 0;
  // 显示状态通常落后于最新权威采样一小段时间。这里必须允许负时间差，才能把
  // 权威角度反推到当前显示时刻；若截成 0，扫线就会退化为 30Hz 逻辑帧或 15Hz 快照帧。
  return (Number(radar?.angle) || 0) + angularVelocity * ((Number(elapsed) || 0) - sampledAt);
}

function rayToRectEdge(x, y, angle, left, top, right, bottom) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const candidates = [];
  if (dx > 1e-6) candidates.push((right - x) / dx);
  if (dx < -1e-6) candidates.push((left - x) / dx);
  if (dy > 1e-6) candidates.push((bottom - y) / dy);
  if (dy < -1e-6) candidates.push((top - y) / dy);
  const distanceToEdge = Math.min(...candidates.filter((value) => value >= 0));
  return {
    x: x + dx * distanceToEdge,
    y: y + dy * distanceToEdge,
  };
}

function radarContactAlpha(contact, elapsed) {
  const detectedAt = Number(contact.detectedAt) || 0;
  const expiresAt = Number(contact.expiresAt) || detectedAt;
  if (elapsed < detectedAt || elapsed >= expiresAt) {
    return 0;
  }
  const age = elapsed - detectedAt;
  const fadeIn = clamp(age / 0.22, 0, 1);
  const fadeOut = clamp((expiresAt - elapsed) / 0.9, 0, 1);
  return fadeIn * fadeOut;
}

function traceWaterRipple(ctx, x, y, radiusX, radiusY, rotation, phase) {
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  ctx.beginPath();
  const segmentCount = 32;
  for (let index = 0; index <= segmentCount; index += 1) {
    const angle = (index / segmentCount) * TAU;
    const wobble = 1 + Math.sin(angle * 3 + phase) * 0.045 + Math.sin(angle * 7 - phase * 0.7) * 0.018;
    const localX = Math.cos(angle) * radiusX * wobble;
    const localY = Math.sin(angle) * radiusY * wobble;
    const px = x + localX * cosR - localY * sinR;
    const py = y + localX * sinR + localY * cosR;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawRadarDisturbance(ctx, contact, elapsed, alpha) {
  const age = Math.max(0, elapsed - (Number(contact.detectedAt) || 0));
  const uncertainty = clamp(Number(contact.uncertainty) || 40, 18, 220);
  const clarity = clamp(Number(contact.clarity) || 0.2, 0, 1);
  const seedPhase = (Number(contact.seed) || 0) * 0.00017;
  const rotation = seedPhase % TAU;
  const drift = Math.sin(age * 1.7 + seedPhase) * Math.min(7, uncertainty * 0.035);

  ctx.save();
  ctx.translate(drift * Math.cos(rotation), drift * Math.sin(rotation));
  ctx.globalCompositeOperation = "screen";
  ctx.lineCap = "round";
  for (let ring = 0; ring < 3; ring += 1) {
    const progress = clamp(age / 2.15 - ring * 0.13, 0, 1);
    if (progress <= 0) continue;
    const radius = 8 + progress * (22 + uncertainty * 0.13);
    traceWaterRipple(
      ctx,
      contact.x,
      contact.y,
      radius,
      radius * (0.3 + ring * 0.045),
      rotation + ring * 0.18,
      age * 2.2 + seedPhase + ring,
    );
    // 用低透明宽描边托住一条清晰细线，取代高开销的逐帧模糊滤镜。
    // 远距回波仍然柔和，但水面轮廓不会糊成光团。
    ctx.globalAlpha = alpha * (0.105 - ring * 0.014) * (1 - progress * 0.3);
    ctx.strokeStyle = ring === 0 ? "#6fc7d0" : "#4f9fab";
    ctx.lineWidth = 3.1 + (1 - clarity) * 0.9;
    ctx.stroke();
    ctx.globalAlpha = alpha * (0.36 - ring * 0.06) * (1 - progress * 0.32);
    ctx.strokeStyle = ring === 0 ? "#d5f6f2" : "#8bd7dc";
    ctx.lineWidth = 0.82 + (1 - clarity) * 0.38;
    ctx.stroke();
  }
  ctx.restore();
}

function traceRadarGhostHull(ctx, scale = 1) {
  ctx.beginPath();
  ctx.moveTo(15 * scale, 0);
  ctx.lineTo(-12 * scale, -8 * scale);
  ctx.lineTo(-6 * scale, 0);
  ctx.lineTo(-12 * scale, 8 * scale);
  ctx.closePath();
}

function drawRadarAfterimage(ctx, contact, elapsed, alpha) {
  const age = Math.max(0, elapsed - (Number(contact.detectedAt) || 0));
  const clarity = clamp(Number(contact.clarity) || 0.55, 0, 1);
  const uncertainty = clamp(Number(contact.uncertainty) || 24, 10, 140);
  const pulse = 0.5 + Math.sin(age * 5.2 + (Number(contact.seed) || 0) * 0.001) * 0.5;
  const scale = 0.78 + clarity * 0.18;

  ctx.save();
  ctx.translate(contact.x, contact.y);
  ctx.rotate(Number(contact.angle) || 0);
  ctx.globalCompositeOperation = "screen";
  ctx.lineJoin = "round";
  for (let echo = 2; echo >= 0; echo -= 1) {
    const trail = echo * (5 + uncertainty * 0.025);
    ctx.save();
    ctx.translate(-trail, Math.sin(age * 3.1 + echo) * (1.1 + echo * 0.45));
    ctx.globalAlpha = alpha * (0.12 + (2 - echo) * 0.13) * (0.7 + clarity * 0.3);
    ctx.fillStyle = "#91d9dc";
    ctx.strokeStyle = echo === 0 ? "#d9ffff" : "#83cad2";
    ctx.lineWidth = echo === 0 ? 1.35 : 0.9;
    traceRadarGhostHull(ctx, scale * (1 - echo * 0.045));
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = alpha * (0.2 + clarity * 0.18);
  ctx.strokeStyle = "#a6e4e6";
  ctx.lineWidth = 0.85;
  ctx.setLineDash([2.5, 5.5]);
  ctx.beginPath();
  ctx.ellipse(contact.x, contact.y, 20 + uncertainty * 0.11 + pulse * 2, 8 + uncertainty * 0.035, 0, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);

  const roleName = contact.characterId ? characterShortName(contact.characterId, "") : "";
  if (roleName) {
    ctx.globalAlpha = alpha * (0.5 + clarity * 0.38);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = "650 13px 'Noto Sans SC','PingFang SC',sans-serif";
    const textWidth = ctx.measureText(roleName).width;
    const labelY = contact.y + 16 + uncertainty * 0.035;
    ctx.fillStyle = "rgba(5, 20, 29, 0.58)";
    ctx.fillRect(contact.x - textWidth * 0.5 - 6, labelY - 2, textWidth + 12, 17);
    ctx.fillStyle = "#d9f8f5";
    ctx.fillText(roleName, contact.x, labelY);
  }
  ctx.restore();
}

// 玩家雷达消费私有消息头 radar；观战只消费各舰队公开 radarSweep。
// 私有回波不进入观战，也不跨队友合并或参与 visibleEnemyIds。
function drawDivinationPrediction(ctx, contact, alpha) {
  if (!Number.isFinite(contact.predictedX) || !Number.isFinite(contact.predictedY)) return;
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.strokeStyle = "#b9a1ff";
  ctx.globalAlpha = alpha * 0.56;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 5]);
  ctx.beginPath();
  ctx.moveTo(contact.x, contact.y);
  ctx.lineTo(contact.predictedX, contact.predictedY);
  ctx.stroke();
  ctx.setLineDash([]);

  const px = contact.predictedX;
  const py = contact.predictedY;
  ctx.strokeStyle = "#8ce8ff";
  ctx.fillStyle = "#efe7ff";
  ctx.globalAlpha = alpha * 0.78;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(px, py, 7, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(px - 10, py);
  ctx.lineTo(px + 10, py);
  ctx.moveTo(px, py - 10);
  ctx.lineTo(px, py + 10);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(px, py, 2.2, 0, TAU);
  ctx.fill();
  ctx.restore();
}

export function drawYukiRadar(ctx, frame) {
  const battleView = ensureBattleView(frame);
  const state = battleView.state;
  const spectating = Boolean(frame?.radarSweepOnly ? false : battleView.spectating);
  if (spectating) {
    // 观战同时呈现全部舰队的公开扫线，不读取任何私有回波，也不叠加虚假舰影。
    for (const team of battleView.orderedTeams) {
      if (!team?.radarSweep) continue;
      drawYukiRadar(ctx, {
        ...frame,
        battleView,
        ownTeam: team,
        radar: team.radarSweep,
        spectating: false,
        radarSweepOnly: true,
      });
    }
    return;
  }
  const sourceTeam = frame?.radarSweepOnly ? frame.ownTeam : battleView.controlledTeam;
  const radar = frame?.radarSweepOnly ? frame.radar : battleView.radar;
  if (!state || state.phase === "finished" || !radar?.active || !sourceTeam?.ships?.main?.alive) {
    return;
  }
  const source = sourceTeam.ships.main;
  const elapsed = Number(state.elapsed) || 0;
  const angle = radarAngleAt(radar, elapsed);
  const isDivination = radar.mode === "divination";
  const maxRadius = isDivination ? Math.max(1, Number(radar.maxRadius) || 480) : null;
  const edge = isDivination
    ? {
        x: source.x + Math.cos(angle) * maxRadius,
        y: source.y + Math.sin(angle) * maxRadius,
      }
    : rayToRectEdge(source.x, source.y, angle, 0, 0, LOGICAL, LOGICAL);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, LOGICAL, LOGICAL);
  ctx.clip();
  ctx.globalCompositeOperation = "screen";

  if (isDivination) {
    ctx.save();
    ctx.strokeStyle = "#b5a0ff";
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(source.x, source.y, maxRadius, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = 1;
    for (let i = 0; i < 16; i += 1) {
      const tickAngle = (i * TAU) / 16;
      const inner = maxRadius - (i % 4 === 0 ? 8 : 4);
      ctx.beginPath();
      ctx.moveTo(source.x + Math.cos(tickAngle) * inner, source.y + Math.sin(tickAngle) * inner);
      ctx.lineTo(source.x + Math.cos(tickAngle) * maxRadius, source.y + Math.sin(tickAngle) * maxRadius);
      ctx.stroke();
    }
    ctx.restore();
  }

  const rayDx = edge.x - source.x;
  const rayDy = edge.y - source.y;
  const rayLength = Math.max(1, Math.hypot(rayDx, rayDy));
  const normalX = -rayDy / rayLength;
  const normalY = rayDx / rayLength;

  // 资讯扫描束只保留一条高精度中央亮线；离散校准节点提供科技感，不再绘制两侧边轨。
  ctx.lineCap = "round";
  if (!isDivination && ctx.nativeWebGL && typeof ctx.drawRadarSweep === "function") {
    ctx.globalAlpha = 1;
    ctx.drawRadarSweep(source.x, source.y, edge.x, edge.y);
  } else {
    const rayGradient = ctx.createLinearGradient(source.x, source.y, edge.x, edge.y);
    if (isDivination) {
      rayGradient.addColorStop(0, "rgba(222, 206, 255, 0.85)");
      rayGradient.addColorStop(0.55, "rgba(148, 224, 255, 0.56)");
      rayGradient.addColorStop(1, "rgba(128, 118, 228, 0.08)");
    } else {
      rayGradient.addColorStop(0, "rgba(220, 255, 248, 0.82)");
      rayGradient.addColorStop(0.5, "rgba(126, 237, 224, 0.62)");
      rayGradient.addColorStop(1, "rgba(61, 170, 190, 0.08)");
    }
    ctx.strokeStyle = rayGradient;
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = isDivination ? 1.15 : 0.82;
    ctx.beginPath();
    ctx.moveTo(source.x, source.y);
    ctx.lineTo(edge.x, edge.y);
    ctx.stroke();
  }

  ctx.strokeStyle = "#b9f8ef";
  ctx.fillStyle = "#d9fff8";
  for (const [index, fraction] of [0.14, 0.28, 0.45, 0.64, 0.83].entries()) {
    const x = source.x + rayDx * fraction;
    const y = source.y + rayDy * fraction;
    const side = index % 2 === 0 ? 1 : -1;
    const tickInner = 2.1;
    const tickOuter = 7.2 + fraction * 2.8;
    ctx.globalAlpha = 0.54 - fraction * 0.24;
    ctx.lineWidth = 0.72;
    ctx.beginPath();
    ctx.moveTo(x + normalX * tickInner * side, y + normalY * tickInner * side);
    ctx.lineTo(x + normalX * tickOuter * side, y + normalY * tickOuter * side);
    ctx.lineTo(
      x + normalX * tickOuter * side - Math.cos(angle) * 3.2,
      y + normalY * tickOuter * side - Math.sin(angle) * 3.2,
    );
    ctx.stroke();
  }

  for (const [packetIndex, phaseOffset] of [0, 0.31, 0.67].entries()) {
    const packetFraction = (elapsed * 0.22 + phaseOffset) % 1;
    const packetX = source.x + rayDx * packetFraction;
    const packetY = source.y + rayDy * packetFraction;
    const packetRadius = 3.5 - packetFraction * 0.75;
    const packetPulse = 0.72 + Math.sin(elapsed * 7.5 + packetIndex * 2.1) * 0.28;
    ctx.globalAlpha = packetPulse * (0.72 - packetFraction * 0.38);
    ctx.lineWidth = 0.72;
    ctx.strokeStyle = "#bafff4";
    ctx.beginPath();
    ctx.moveTo(packetX - normalX * 6.4, packetY - normalY * 6.4);
    ctx.lineTo(packetX + normalX * 6.4, packetY + normalY * 6.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(packetX + Math.cos(angle) * packetRadius, packetY + Math.sin(angle) * packetRadius);
    ctx.lineTo(packetX + normalX * packetRadius, packetY + normalY * packetRadius);
    ctx.lineTo(packetX - Math.cos(angle) * packetRadius, packetY - Math.sin(angle) * packetRadius);
    ctx.lineTo(packetX - normalX * packetRadius, packetY - normalY * packetRadius);
    ctx.closePath();
    ctx.fill();
  }

  const sourcePulse = 0.5 + Math.sin(elapsed * 2.4) * 0.5;
  ctx.globalAlpha = 0.38;
  ctx.strokeStyle = "#a9ece4";
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.arc(source.x, source.y, 11 + sourcePulse * 2.5, angle + 0.35, angle + Math.PI * 1.65);
  ctx.stroke();
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.arc(source.x, source.y, 17 + sourcePulse * 2, angle + 1.1, angle + Math.PI * 1.25);
  ctx.stroke();
  ctx.restore();

  if (frame.radarSweepOnly) return;
  const visibleEnemyIds = battleView.visibleEnemyIds || new Set();
  for (const contact of radar.contacts || []) {
    if (!contact || visibleEnemyIds.has(contact.targetId)) {
      continue;
    }
    const alpha = radarContactAlpha(contact, elapsed);
    if (alpha <= 0) {
      continue;
    }
    if (contact.kind === "afterimage") {
      drawRadarAfterimage(ctx, contact, elapsed, alpha);
    } else {
      drawRadarDisturbance(ctx, contact, elapsed, alpha);
    }
    if (isDivination) {
      drawDivinationPrediction(ctx, contact, alpha);
    }
  }
}

// 移动端镜头一次只覆盖局部战场，因此在小地图保留克制的雷达扫线与回波。
// 小地图只把矩形映射交给雷达模块；私有几何与回波淡出逻辑不向通用渲染层泄漏。
export function drawYukiRadarMinimap(ctx, frame, rect) {
  const battleView = ensureBattleView(frame);
  const state = battleView.state;
  const ownTeam = battleView.controlledTeam;
  const radar = battleView.radar;
  if (
    battleView.spectating ||
    !state ||
    state.phase === "finished" ||
    !radar?.active ||
    !ownTeam?.ships?.main?.alive ||
    !rect
  ) {
    return;
  }

  const visibleEnemyIds = battleView.visibleEnemyIds || new Set();
  const source = ownTeam.ships.main;
  const elapsed = Number(state.elapsed) || 0;
  const sourceX = rect.x + (source.x / LOGICAL) * rect.width;
  const sourceY = rect.y + (source.y / LOGICAL) * rect.height;
  const angle = radarAngleAt(radar, elapsed);
  const isDivination = radar.mode === "divination";
  const maxRadius = isDivination ? Math.max(1, Number(radar.maxRadius) || 480) : null;
  const edge = isDivination
    ? {
        x: sourceX + Math.cos(angle) * (maxRadius / LOGICAL) * rect.width,
        y: sourceY + Math.sin(angle) * (maxRadius / LOGICAL) * rect.height,
      }
    : rayToRectEdge(sourceX, sourceY, angle, rect.x, rect.y, rect.x + rect.width, rect.y + rect.height);

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  ctx.globalCompositeOperation = "screen";
  if (isDivination) {
    ctx.globalAlpha = 0.24;
    ctx.strokeStyle = "#b5a0ff";
    ctx.lineWidth = 0.8;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.ellipse(
      sourceX,
      sourceY,
      (maxRadius / LOGICAL) * rect.width,
      (maxRadius / LOGICAL) * rect.height,
      0,
      0,
      TAU,
    );
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 0.26;
  ctx.strokeStyle = isDivination ? "#b9a1ff" : "#9be7df";
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(sourceX, sourceY);
  ctx.lineTo(edge.x, edge.y);
  ctx.stroke();
  ctx.globalAlpha = 0.34;
  ctx.beginPath();
  ctx.arc(sourceX, sourceY, 2.2, 0, TAU);
  ctx.stroke();

  for (const contact of radar.contacts || []) {
    if (!contact || visibleEnemyIds.has(contact.targetId)) continue;
    const alpha = radarContactAlpha(contact, elapsed);
    if (alpha <= 0) continue;
    const x = rect.x + (contact.x / LOGICAL) * rect.width;
    const y = rect.y + (contact.y / LOGICAL) * rect.height;
    ctx.globalAlpha = alpha * (contact.kind === "afterimage" ? 0.62 : 0.34);
    ctx.strokeStyle = contact.kind === "afterimage" ? "#d2f7ef" : "#7ccbd3";
    ctx.lineWidth = contact.kind === "afterimage" ? 1.1 : 0.75;
    ctx.beginPath();
    if (contact.kind === "afterimage") {
      ctx.moveTo(x + 3.5, y);
      ctx.lineTo(x - 2.5, y - 2.1);
      ctx.lineTo(x - 1.1, y);
      ctx.lineTo(x - 2.5, y + 2.1);
      ctx.closePath();
    } else {
      ctx.ellipse(x, y, 4.2, 1.7, 0, 0, TAU);
    }
    ctx.stroke();
    if (isDivination && Number.isFinite(contact.predictedX) && Number.isFinite(contact.predictedY)) {
      const px = rect.x + (contact.predictedX / LOGICAL) * rect.width;
      const py = rect.y + (contact.predictedY / LOGICAL) * rect.height;
      ctx.globalAlpha = alpha * 0.5;
      ctx.strokeStyle = "#8ce8ff";
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(px, py, 1.8, 0, TAU);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// showKnob:桌面端为选中航线画可拖拽的曲度旋钮与控制多边形(移动端不可拖,不画)
