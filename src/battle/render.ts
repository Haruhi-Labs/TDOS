import type { BattleShip, BattleState, BattleTeam } from "../../shared/protocol/battle-state.types.js";
import type { ShipKey } from "../../shared/protocol/match-actions.js";
import type { BattleContext, BattleFrame, MinimapRect } from "./render.types.js";
import type { Star } from "./webgl/native-context.js";
import type { Point } from "./webgl/matrix.js";

type ShipLabel = NonNullable<ReturnType<typeof prepareShipNameLabel>>;

// 共享战场渲染层:单人(solo.js)与在线(online.js)共用的全部画布绘制代码。
//
// 约定:
//  - 所有绘制函数第一个参数是 ctx,战场数据一律显式传入,不读各模式自己的模块级状态;
//    单人传本地仿真序列化状态,在线传「插值快照 + 本地航线覆盖」合并后的显示状态,
//    渲染层不感知状态来源,这是两种模式表现保持一致的关键。
//  - 表现基准以单人版为权威;要给战场加视觉效果,只改这里,两种模式天然同步。
//  - solo.js / online.js 内不允许再出现与本文件同名的绘制函数(scripts/check-battle-drift.mjs 把关)。

import { DEFAULT_WORLD_SIZE } from "../../shared/game/foundation/constants.js";
import { FIRE_ARC_BANDS } from "../../shared/game/rules/combat-rules.js";
import { clamp, quadraticPoint } from "../../shared/game/foundation/math.js";
import { HARUHI_OTHERWORLDER_AURA_FORWARD_RADIUS_MULTIPLIER, HARUHI_OTHERWORLDER_AURA_HALF_WIDTH_RADIUS_MULTIPLIER, HARUHI_OTHERWORLDER_AURA_REAR_RADIUS_MULTIPLIER } from "../../shared/game/rules/contact-geometry.js";
import { CHARACTER_DEFS } from "../../shared/game/characters/catalog.js";
const BLADE_QUEEN_RANGE_MULTIPLIER = CHARACTER_DEFS.asakura.subSkill.rangeMultiplier;
import { characterShortName, localizeFloatingText, t } from "../i18n.js";
import { drawShipDestructionEffects, syncShipDestructionEffects } from "../ship-destruction-effects.js";
import { ensureBattleView } from "./battle-view.js";
import { drawYukiRadar, drawYukiRadarMinimap } from "./render/radar.js";
import {
  drawAsakuraVisionWaves,
  drawAsakuraVisionWavesMinimap,
} from "./render/vision-wave.js";
import { drawKoizumiOrb } from "./render/koizumi-orb.js";
import { drawBunnyStages, drawBunnyMarkers, bunnyShipVisible } from "./render/bunny-haruhi.js";
import {
  drawKoizumiBarrier,
  drawKoizumiBarrierImpacts,
  koizumiBarrierVisibleArcs,
} from "./render/koizumi-barrier.js";
import {
  drawShamisenHuntKillEffects,
  drawShamisenHuntMarkers,
  drawShamisenHuntMarkersMinimap,
} from "./render/shamisen-hunt.js";
import {
  drawHaruhiHeroPowerEffects,
  drawHaruhiHeroPowerShockIndicator,
} from "./render/haruhi-hero-power.js";

export { drawYukiRadar, drawYukiRadarMinimap };

const TAU = Math.PI * 2;
const LOGICAL = DEFAULT_WORLD_SIZE;

// 航线终点/控制点把手的可视半径,画布命中检测(routeHandleAtPoint)也用它,保证「看见多大就能点多大」
export const ROUTE_HANDLE_RADIUS = 11;

// 队伍的全部舰船:三条编制舰 + 技能产生的额外舰(如双子舰),额外舰同样可选中/有航线
function teamAllShips(team: BattleTeam) {
  if (!team || !team.ships) {
    return [];
  }
  return [...Object.values(team.ships), ...(team.extraShips || [])];
}

// 背景渐变不随帧变化,按 ctx 缓存,省去每帧重建
const backgroundGradientCache = new WeakMap<BattleContext, CanvasGradient>();

