import type { StatisticsVersion } from "../shared/statistics-version.js";
import type { ModeStatistics, PublicLineup, StatisticsMode, WinrateStatistics } from "./statistics-client.js";

import { LEGACY_STATISTICS_VERSION, statisticsVersionGroup, isStatisticsVersion } from "../shared/statistics-version.js";
import { GAME_VERSION } from "../shared/game-version.js";
import { characterShortName, t } from "./i18n.js";
import { isMobile } from "./mobile.js";
import { startStarfield } from "./starfield.js";
import { requestWinrateStatistics } from "./statistics-client.js";

interface StatisticsState {
  version: StatisticsVersion;
  versions: StatisticsVersion[];
  requestId: number;
  cache: Map<StatisticsVersion, WinrateStatistics>;
  mode: StatisticsMode;
  sort: "games" | "winRate";
  stats: WinrateStatistics | null;
  loading: boolean;
  error: boolean;
}

const state: StatisticsState = {
  version: statisticsVersionGroup(GAME_VERSION),
  versions: [statisticsVersionGroup(GAME_VERSION)],
  requestId: 0,
  cache: new Map(),
  mode: "solo",
  sort: "games",
  stats: null,
  loading: true,
  error: false,
};

function modeControlsHTML() {
  return `
    <div class="stats-controls" aria-label="${t("榜单筛选")}">
      <div class="stats-tabs" role="tablist" aria-label="${t("游戏模式")}">
        <button type="button" class="stats-tab active" data-stats-mode="solo" role="tab" aria-selected="true">${t("单人游戏")}</button>
        <button type="button" class="stats-tab" data-stats-mode="multiplayer" role="tab" aria-selected="false">${t("多人游戏")}</button>
      </div>
      <label class="stats-sort-label">
        <span>${t("游戏版本")}</span>
        <select class="stats-sort stats-version" aria-label="${t("游戏版本")}"></select>
      </label>
      <label class="stats-sort-label">
        <span>${t("排序")}</span>
        <select class="stats-sort" aria-label="${t("排序方式")}">
          <option value="games">${t("出场场次")}</option>
          <option value="winRate">${t("胜率")}</option>
        </select>
      </label>
    </div>`;
}

function shellHTML() {
  return `
    ${modeControlsHTML()}
    <div class="stats-meta" id="statsMeta" aria-live="polite"></div>
    <div class="stats-board" id="statsBoard" aria-live="polite"></div>`;
}

function desktopTemplate() {
  return `
    <section class="page-stage statistics-page">
      <canvas class="page-stars" aria-hidden="true"></canvas>
      <div class="page-bg" aria-hidden="true"></div>
      <div class="page-frame page-frame-wide stats-frame">
        <a class="page-back" href="/">${t("‹ 返回主菜单")}</a>
        <h1 class="page-title stats-title">${t("胜率统计")}</h1>
        <div class="page-scroll stats-scroll">${shellHTML()}</div>
      </div>
    </section>`;
}

function mobileTemplate() {
  return `
    <section class="mpage statistics-mobile">
      <canvas class="page-stars" aria-hidden="true"></canvas>
      <div class="mpage-top">
        <a class="mpage-back" href="/">‹</a>
        <h1 class="mpage-title">${t("胜率统计")}</h1>
      </div>
      <div class="mpage-body stats-mobile-body">${shellHTML()}</div>
    </section>`;
}

function lineupHTML(loadout: PublicLineup["lineup"]) {
  const roles: [keyof PublicLineup["lineup"], string][] = [
    ["main", t("主舰")],
    ["sub1", t("副一")],
    ["sub2", t("副二")],
  ];
  return roles.map(([key, role]) => `
    <span class="stats-ship${key === "main" ? " stats-ship-main" : ""}">
      <span class="stats-ship-role">${role}</span>
      <span class="stats-ship-name">${characterShortName(loadout?.[key], loadout?.[key] || "-")}</span>
    </span>`).join("");
}

function sortedRows() {
  const rows = [...(state.stats?.modes?.[state.mode]?.lineups || [])];
  const primary = state.sort === "winRate" ? "winRate" : "games";
  const secondary = primary === "games" ? "winRate" : "games";
  rows.sort((left, right) => (
    Number(right[primary] || 0) - Number(left[primary] || 0)
    || Number(right[secondary] || 0) - Number(left[secondary] || 0)
    || String(left.lineup?.main || "").localeCompare(String(right.lineup?.main || ""))
  ));
  return rows;
}

function rowHTML(row: PublicLineup, index: number) {
  const rate = Number(row.winRate || 0).toLocaleString(undefined, {
    minimumFractionDigits: row.winRate > 0 && row.winRate < 100 && !Number.isInteger(row.winRate) ? 1 : 0,
    maximumFractionDigits: 1,
  });
  return `
    <article class="stats-row">
      <span class="stats-rank" aria-label="${t("第{rank}名", { rank: index + 1 })}">${String(index + 1).padStart(2, "0")}</span>
      <div class="stats-lineup" aria-label="${t("阵容")}">${lineupHTML(row.lineup)}</div>
      <div class="stats-value stats-games"><strong>${Number(row.games || 0).toLocaleString()}</strong><span>${t("场")}</span></div>
      <div class="stats-value stats-rate"><strong>${rate}%</strong><span>${t("胜率")}</span></div>
    </article>`;
}