export function drawBackground(ctx: BattleContext, stars: readonly Star[], elapsed: number) {
  let gradient = backgroundGradientCache.get(ctx);
  if (!gradient) {
    gradient = ctx.createLinearGradient(0, 0, LOGICAL, LOGICAL);
    gradient.addColorStop(0, "#040d18");
    gradient.addColorStop(0.5, "#071423");
    gradient.addColorStop(1, "#050b14");
    backgroundGradientCache.set(ctx, gradient);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, LOGICAL, LOGICAL);

  if (typeof ctx.drawStarBatch === "function") {
    ctx.drawStarBatch(stars, elapsed);
    return;
  }
  for (const star of stars || []) {
    const alpha = 0.24 + Math.sin(elapsed * 1.6 + star.p) * 0.24 + 0.34;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#b7dbff";
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function drawZones(ctx: BattleContext, state: BattleState, selectedZoneId: BattleFrame["selectedZoneId"]) {
  if (!state || !state.zones) {
    return;
  }
  // 线框与战区编号分两轮提交，让 WebGL 线框合并为单次绘制调用，消除交错打断合批。
  for (const zone of state.zones) {
    const selected = zone.id === selectedZoneId;
    ctx.strokeStyle = selected ? "#4ec9ff99" : "#2d5d884f";
    ctx.lineWidth = selected ? 2 : 1;
    ctx.strokeRect(zone.x, zone.y, zone.width, zone.height);
  }
  ctx.font = "bold 14px 'Noto Sans SC', 'PingFang SC', sans-serif";
  for (const zone of state.zones) {
    const selected = zone.id === selectedZoneId;
    ctx.fillStyle = selected ? "#76d6ff" : "#5f8ab8";
    ctx.fillText(t("战区 {zone}", { zone: zone.id }), zone.x + 10, zone.y + 20);
  }
}

export function drawRoute(ctx: BattleContext, route: BattleShip["route"], selected: boolean, time: number = 0, showKnob = true, showHandles = true) {
  if (!route) {
    return;
  }

  const { p0, p1, p2 } = route;
  // 末段切线(二次贝塞尔在 t=1 的方向 ∝ p2-p1)→ 航向,用于终点箭头朝向
  let hx = p2.x - p1.x;
  let hy = p2.y - p1.y;
  if (Math.hypot(hx, hy) < 1e-3) {
    hx = p2.x - p0.x;
    hy = p2.y - p0.y;
  }
  const heading = Math.atan2(hy, hx);

  // 沿航线描一条二次曲线路径(供多次不同样式描边复用)
  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // 航线主体:渐变虚线 + 同步发光虚线,沿航向缓缓流动(轻盈好看,并传达方向)
  const dash = [11, 9];
  const dashOffset = -time * 28;

  // ① 发光虚线:宽而透明,让航线在星空背景上"浮起来"
  ctx.setLineDash(dash);
  ctx.lineDashOffset = dashOffset;
  ctx.lineWidth = selected ? 7.5 : 5;
  ctx.strokeStyle = selected ? "#39d8ff33" : "#39d8ff1f";
  tracePath();
  ctx.stroke();

  // ② 主虚线:从舰身青 → 目标薄荷的渐变
  const grad = ctx.createLinearGradient(p0.x, p0.y, p2.x, p2.y);
  grad.addColorStop(0, selected ? "#7ce6ff" : "#6fcdeecc");
  grad.addColorStop(1, selected ? "#a9f7d2" : "#86dcc0cc");
  ctx.lineWidth = selected ? 2.8 : 2.0;
  ctx.strokeStyle = grad;
  ctx.setLineDash(dash);
  ctx.lineDashOffset = dashOffset;
  tracePath();
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;

  if (selected) {
    // ④ 终点:目标十字标记(环 + 四向刻度 + 心点 + 航向箭头),清楚地读作"到这里"
    if (showHandles) drawTargetMarker(ctx, p2, heading, time);

    // ⑤ 进度点:沿曲线滑动的亮点,表示当前推进位置
    const progressPoint = quadraticPoint(p0, p1, p2, clamp(route.t || 0, 0, 1));
    ctx.fillStyle = "#39d8ff44";
    ctx.beginPath();
    ctx.arc(progressPoint.x, progressPoint.y, 6, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(progressPoint.x, progressPoint.y, 3, 0, TAU);
    ctx.fill();

    // ⑥ 控制点 + 控制多边形(仅桌面可拖拽):琥珀色"旋钮",一眼可抓
    if (showHandles && showKnob) {
      ctx.lineWidth = 1.1;
      ctx.strokeStyle = "#ffd9912e";
      ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.setLineDash([]);
      drawCurveKnob(ctx, p1);
    }
  }

  ctx.restore();
}

// 目标十字标记:柔光底 + 外环(带呼吸脉冲)+ 四向刻度 + 中心点 + 航向箭头
export function drawTargetMarker(ctx: BattleContext, p: Point, heading: number, time: number) {
  const r = ROUTE_HANDLE_RADIUS + 1;
  const pulse = 0.5 + 0.5 * Math.sin(time * 3.0);

  ctx.save();
  ctx.lineCap = "round";

  // 柔光底
  ctx.fillStyle = "#7df7c024";
  ctx.beginPath();
  ctx.arc(p.x, p.y, r + 5, 0, TAU);
  ctx.fill();

  // 外环(脉冲)
  ctx.strokeStyle = "#8af7c0";
  ctx.lineWidth = 2.2;
  ctx.globalAlpha = 0.75 + pulse * 0.25;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r + pulse * 2.2, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // 四向刻度
  ctx.strokeStyle = "#cfffe6";
  ctx.lineWidth = 1.8;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(p.x + ca * (r + 3), p.y + sa * (r + 3));
    ctx.lineTo(p.x + ca * (r + 7), p.y + sa * (r + 7));
    ctx.stroke();
  }

  // 中心点
  ctx.fillStyle = "#eafff5";
  ctx.beginPath();
  ctx.arc(p.x, p.y, 2.6, 0, TAU);
  ctx.fill();

  // 航向箭头(指向行进方向,落在环外)
  ctx.save();
  ctx.translate(p.x + Math.cos(heading) * (r + 11), p.y + Math.sin(heading) * (r + 11));
  ctx.rotate(heading);
  ctx.fillStyle = "#8af7c0";
  ctx.beginPath();
  ctx.moveTo(6, 0);
  ctx.lineTo(-4, -4.2);
  ctx.lineTo(-1.6, 0);
  ctx.lineTo(-4, 4.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

// 曲度控制旋钮:柔光底 + 琥珀环 + 中心点,读作"可拖拽手柄"
export function drawCurveKnob(ctx: BattleContext, p: Point) {
  ctx.save();
  ctx.fillStyle = "#ffd29120";
  ctx.beginPath();
  ctx.arc(p.x, p.y, ROUTE_HANDLE_RADIUS + 4, 0, TAU);
  ctx.fill();

  ctx.fillStyle = "#1b1305cc";
  ctx.beginPath();
  ctx.arc(p.x, p.y, ROUTE_HANDLE_RADIUS, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = "#ffd27a";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(p.x, p.y, ROUTE_HANDLE_RADIUS, 0, TAU);
  ctx.stroke();

  ctx.fillStyle = "#ffe6b0";
  ctx.beginPath();
  ctx.arc(p.x, p.y, 3.4, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function shipHullDrawScale(ship: BattleShip) {
  const baseScale = ship.key === "main" ? 0.72 : 0.62;
  const baseRadius = ship.key === "main" ? 10 : 9;
  return baseScale * ((ship.radius || baseRadius) / baseRadius);
}

// 刀锋女王光环:四段旋转猩红刀弧 + 脉动内圈柔光,标示朝仓进入无视碰撞的切割态
export function drawBladeQueenAura(ctx: BattleContext, ship: BattleShip) {
  const now = performance.now();
  const spin = now * 0.0065;
  const pulse = 0.6 + Math.sin(now * 0.012 + (ship.id || 0)) * 0.4;
  const r = (ship.radius + 7 + pulse * 3) * BLADE_QUEEN_RANGE_MULTIPLIER;
  ctx.save();
  ctx.translate(ship.x, ship.y);
  ctx.rotate(spin);
  ctx.lineCap = "round";
  ctx.strokeStyle = "#ff2d55";
  ctx.globalAlpha = 0.55 + pulse * 0.35;
  ctx.lineWidth = 2.2;
  for (let k = 0; k < 4; k += 1) {
    const a0 = (k / 4) * TAU;
    ctx.beginPath();
    ctx.arc(0, 0, r, a0, a0 + TAU * 0.16);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.16 * pulse;
  ctx.lineWidth = 3.4;
  ctx.strokeStyle = "#ff8aa0";
  ctx.beginPath();
  ctx.arc(0, 0, r - 2, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

// 异世界人支援可触发时，以舰首为尖端展开约五个舰体面积的弧形气场；冷却期间完全熄灭。
function drawHaruhiImpactReadyAura(ctx: BattleContext, ship: BattleShip) {
  const now = ship.bunnyHaruhi ? 0 : performance.now();
  const pulse = 0.5 + Math.sin(now * 0.0045 + (ship.id || 0)) * 0.5;
  const radius = Math.max(7, Number(ship.radius) || 9);
  const forward = radius * HARUHI_OTHERWORLDER_AURA_FORWARD_RADIUS_MULTIPLIER;
  const rear = radius * HARUHI_OTHERWORLDER_AURA_REAR_RADIUS_MULTIPLIER;
  const halfWidth = radius * HARUHI_OTHERWORLDER_AURA_HALF_WIDTH_RADIUS_MULTIPLIER;
  ctx.save();
  ctx.translate(ship.x, ship.y);
  ctx.rotate(ship.angle);
  const gradient = ctx.createLinearGradient(-rear, 0, forward, 0);
  gradient.addColorStop(0, "rgba(255,128,93,0)");
  gradient.addColorStop(0.22, "rgba(255,94,82,0.28)");
  gradient.addColorStop(0.7, "rgba(255,198,128,0.18)");
  gradient.addColorStop(1, "rgba(255,244,214,0.68)");
  ctx.globalAlpha = 0.64 + pulse * 0.2;
  ctx.fillStyle = gradient;
  ctx.strokeStyle = "#ff9b75";
  ctx.lineWidth = 1.1;
  ctx.shadowColor = "#ffbe63";
  ctx.shadowBlur = 10 + pulse * 7;
  ctx.beginPath();
  ctx.moveTo(forward, 0);
  ctx.quadraticCurveTo(radius * 3.15, -radius * 0.55, radius * 1.05, -halfWidth);
  ctx.quadraticCurveTo(-radius * 0.48, -halfWidth * 0.94, -rear, 0);
  ctx.quadraticCurveTo(-radius * 0.48, halfWidth * 0.94, radius * 1.05, halfWidth);
  ctx.quadraticCurveTo(radius * 3.15, radius * 0.55, forward, 0);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 0.38 + pulse * 0.22;
  ctx.stroke();

  // 两道向舰尾回卷的流线表现气场受高速前进拉伸，尖端始终与真实判定方向一致。
  ctx.globalAlpha = 0.3 + pulse * 0.25;
  ctx.strokeStyle = "#ffe1ba";
  ctx.lineWidth = 0.8;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(forward * 0.91, 0);
    ctx.quadraticCurveTo(radius * 2.3, side * radius * 0.8, -rear * 0.55, side * halfWidth * 0.48);
    ctx.stroke();
  }
  ctx.restore();
}

function drawHaruhiEsperOrb(ctx: BattleContext, orb: BattleTeam["haruhiFlagship"]["esperOrb"], still = false) {
  if (!orb) {
    return;
  }
  const now = still ? 0 : performance.now();
  const pulse = 0.5 + Math.sin(now * 0.006) * 0.5;
  const radius = Math.max(7, Number(orb.radius) || 9);
  const gradient = ctx.createRadialGradient(
    orb.x - radius * 0.25,
    orb.y - radius * 0.28,
    radius * 0.12,
    orb.x,
    orb.y,
    radius * 1.35,
  );
  gradient.addColorStop(0, "rgba(255,238,240,0.98)");
  gradient.addColorStop(0.25, "rgba(255,91,113,0.96)");
  gradient.addColorStop(0.72, "rgba(172,15,45,0.82)");
  gradient.addColorStop(1, "rgba(106,4,29,0)");

  ctx.save();
  ctx.shadowColor = "#ff355d";
  ctx.shadowBlur = 13 + pulse * 8;
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(orb.x, orb.y, radius * 1.35, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 0.18 + pulse * 0.08;
  ctx.strokeStyle = "#ff7088";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(orb.x, orb.y, Math.max(radius * 2, Number(orb.absorbRadius) || 0), 0, TAU);
  ctx.stroke();
  ctx.restore();
}

// 舰船下方的科技感角色名牌:半透明深色托底 + 队伍色 HUD 顶边线 + 辉光亮字 + 字距,大写更硬朗
// accent = 该舰队伍色(己方青/敌方红或多舰队配色),用于边框与辉光,区分阵营与玩家
function prepareShipNameLabel(ctx: BattleContext, ship: BattleShip, accent: string, prefixTag = "") {
  const name = characterShortName(ship.characterId, ship.characterName || ship.name || "");
  if (!name) {
    return null;
  }
  const base = ship.bunnyCompanion ? `${name} · ${t("伴随舰")}` : name;
  const label = String(prefixTag ? `${prefixTag} · ${base}` : base).toUpperCase();
  const cx = ship.x;
  const topY = ship.y + ship.radius + 9; // 舰体正下方,避开上方血条/能量条
  const fontSize = 12;
  const padX = 7;
  const padY = 3;
  const textW = ctx.measureText(label).width;
  const boxW = textW + padX * 2;
  const boxH = fontSize + padY * 2;
  const boxX = cx - boxW / 2;
  return { label, accent, cx, topY, padY, boxX, boxW, boxH };
}

function drawShipNameLabelBox(ctx: BattleContext, item: ShipLabel) {
  const { accent, topY, boxX, boxW, boxH } = item;
  const r = 3;
  // 圆角托底
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.moveTo(boxX + r, topY);
  ctx.arcTo(boxX + boxW, topY, boxX + boxW, topY + boxH, r);
  ctx.arcTo(boxX + boxW, topY + boxH, boxX, topY + boxH, r);
  ctx.arcTo(boxX, topY + boxH, boxX, topY, r);
  ctx.arcTo(boxX, topY, boxX + boxW, topY, r);
  ctx.closePath();
  ctx.fillStyle = "rgba(6,14,26,0.62)";
  ctx.fill();
  // 边框 + 顶边高光,取队伍色
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.5;
  ctx.stroke();
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(boxX + 3, topY + 0.5);
  ctx.lineTo(boxX + boxW - 3, topY + 0.5);
  ctx.stroke();
}

function drawShipNameLabelText(ctx: BattleContext, item: ShipLabel) {
  ctx.globalAlpha = 1;
  ctx.shadowColor = item.accent;
  ctx.shadowBlur = 5;
  ctx.fillStyle = "#eef6ff";
  ctx.fillText(item.label, item.cx, item.topY + item.padY);
}

// 批量绘制多艘舰船名牌：先统一绘制托底与边框（合并为单次颜色批次），再统一绘制文字（合并为单次图集批次）。
function drawShipNameLabelBatch(ctx: BattleContext, items: readonly { ship: BattleShip; color: string; prefixTag: string }[]) {
  if (!items.length) return;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = "600 12px 'Noto Sans SC','PingFang SC',sans-serif";
  if ("letterSpacing" in ctx) {
    ctx.letterSpacing = "1px";
  }
  const prepared = [];
  for (let i = 0; i < items.length; i += 1) {
    const spec = items[i];
    const info = prepareShipNameLabel(ctx, spec.ship, spec.color, spec.prefixTag);
    if (info) prepared.push(info);
  }
  for (let i = 0; i < prepared.length; i += 1) {
    drawShipNameLabelBox(ctx, prepared[i]);
  }
  for (let i = 0; i < prepared.length; i += 1) {
    drawShipNameLabelText(ctx, prepared[i]);
  }
  ctx.restore();
}

export function drawShipNameLabel(ctx: BattleContext, ship: BattleShip, accent: string, prefixTag = "") {
  drawShipNameLabelBatch(ctx, [{ ship, color: accent, prefixTag }]);
}

// 猫爪命中计数：抓痕槽位直接贴在舰体状态条上方，敌我双方使用同一快照字段。
// 每个槽位由三道短抓痕构成，点亮数量就是当前连击层数，不依赖文字与本地化。
function drawClawMarkCounter(ctx: BattleContext, ship: BattleShip) {
  const marks = ship?.clawMarks;
  const stacks = Math.max(0, Math.round(Number(marks?.stacks) || 0));
  if (!ship?.alive || stacks <= 0) {
    return;
  }
  const required = clamp(Math.round(Number(marks.required) || 4), 1, 5);
  const color = marks.color || "#ffd0e4";
  const slotWidth = 5.2;
  const totalWidth = required * slotWidth;
  const startX = ship.x - totalWidth * 0.5 + 1.2;
  const topY = ship.y - ship.radius - 20;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = 1.15;
  ctx.shadowColor = color;
  ctx.shadowBlur = 3;
  for (let slot = 0; slot < required; slot += 1) {
    const active = slot < stacks;
    ctx.globalAlpha = active ? 0.96 : 0.16;
    ctx.strokeStyle = active ? color : "#dbe7f2";
    const x = startX + slot * slotWidth;
    for (let cut = 0; cut < 3; cut += 1) {
      const offset = cut * 1.15;
      ctx.beginPath();
      ctx.moveTo(x + offset, topY + 4.2);
      ctx.lineTo(x + 2.1 + offset, topY);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawSilenceIndicator(ctx: BattleContext, ship: BattleShip) {
  if (!ship?.silenced) return;
  const now = ship.bunnyStageExposure?.inside ? 0 : performance.now();
  const pulse = 0.5 + Math.sin(now * 0.007 + Number(ship.id || 0)) * 0.5;
  ctx.save();
  ctx.translate(ship.x, ship.y);
  ctx.strokeStyle = `rgba(255,126,178,${0.55 + pulse * 0.22})`;
  ctx.shadowColor = "#ff5f9e";
  ctx.shadowBlur = 5 + pulse * 3;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([3, 4]);
  ctx.lineDashOffset = -now * 0.012;
  ctx.beginPath();
  ctx.arc(0, 0, ship.radius + 7, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-3.2, -3.2);
  ctx.lineTo(3.2, 3.2);
  ctx.moveTo(3.2, -3.2);
  ctx.lineTo(-3.2, 3.2);
  ctx.stroke();
  ctx.restore();
}

// forceName:观战模式下全部名牌常驻(观众没有"己方",需要清楚看到每艘舰是谁)
export function drawShip(ctx: BattleContext, ship: BattleShip, color: string, selected: boolean, attached: boolean, isEnemy = false, forceName = false, prefixTag = "", { skipLabel = false } = {}) {
  if (!ship || !ship.alive) {
    return;
  }

  if (ship.bladeQueen) {
    drawBladeQueenAura(ctx, ship);
  }
  if (ship.haruhiImpactReady || ship.bunnyHaruhi?.otherworlderReady) {
    drawHaruhiImpactReadyAura(ctx, ship);
  }

  const orbDrawn = drawKoizumiOrb(ctx, ship, { selected });
  if (!orbDrawn) {
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(ship.angle);

    const hullScale = shipHullDrawScale(ship);
    ctx.globalAlpha = attached ? 0.84 : 1;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(16 * hullScale, 0);
    ctx.lineTo(-13 * hullScale, -10 * hullScale);
    ctx.lineTo(-6 * hullScale, 0);
    ctx.lineTo(-13 * hullScale, 10 * hullScale);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "#ffffffaa";
    ctx.lineWidth = 1;
    ctx.stroke();

    if (selected) {
      ctx.strokeStyle = "#ffe084";
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.arc(0, 0, ship.radius + 4, 0, TAU);
      ctx.stroke();
    }

    ctx.restore();
  }

  const hpRatio = clamp((ship.hp || 0) / Math.max(1, ship.maxHp || 1), 0, 1);
  const energyRatio = clamp((ship.energy || 0) / Math.max(1, ship.maxEnergy || 1), 0, 1);
  const barWidth = Math.max(26, ship.radius * 2.5);
  const barLeft = ship.x - barWidth * 0.5;
  ctx.fillStyle = "#0f1f31";
  ctx.fillRect(barLeft, ship.y - ship.radius - 10, barWidth, 4);
  ctx.fillStyle = hpRatio > 0.35 ? "#72f5a8" : "#ff8a8a";
  ctx.fillRect(barLeft, ship.y - ship.radius - 10, barWidth * hpRatio, 4);
  ctx.fillStyle = "#10263d";
  ctx.fillRect(barLeft, ship.y - ship.radius - 4, barWidth, 3);
  ctx.fillStyle = "#6ad8ff";
  ctx.fillRect(barLeft, ship.y - ship.radius - 4, barWidth * energyRatio, 3);
  drawClawMarkCounter(ctx, ship);
  drawSilenceIndicator(ctx, ship);
  drawHaruhiHeroPowerShockIndicator(ctx, ship);

  // 名牌:己方与盟友「已出列/独立」舰船常驻显示(附着编队内的副舰不显示,避免挤成一团);
  // 敌方默认隐藏名字,仅当其角色名已永久确认(视野内施放技能或被长门雷达扫中)时才显示。
  if (!skipLabel && (forceName || (!attached && (!isEnemy || ship.nameRevealed)))) {
    drawShipNameLabel(ctx, ship, color, prefixTag);
  }
}

export function drawScout(ctx: BattleContext, scout: BattleTeam["scouts"][number], isOwnTeam: boolean, customColor: string | null = null) {
  if (!scout || !scout.alive) {
    return;
  }

  const strokeVision = customColor ? `${customColor}40` : (isOwnTeam ? "#8adfff40" : "#ffb7c040");
  const fillColor = customColor || (isOwnTeam ? "#9de8ff" : "#ffb7c0");

  if (Number.isFinite(scout.vision) && scout.vision > 0) {
    ctx.save();
    ctx.strokeStyle = strokeVision;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(scout.x, scout.y, scout.vision, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(scout.x, scout.y);
  ctx.rotate(scout.angle || 0);
  ctx.fillStyle = fillColor;
  ctx.beginPath();
  ctx.moveTo(5, 0);
  ctx.lineTo(0, -3);
  ctx.lineTo(-5, 0);
  ctx.lineTo(0, 3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawWingman(ctx: BattleContext, wingman: BattleTeam["wingmen"][number], isOwnTeam: boolean, customColor: string | null = null) {
  if (!wingman || !wingman.alive) {
    return;
  }
  ctx.save();
  ctx.translate(wingman.x, wingman.y);
  ctx.rotate(wingman.angle || 0);
  ctx.fillStyle = customColor || (isOwnTeam ? "#ffe7aa" : "#ffc6b3");
  ctx.beginPath();
  ctx.moveTo(6, 0);
  ctx.lineTo(-4, -3);
  ctx.lineTo(-2, 0);
  ctx.lineTo(-4, 3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawBeam(ctx: BattleContext, beam: BattleTeam["beams"][number]) {
  if (!beam) {
    return;
  }
  const phase = beam.phase || "fire";
  const maxLife = Math.max(0.001, Number(beam.maxLife) || (phase === "charge" ? 1.05 : 0.26));
  const alpha = clamp((beam.life || 0) / maxLife, 0, 1);
  if (alpha <= 0) {
    return;
  }

  if (phase === "charge") {
    const progress = Number.isFinite(beam.progress) ? clamp(beam.progress, 0, 1) : clamp(1 - alpha, 0, 1);
    const pulse = 0.55 + Math.sin(performance.now() * 0.02 + (beam.id || 0)) * 0.45;
    const glow = 9 + progress * 22 + pulse * 4;

    ctx.save();
    ctx.globalAlpha = 0.14 + progress * 0.28;
    ctx.strokeStyle = beam.color || "#8ef8ff";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(beam.x1, beam.y1);
    ctx.lineTo(beam.x2, beam.y2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.globalAlpha = 0.35 + progress * 0.4;
    ctx.beginPath();
    ctx.arc(beam.x1, beam.y1, glow, 0, TAU);
    ctx.strokeStyle = "#8ef8ff";
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.globalAlpha = 0.22 + progress * 0.45;
    ctx.beginPath();
    ctx.arc(beam.x1, beam.y1, 4.5 + pulse * 3.5, 0, TAU);
    ctx.fillStyle = "#dfffff";
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = beam.color || "#8ef8ff";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(beam.x1, beam.y1);
  ctx.lineTo(beam.x2, beam.y2);
  ctx.stroke();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = "#ffffff";
  ctx.globalAlpha = alpha * 0.7;
  ctx.stroke();
  ctx.restore();
}

export function drawProjectile(ctx: BattleContext, projectile: BattleState["projectiles"][number], isOwnTeam: boolean, mappedColor: string | null = null) {
  if (!projectile || !projectile.alive) {
    return;
  }
  const color = (mappedColor && projectile.visualKind !== "cat_paw")
    ? mappedColor
    : (projectile.color || (isOwnTeam ? "#9be8ff" : "#ffc0bd"));
  ctx.save();

  // 弹道尾迹:沿飞行反方向拖一段渐隐短线,高速弹更长;让 20Hz 快照下的子弹运动读起来连贯
  const speed = Number(projectile.speed) || 0;
  const dx = (projectile.targetX ?? projectile.x) - projectile.x;
  const dy = (projectile.targetY ?? projectile.y) - projectile.y;
  const dist = Math.hypot(dx, dy);
  if (speed > 0 && dist > 1e-3) {
    const trailLen = clamp(speed * 0.05, 6, 16);
    const tx = projectile.x - (dx / dist) * trailLen;
    const ty = projectile.y - (dy / dist) * trailLen;
    const grad = ctx.createLinearGradient(tx, ty, projectile.x, projectile.y);
    grad.addColorStop(0, "transparent");
    grad.addColorStop(1, color);
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(1.4, (projectile.radius || 2) * 0.9);
    ctx.lineCap = "round";
    ctx.globalAlpha = 0.75;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(projectile.x, projectile.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  if (projectile.visualKind === "cat_paw") {
    const angle = dist > 1e-3 ? Math.atan2(dy, dx) : 0;
    ctx.translate(projectile.x, projectile.y);
    ctx.rotate(angle + Math.PI * 0.5);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.ellipse(0, 1.3, 3.1, 2.5, 0, 0, TAU);
    ctx.fill();
    for (const toe of [[-2.8, -1.5], [-1, -2.8], [1, -2.8], [2.8, -1.5]]) {
      ctx.beginPath();
      ctx.ellipse(toe[0], toe[1], 1.05, 1.3, 0, 0, TAU);
      ctx.fill();
    }
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(projectile.x, projectile.y, projectile.radius || 2, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawProjectiles(ctx: BattleContext, projectiles: BattleState["projectiles"], ownSeat: string | null, projectileColorBySeat: ReadonlyMap<string, string> | null = null) {
  if (ctx?.nativeWebGL && typeof ctx.drawProjectileBatch === "function") {
    ctx.drawProjectileBatch(projectiles, ownSeat, projectileColorBySeat);
    return;
  }
  for (const projectile of projectiles || []) {
    if (!projectile?.alive) continue;
    const mappedColor = projectileColorBySeat instanceof Map
      ? projectileColorBySeat.get(projectile.teamSeat) || null
      : null;
    drawProjectile(ctx, projectile, projectile.teamSeat === ownSeat, mappedColor);
  }
}

export function drawBurst(ctx: BattleContext, burst: BattleState["bursts"][number]) {
  if (!burst) {
    return;
  }
  const alpha = clamp((burst.life || 0) / 0.35, 0, 1);
  if (alpha <= 0) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(burst.x, burst.y, burst.radius || 7, 0, TAU);
  ctx.strokeStyle = burst.color || "#ffdb9b";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

export function drawFloatingText(ctx: BattleContext, label: BattleState["floatingTexts"][number]) {
  if (!label) {
    return;
  }
  const maxLife = Math.max(0.1, Number(label.maxLife) || 0.8);
  const alpha = clamp((label.life || 0) / maxLife, 0, 1);
  if (alpha <= 0) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = label.color || "#ffd178";
  if (label.emphasis === "announcement") {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 42px 'Noto Sans SC', 'PingFang SC', sans-serif";
    ctx.lineJoin = "round";
    ctx.lineWidth = 8;
    ctx.strokeStyle = "rgba(4, 9, 20, 0.82)";
    ctx.shadowColor = label.color || "#ffe59a";
    ctx.shadowBlur = 18;
    ctx.strokeText(localizeFloatingText(label), label.x, label.y);
  } else {
    ctx.font = "bold 12px 'Noto Sans SC', 'PingFang SC', sans-serif";
  }
  ctx.fillText(localizeFloatingText(label), label.x, label.y);
  ctx.restore();
}

export function drawSelectedVisionCircle(ctx: BattleContext, team: BattleTeam, shipKey: ShipKey | null) {
  if (!team || !team.ships) {
    return;
  }
  const selected = team.ships[shipKey!];
  if (!selected || !selected.alive || !selected.vision) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = "#8adfff3a";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(selected.x, selected.y, selected.vision, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

// 观战专用:整支舰队的视野圈,让观众直观看到双方侦察态势
export function drawTeamVisionCircles(ctx: BattleContext, team: BattleTeam, color: string) {
  if (!team || !team.ships) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  for (const ship of teamAllShips(team)) {
    if (!ship || !ship.alive || !ship.vision) {
      continue;
    }
    ctx.beginPath();
    ctx.arc(ship.x, ship.y, ship.vision, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFireArcBand(ctx: BattleContext, ship: BattleShip, startDeg: number, endDeg: number, outerRadius: number, innerRadius: number, color: string, alpha = 0.2) {
  const start = ship.angle + (startDeg * Math.PI) / 180;
  const end = ship.angle + (endDeg * Math.PI) / 180;
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(ship.x, ship.y, outerRadius, start, end);
  ctx.arc(ship.x, ship.y, innerRadius, end, start, true);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawFireArcLabel(ctx: BattleContext, ship: BattleShip, offsetDeg: number, radius: number, text: string, color: string) {
  const angle = ship.angle + (offsetDeg * Math.PI) / 180;
  const x = ship.x + Math.cos(angle) * radius;
  const y = ship.y + Math.sin(angle) * radius;
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = "bold 10px 'Noto Sans SC', 'PingFang SC', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
  ctx.restore();
}

export function drawSelectedFireArc(ctx: BattleContext, team: BattleTeam, shipKey: ShipKey | null) {
  if (!team || !team.ships) {
    return;
  }
  const ship = team.ships[shipKey!];
  if (!ship || !ship.alive) {
    return;
  }

  const outerRadius = clamp((ship.range || 0) * 0.22, 84, 124);
  const innerRadius = ship.radius + 14;
  const labelRadius = outerRadius - 12;

  if (team.loadout && team.loadout.main === "kyon") {
    drawFireArcBand(ctx, ship, -180, 180, outerRadius, innerRadius, "#7de4ff", 0.14);
    drawFireArcLabel(ctx, ship, 0, labelRadius, "×1.5", "#b9f4ff");
    return;
  }

  for (const band of FIRE_ARC_BANDS) {
    let color = "#7bd8ff";
    let alpha = 0.14;
    if (band.multiplier === 1.5) {
      color = "#ffd56c";
      alpha = 0.24;
    } else if (band.multiplier === 0) {
      color = "#ff6e6e";
      alpha = 0.16;
    }
    drawFireArcBand(ctx, ship, band.startDeg, band.endDeg, outerRadius, innerRadius, color, alpha);
  }

  ctx.save();
  ctx.strokeStyle = "#d2f3ff66";
  ctx.lineWidth = 1;
  for (const boundaryDeg of [-150, -120, -60, 60, 120, 150, 180]) {
    const angle = ship.angle + (boundaryDeg * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(ship.x + Math.cos(angle) * innerRadius, ship.y + Math.sin(angle) * innerRadius);
    ctx.lineTo(ship.x + Math.cos(angle) * outerRadius, ship.y + Math.sin(angle) * outerRadius);
    ctx.stroke();
  }
  ctx.restore();

  drawFireArcLabel(ctx, ship, 0, labelRadius, "1x", "#bfefff");
  drawFireArcLabel(ctx, ship, 90, labelRadius, "1.5x", "#ffe7a1");
  drawFireArcLabel(ctx, ship, -90, labelRadius, "1.5x", "#ffe7a1");
  drawFireArcLabel(ctx, ship, 135, labelRadius, "1x", "#bfefff");
  drawFireArcLabel(ctx, ship, -135, labelRadius, "1x", "#bfefff");
  drawFireArcLabel(ctx, ship, 180, labelRadius, "0x", "#ffb0b0");
}

// 副技能瞄准提示:从待瞄准舰到指针的虚线
export function drawSubSkillAimHint(ctx: BattleContext, team: BattleTeam, pendingAim: BattleFrame["pendingSubSkillAim"], pointer: BattleFrame["pointer"]) {
  if (!pendingAim || !pointer || !team || !team.ships) {
    return;
  }
  const ship = team.ships[pendingAim.shipKey];
  if (!ship || !ship.alive || ship.attached) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = "#7ff4ff";
  ctx.lineWidth = 1.6;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(ship.x, ship.y);
  ctx.lineTo(pointer.x, pointer.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawInspectedTeamFocus(ctx: BattleContext, team: BattleTeam, color: string) {
  if (!team?.ships) return;
  const focusShip = [team.ships.main, team.ships.sub1, team.ships.sub2].find((ship) => ship?.alive);
  if (!focusShip) return;
  ctx.save();
  ctx.strokeStyle = color || "#5ce1d6";
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(focusShip.x, focusShip.y, (focusShip.radius || 10) + 12, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

// 移动端小地图:战区网格 + 多舰队舰点(敌方按视野裁剪,观战全显)+ 当前镜头框。
// rect 来自各模式的 minimapRect(),view 来自 currentViewState(),均为屏幕/逻辑坐标。
export function drawMinimap(ctx: BattleContext, frame: BattleFrame, rect: MinimapRect | null, view: Readonly<{ left: number; top: number; width: number; height: number }> | null) {
  const battleView = ensureBattleView(frame);
  const state = battleView.state;
  if (!frame.mobileMode || !state || !rect || !view) {
    return;
  }
  const viewFrame = frame.battleView === battleView ? frame : { ...frame, battleView };
  const selectedKeyForTeam = frame.selectedKeyForTeam || (() => null);
  const waveColorBySeat = battleView.isLegacy
    ? null
    : new Map(battleView.teams.map((entry) => [entry.seat, entry.waveColor]));

  ctx.save();
  ctx.fillStyle = "#06121fda";
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.strokeStyle = "#285279";
  ctx.lineWidth = 2;
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);

  if (Array.isArray(state.zones)) {
    for (const zone of state.zones) {
      const zx = rect.x + (zone.x / LOGICAL) * rect.width;
      const zy = rect.y + (zone.y / LOGICAL) * rect.height;
      const zw = (zone.width / LOGICAL) * rect.width;
      const zh = (zone.height / LOGICAL) * rect.height;
      ctx.strokeStyle = zone.id === frame.selectedZoneId ? "#6fd9ff" : "#2d5d884f";
      ctx.lineWidth = zone.id === frame.selectedZoneId ? 1.6 : 1;
      ctx.strokeRect(zx, zy, zw, zh);
    }
  }

  drawAsakuraVisionWavesMinimap(
    ctx,
    battleView.orderedTeams,
    Number(state.elapsed) || 0,
    rect,
    Number(state.world?.size) || LOGICAL,
    { waveColorBySeat },
  );
  drawYukiRadarMinimap(ctx, viewFrame, rect);
  drawBunnyStages(ctx, viewFrame, rect);

  const plotShip = (ship: BattleShip, color: string) => {
    if (!ship || !ship.alive) {
      return;
    }
    const x = rect.x + (ship.x / LOGICAL) * rect.width;
    const y = rect.y + (ship.y / LOGICAL) * rect.height;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, TAU);
    ctx.fill();
  };

  for (const entry of battleView.teams) {
    const selectedKey = selectedKeyForTeam(entry.team);
    const hideFogged = !battleView.isTeamVisibleWithoutFog(entry.seat);
    for (const ship of teamAllShips(entry.team)) {
      if (hideFogged && !battleView.isEnemyVisible(ship.id)) {
        continue;
      }
      plotShip(ship, ship.key === selectedKey ? "#ffe184" : entry.minimapColor);
    }
  }

  // 小地图只补猎杀图标，不把目标加入敌舰点集合，保持“可追踪但没有真实视野”的语义。
  drawBunnyMarkers(ctx, viewFrame, rect);
  drawShamisenHuntMarkersMinimap(
    ctx,
    viewFrame,
    rect,
    Number(state.world?.size) || LOGICAL,
  );

  ctx.strokeStyle = "#ffe08a";
  ctx.lineWidth = 1.6;
  ctx.strokeRect(
    rect.x + (view.left / LOGICAL) * rect.width,
    rect.y + (view.top / LOGICAL) * rect.height,
    (view.width / LOGICAL) * rect.width,
    (view.height / LOGICAL) * rect.height,
  );

  ctx.fillStyle = "#d2ecff";
  ctx.font = "bold 11px 'Noto Sans SC', 'PingFang SC', sans-serif";
  ctx.fillText(t("战区/镜头"), rect.x + 8, rect.y + 14);
  ctx.restore();
}

// 在线模式:快照缓冲尚未就绪时的等待提示
export function drawNoDataHint(ctx: BattleContext, message = "") {
  ctx.save();
  ctx.fillStyle = "#c4dbf6";
  ctx.font = "16px 'Noto Sans SC', 'PingFang SC', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(message || t("等待网络同步数据..."), LOGICAL * 0.5, LOGICAL * 0.5);
  ctx.restore();
}

// 联机 PvP 开局倒计时：服务端冻结模拟期间压暗战场，并以三拍圆环明确传达开战时点。
export function drawBattleCountdown(ctx: BattleContext, remainingMs: number) {
  const safeRemaining = clamp(Number(remainingMs) || 0, 0, 3000);
  const count = Math.max(1, Math.ceil(safeRemaining / 1000));
  const progress = 1 - safeRemaining / 3000;
  const cx = LOGICAL * 0.5;
  const cy = LOGICAL * 0.5;

  ctx.save();
  ctx.fillStyle = "rgba(2, 8, 18, 0.58)";
  ctx.fillRect(0, 0, LOGICAL, LOGICAL);

  ctx.fillStyle = "rgba(7, 22, 42, 0.9)";
  ctx.beginPath();
  ctx.arc(cx, cy, 92, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = "rgba(121, 220, 255, 0.24)";
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(cx, cy, 78, -Math.PI * 0.5, TAU - Math.PI * 0.5);
  ctx.stroke();

  ctx.strokeStyle = "#79dcff";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(cx, cy, 78, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * progress);
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f4fbff";
  ctx.font = '700 76px "Noto Sans SC", "PingFang SC", sans-serif';
  ctx.fillText(String(count), cx, cy - 6);
  ctx.fillStyle = "#9bc9e8";
  ctx.font = '700 16px "Noto Sans SC", "PingFang SC", sans-serif';
  ctx.fillText(t("准备开战"), cx, cy + 58);
  ctx.restore();
}

// 单人模式:暂停遮罩(整屏压暗 + 提示文字)
export function drawPauseOverlay(ctx: BattleContext) {
  ctx.save();
  ctx.fillStyle = "rgba(2,8,15,0.45)";
  ctx.fillRect(0, 0, LOGICAL, LOGICAL);
  ctx.fillStyle = "#e4f0ff";
  ctx.font = 'bold 42px "Noto Sans SC", "PingFang SC", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(t("PAUSED"), LOGICAL * 0.5, LOGICAL * 0.5 - 20);
  ctx.fillStyle = "#8ab8d8";
  ctx.font = '16px "Noto Sans SC", "PingFang SC", sans-serif';
  ctx.fillText(t("按空格键继续"), LOGICAL * 0.5, LOGICAL * 0.5 + 24);
  ctx.restore();
}

// 世界空间的整帧战场绘制(调用方已设好相机变换)。
// 统一消费 BattleView（或由入口归一化），按注册席位遍历全部舰队、盟友、敌方与观战视角。
export function drawBattleWorld(ctx: BattleContext, frame: BattleFrame) {
  const battleView = ensureBattleView(frame);
  const state = battleView.state;
  if (!state) {
    return;
  }
  const viewFrame = frame.battleView === battleView ? frame : { ...frame, battleView };
  const spectating = battleView.spectating;
  const elapsed = state.elapsed || 0;
  const controlledSeat = battleView.controlledSeat;
  const controlledTeam = battleView.controlledTeam;
  const selectedKeyForTeam = frame.selectedKeyForTeam || (() => null);
  const routeForShip: NonNullable<BattleFrame["routeForShip"]> = frame.routeForShip || ((team, ship) => ship.route || null);
  const waveColorBySeat = battleView.isLegacy
    ? null
    : new Map(battleView.teams.map((entry) => [entry.seat, entry.waveColor]));

  drawBackground(ctx, frame.stars, elapsed);
  drawZones(ctx, state, frame.selectedZoneId);
  drawBunnyStages(ctx, viewFrame);
  drawAsakuraVisionWaves(
    ctx,
    battleView.orderedTeams,
    elapsed,
    Number(state.world?.size) || LOGICAL,
    { waveColorBySeat },
  );
  drawYukiRadar(ctx, viewFrame);

  const ownObserverUnits = controlledTeam
    ? [
        ...teamAllShips(controlledTeam),
        ...(controlledTeam.scouts || []),
        ...(controlledTeam.wingmen || []),
      ].filter((unit) => unit?.alive)
    : [];
  drawHaruhiHeroPowerEffects(
    ctx,
    state.haruhiHeroPowerEffects,
    (effect) => {
      if (
        battleView.revealAll
        || battleView.isTeamVisibleWithoutFog(effect.teamSeat)
        || battleView.isEnemyVisible(effect.casterShipId)
      ) {
        return true;
      }
      if (effect.phase === "charge") {
        return false;
      }
      return ownObserverUnits.some((unit) => (
        Math.hypot(unit.x - effect.x, unit.y - effect.y) <= effect.radius + (unit.radius || 0)
      ));
    },
  );

  for (const entry of battleView.teams) {
    const team = entry.team;
    const mainId = team?.ships?.main?.id;
    if (battleView.isTeamVisibleWithoutFog(entry.seat) || (mainId && battleView.isEnemyVisible(mainId))) {
      drawKoizumiBarrier(ctx, team, elapsed);
    } else if (controlledTeam) {
      drawKoizumiBarrier(ctx, team, elapsed, {
        visibleArcs: koizumiBarrierVisibleArcs(team, controlledTeam, elapsed),
      });
    }
  }

  // 击毁粒子:按最新状态同步全部舰队存活/触发(敌方按接收者视野裁剪),粒子本体在世界元素之后绘制
  syncShipDestructionEffects(
    frame.destructionEffects,
    battleView.teams.map((entry) => ({
      seat: entry.seat,
      color: entry.color,
      ships: teamAllShips(entry.team),
      ...(battleView.isTeamVisibleWithoutFog(entry.seat)
        ? {}
        : { isVisible: (ship) => battleView.isEnemyVisible(ship.id) }),
    })),
  );

  if (spectating) {
    for (const entry of battleView.teams) {
      drawTeamVisionCircles(ctx, entry.team, entry.visionCircleColor);
    }
  }

  // 观战呈现全部舰队完整航线；玩家模式只呈现自己受控舰队的航线。
  const routeEntries = spectating
    ? battleView.teams
    : battleView.teams.filter((entry) => entry.isControlled);
  for (const entry of routeEntries) {
    const team = entry.team;
    if (!team || !team.ships) {
      continue;
    }
    const selectedKey = selectedKeyForTeam(team);
    for (const ship of teamAllShips(team)) {
      if (!ship || !ship.alive) {
        continue;
      }
      const route = routeForShip(team, ship);
      if (!route) {
        continue;
      }
      drawRoute(ctx, route, ship.key === selectedKey, elapsed, !frame.mobileMode, !spectating);
    }
  }

  for (const entry of battleView.teams) {
    for (const beam of entry.team?.beams || []) {
      drawBeam(ctx, beam);
    }
  }

  for (const entry of battleView.teams) {
    const team = entry.team;
    const mainId = team?.ships?.main?.id;
    if (battleView.isTeamVisibleWithoutFog(entry.seat) || (mainId && battleView.isEnemyVisible(mainId))) {
      drawHaruhiEsperOrb(ctx, team?.haruhiFlagship?.esperOrb);
    }
    for (const ship of Object.values(team?.ships || {})) {
      if (ship?.bunnyHaruhi?.esperOrb && bunnyShipVisible(viewFrame, team, ship)) {
        drawHaruhiEsperOrb(ctx, ship.bunnyHaruhi.esperOrb, true);
      }
    }
  }

  if (Array.isArray(state.projectiles)) {
    drawProjectiles(
      ctx,
      state.projectiles,
      controlledSeat || (battleView.isLegacy ? "A" : null),
      battleView.isLegacy ? null : battleView.projectileColorBySeat,
    );
  }

  const shipLabels = [];
  for (const entry of battleView.teams) {
    const team = entry.team;
    const selectedKey = selectedKeyForTeam(team);
    const visibleWithoutFog = battleView.isTeamVisibleWithoutFog(entry.seat);
    for (const ship of teamAllShips(team)) {
      if (!ship || !ship.alive) {
        continue;
      }
      if (!visibleWithoutFog && !battleView.isEnemyVisible(ship.id)) {
        continue;
      }
      const isEnemy = !visibleWithoutFog;
      drawShip(
        ctx,
        ship,
        entry.color,
        ship.key === selectedKey,
        ship.attached,
        isEnemy,
        spectating,
        entry.labelTag,
        { skipLabel: true },
      );
      if (spectating || (!ship.attached && (!isEnemy || ship.nameRevealed))) {
        shipLabels.push({ ship, color: entry.color, prefixTag: entry.labelTag });
      }
    }
  }
  // 统一在所有舰体之后分两轮合批绘制舰船名牌（先托底后文字），让多舰名牌真正合并为 1 次颜色 + 1 次图集绘制。
  drawShipNameLabelBatch(ctx, shipLabels);

  // 猎杀方、被猎杀方与可见目标绘制标记；迷雾中只画标记，不会补画敌方舰体或名字。
  drawBunnyMarkers(ctx, viewFrame);
  drawShamisenHuntMarkers(ctx, viewFrame);

  for (const entry of battleView.teams) {
    const team = entry.team;
    const visibleWithoutFog = battleView.isTeamVisibleWithoutFog(entry.seat);
    const isFriendlyColor = battleView.isLegacy ? entry.seat === (controlledSeat || "A") : entry.isFriendly;
    const customUnitColor = battleView.isLegacy ? null : entry.color;
    for (const scout of team?.scouts || []) {
      if (!visibleWithoutFog && !battleView.isEnemyVisible(scout.id)) {
        continue;
      }
      drawScout(ctx, scout, isFriendlyColor, customUnitColor);
    }
    for (const wingman of team?.wingmen || []) {
      if (!visibleWithoutFog && !battleView.isEnemyVisible(wingman.id)) {
        continue;
      }
      drawWingman(ctx, wingman, isFriendlyColor, customUnitColor);
    }
  }

  if (Array.isArray(state.bursts)) {
    for (const burst of state.bursts) {
      drawBurst(ctx, burst);
    }
  }
  drawKoizumiBarrierImpacts(
    ctx,
    state.koizumiBarrierImpacts,
    (impact) => {
      if (
        battleView.revealAll
        || battleView.isTeamVisibleWithoutFog(impact.teamSeat)
        || (controlledSeat !== null && impact.sourceSeat === controlledSeat)
      ) {
        return true;
      }
      const defendingMainId = battleView.teamBySeat(impact.teamSeat)?.ships?.main?.id;
      return Boolean(defendingMainId && battleView.isEnemyVisible(defendingMainId));
    },
  );
  if (Array.isArray(state.floatingTexts)) {
    for (const label of state.floatingTexts) {
      drawFloatingText(ctx, label);
    }
  }

  drawShipDestructionEffects(ctx, frame.destructionEffects);
  drawShamisenHuntKillEffects(ctx, state.shamisenHuntKillEffects);

  // 射界倍率圈只供玩家操作自身舰队；观战保留全部舰队视野圈，避免扇区与倍率文字遮挡战场。
  if (spectating) {
    for (const entry of battleView.teams) {
      const key = selectedKeyForTeam(entry.team);
      drawSelectedVisionCircle(ctx, entry.team, key);
    }
  } else if (controlledTeam) {
    const ownSelectedKey = selectedKeyForTeam(controlledTeam);
    drawSelectedFireArc(ctx, controlledTeam, ownSelectedKey);
    drawSelectedVisionCircle(ctx, controlledTeam, ownSelectedKey);
    drawSubSkillAimHint(ctx, controlledTeam, frame.pendingSubSkillAim, frame.pointer);
    if (battleView.inspectedSeat && battleView.inspectedSeat !== controlledSeat) {
      const inspectedEntry = battleView.teamEntry(battleView.inspectedSeat);
      if (inspectedEntry && inspectedEntry.isAlly) {
        drawInspectedTeamFocus(ctx, inspectedEntry.team, inspectedEntry.color);
      }
    }
  }
}