function render(root: HTMLElement) {
  const board = root.querySelector("#statsBoard");
  const meta = root.querySelector("#statsMeta");
  if (!board || !meta) return;

  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-stats-mode]")) {
    const active = button.dataset.statsMode === state.mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  }
  const select = root.querySelector<HTMLSelectElement>(".stats-sort:not(.stats-version)");
  if (select) select.value = state.sort;

  const versionSelect = root.querySelector<HTMLSelectElement>(".stats-version");
  if (versionSelect) {
    versionSelect.replaceChildren(...state.versions.map((version) => {
      const option = document.createElement("option");
      option.value = version;
      option.textContent = version === LEGACY_STATISTICS_VERSION ? t("v0.3及之前的版本") : version;
      return option;
    }));
    versionSelect.value = state.version;
  }

  if (state.loading) {
    meta.textContent = "";
    board.innerHTML = `<div class="stats-status"><span class="stats-loader" aria-hidden="true"></span>${t("正在读取对局档案…")}</div>`;
    return;
  }
  if (state.error) {
    meta.textContent = "";
    board.innerHTML = `<div class="stats-status">${t("统计暂时无法读取")}<button type="button" class="stats-retry">${t("重试")}</button></div>`;
    return;
  }

  const modeStats: Partial<ModeStatistics> = state.stats?.modes?.[state.mode] || { matches: 0, lineups: [] };
  const labels = [
    t("全部版本对局 {count} 场", { count: Number(modeStats.totalMatches).toLocaleString() }),
    t("当前版本对局 {count} 场", { count: Number(modeStats.currentVersionMatches).toLocaleString() }),
  ];
  if (state.version !== state.stats!.currentVersionGroup) {
    labels.push(t("所选版本对局 {count} 场", { count: Number(modeStats.matches).toLocaleString() }));
  }
  meta.replaceChildren(...labels.map((label) => {
    const item = document.createElement("span");
    item.textContent = label;
    return item;
  }));
  const rows = sortedRows();
  board.innerHTML = rows.length > 0
    ? `<div class="stats-column-head"><span>${t("阵容")}</span><span>${t("出场")}</span><span>${t("胜率")}</span></div>${rows.map(rowHTML).join("")}`
    : `<div class="stats-status">${t("暂无已完成对局")}</div>`;
}

async function load(root: HTMLElement) {
  const requestId = ++state.requestId;
  const version = state.version;
  state.loading = true;
  state.error = false;
  render(root);
  try {
    const stats = state.cache.get(version) || await requestWinrateStatistics(version);
    if (requestId !== state.requestId) return;
    if (stats?.schemaVersion !== 2 || stats.gameVersion !== version) throw new Error("统计服务不支持所选版本");
    if (!stats.currentVersionGroup || (["solo", "multiplayer"] as const).some((mode) =>
      !Number.isInteger(stats.modes?.[mode]?.totalMatches) || !Number.isInteger(stats.modes?.[mode]?.currentVersionMatches))) {
      throw new Error("统计服务尚未提供跨版本汇总");
    }
    state.cache.set(version, stats);
    state.stats = stats;
    state.versions = [...new Set([stats.currentVersionGroup, version, ...(stats.versions || [])])]
      .filter(isStatisticsVersion);
  } catch (_error) {
    if (requestId === state.requestId) state.error = true;
  } finally {
    if (requestId === state.requestId) {
      state.loading = false;
      render(root);
    }
  }
}

export function mount(root: HTMLElement) {
  state.version = statisticsVersionGroup(GAME_VERSION);
  state.versions = [statisticsVersionGroup(GAME_VERSION)];
  state.cache = new Map();
  state.mode = "solo";
  state.sort = "games";
  state.stats = null;
  state.loading = true;
  state.error = false;
  root.innerHTML = isMobile() ? mobileTemplate() : desktopTemplate();

  const ac = new AbortController();
  startStarfield(root.querySelector<HTMLCanvasElement>(".page-stars")!, ac.signal);
  root.addEventListener("click", (event) => {
    const modeButton = (event.target as Element).closest<HTMLButtonElement>("[data-stats-mode]");
    if (modeButton) {
      state.mode = modeButton.dataset.statsMode === "multiplayer" ? "multiplayer" : "solo";
      render(root);
      return;
    }
    if ((event.target as Element).closest<HTMLButtonElement>(".stats-retry")) load(root);
  }, { signal: ac.signal });
  root.querySelector<HTMLSelectElement>(".stats-sort:not(.stats-version)")?.addEventListener("change", (event) => {
    state.sort = (event.target as HTMLSelectElement).value === "winRate" ? "winRate" : "games";
    render(root);
  }, { signal: ac.signal });

  root.querySelector<HTMLSelectElement>(".stats-version")?.addEventListener("change", (event) => {
    state.version = (event.target as HTMLSelectElement).value as StatisticsVersion;
    void load(root);
  }, { signal: ac.signal });
  void load(root);
  return () => { state.requestId += 1; ac.abort(); };
}
