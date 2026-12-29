import { LEGACY_STATISTICS_VERSION, statisticsVersionGroup } from "../shared/statistics-version.js";
import { GAME_VERSION } from "../shared/game-version.js";
import { buildServerMatchStatisticsRecord, buildSoloStatisticsRecord } from "../server/statistics-records.js";
import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStatisticsStore } from "../server/statistics-store.js";
import { MatchSimulation } from "../shared/game-core.js";

const dataDir = await mkdtemp(join(tmpdir(), "haruhi-statistics-"));
let time = Date.UTC(2026, 7, 13, 12, 0, 0);

function participant(seat, clientId, loadout) {
  return {
    seat,
    isBot: false,
    player: { clientId, nickname: `玩家${seat}`, faction: seat === "A" ? "blue" : "red", locale: "zh" },
    loadout,
    finalState: {
      splitLevel: 2,
      hullRatio: seat === "A" ? 0.5 : 0,
      ships: {
        main: { alive: seat === "A", hp: 50, maxHp: 100, energy: 12, maxEnergy: 80 },
      },
    },
  };
}

const lineupA = { main: "haruhi", sub1: "yuki", sub2: "koizumi" };
const lineupB = { main: "shamisen", sub1: "asakura", sub2: "future1096" };

function record(id, mode, winnerSeat, participants) {
  return {
    id,
    mode,
    source: mode === "solo" ? "client_solo" : "server",
    verified: mode === "multiplayer",
    gameVersion: "v0.3",
    buildId: "test-build",
    rulesetVersion: "test-ruleset",
    startedAt: time - 90_000,
    finishedAt: time,
    durationSeconds: 90,
    tick: 2700,
    winnerSeat,
    participants,
    telemetry: {
      teams: {
        A: { attacks: { projectileFired: 30, projectileHits: 14 }, damageDealt: { projectile: 42 } },
        B: { attacks: { projectileFired: 22, projectileHits: 8 }, damageDealt: { projectile: 25 } },
      },
    },
  };
}

try {
  const simulation = new MatchSimulation({ mode: "ai" });
  for (let index = 0; index < 60; index += 1) simulation.update(1 / 30);
  assert.equal(Object.hasOwn(simulation.serializeState(), "telemetry"), false, "统计计数不得进入实时网络快照");
  assert.ok(Buffer.byteLength(JSON.stringify(simulation.statisticsSummary())) < 4096, "单局结算摘要应保持小体积");

  const store = createStatisticsStore({ dataDir, currentVersion: "v0.3", hashSalt: "测试盐", now: () => time });
  await store.ready();

  const soloResult = await store.record(record("solo:event-1", "solo", "A", [
    participant("A", "solo-player", lineupA),
    { ...participant("B", "", lineupB), isBot: true, player: {} },
  ]));
  assert.equal(soloResult.accepted, true, "合法单人结算应写入");

  time += 1000;
  const pvpResult = await store.record(record("server:room:1", "multiplayer", "B", [
    participant("A", "player-a", lineupA),
    participant("B", "player-b", lineupB),
  ]), { trusted: true });
  assert.equal(pvpResult.accepted, true, "服务端多人结算应写入");
  assert.equal((await store.record(record("server:room:1", "multiplayer", "B", [
    participant("A", "player-a", lineupA),
    participant("B", "player-b", lineupB),
  ]), { trusted: true })).reason, "duplicate", "重复对局必须去重");

  const publicStats = store.publicLeaderboard();
  assert.equal(publicStats.modes.solo.matches, 1, "单人对局数错误");
  assert.deepEqual(publicStats.modes.solo.lineups[0], { lineup: lineupA, games: 1, winRate: 100 }, "单人阵容聚合错误");
  assert.equal(publicStats.modes.multiplayer.matches, 1, "多人对局数应按整局而非双方出场计数");
  assert.equal(publicStats.modes.multiplayer.lineups.length, 2, "多人双方阵容都应计入出场");
  assert.equal(publicStats.modes.multiplayer.lineups.find((row) => row.lineup.main === "haruhi").winRate, 0, "败方胜率错误");
  assert.equal(publicStats.modes.multiplayer.lineups.find((row) => row.lineup.main === "shamisen").winRate, 100, "胜方胜率错误");
  assert.equal(JSON.stringify(publicStats).includes("player-a"), false, "公开榜单不得泄露玩家标识");
  assert.equal(JSON.stringify(publicStats).includes("玩家A"), false, "公开榜单不得泄露玩家昵称");

  await store.flush();
  const log = await readFile(join(dataDir, "matches-2026-08.jsonl"), "utf8");
  assert.equal(log.trim().split("\n").length, 2, "每局只应追加一条日志");
  assert.equal(log.includes("solo-player"), false, "磁盘档案不得保存原始匿名客户端标识");
  assert.equal(log.includes("player-a"), false, "磁盘档案不得保存原始多人客户端标识");
  assert.ok(log.includes("damageDealt"), "磁盘档案应保留战斗汇总供后续分析");

  const restored = createStatisticsStore({ dataDir, currentVersion: "v0.3", hashSalt: "测试盐", now: () => time });
  await restored.ready();
  assert.deepEqual(restored.publicLeaderboard().modes, publicStats.modes, "重启后榜单应从追加日志完整恢复");
  assert.equal(restored.diagnostics().trackedPlayers, 3, "私有玩家聚合应覆盖单人与多人玩家");

  const historical = { ...record("history:1", "multiplayer", "A", [
    participant("A", "player-a", lineupA), participant("B", "player-b", lineupB),
  ]), gameVersion: "v0.2" };
  await store.record(historical, { trusted: true });
  const legacy = { ...historical, id: "legacy:1" };
  delete legacy.gameVersion;
  await store.record(legacy, { trusted: true });
  assert.equal(store.publicLeaderboard().modes.multiplayer.matches, 3, "v0.3 和更早的历史记录应合并");
  assert.equal(store.publicLeaderboard("v0.2").modes.multiplayer.lineups.find(row => row.lineup.main === "haruhi").winRate, 66.67);
  assert.equal(store.publicLeaderboard("unversioned").modes.multiplayer.matches, 3, "旧查询值应兼容合并后的历史组");
  assert.equal(store.publicLeaderboard("v99.0").modes.multiplayer.matches, 0, "空版本不得回退到全量数据");
  const spoofed = { ...record("solo:spoof", "solo", "A", [participant("A", "solo-player", lineupA)]), gameVersion: "v99.0" };
  assert.equal((await store.record(spoofed)).reason, "version_mismatch", "不能由客户端创造未知版本");
  const hotfix = { ...historical, id: "hotfix:1", gameVersion: "v0.3", buildId: "hotfix-other-sha" };
  await store.record(hotfix, { trusted: true });
  assert.equal(store.publicLeaderboard().modes.multiplayer.matches, 4, "热更新应归入同一公开版本组");
  const reloaded = createStatisticsStore({ dataDir, currentVersion: "v0.3", now: () => time });
  await reloaded.ready();
  for (const version of ["v0.3", "v0.2", "unversioned"]) {
    assert.deepEqual(reloaded.publicLeaderboard(version).modes, store.publicLeaderboard(version).modes, "重启后版本分桶不一致");
  }
  assert.deepEqual(new Set(reloaded.publicLeaderboard().versions), new Set([LEGACY_STATISTICS_VERSION]));
  const authoritative = buildServerMatchStatisticsRecord({
    room: { id: "record-test", mode: "pvp", match: simulation, seats: { A: "a", B: "b" }, createdAt: time },
    getPlayerById: () => ({ gameVersion: "v99.0" }),
  });
  assert.equal(authoritative.gameVersion, GAME_VERSION, "多人版本必须来自服务端");
  const alternateSummary = { ...simulation.statisticsSummary(), battleMode: "objective" };
  assert.equal(buildServerMatchStatisticsRecord({
    room: { match: { statisticsSummary: () => alternateSummary } }, getPlayerById: () => null,
  }), null, "其他规则不能因为使用PVP席位而进入标准胜率");
  assert.equal(buildSoloStatisticsRecord({ summary: alternateSummary }, {}), null, "单人上报采用相同规则口径");
  assert.equal(buildSoloStatisticsRecord({ gameVersion: "v0.2" }, {}).gameVersion, "v0.2", "单人不得被重标为服务端版本");
  assert.equal(buildSoloStatisticsRecord({}, {}).gameVersion, undefined, "旧端缺失版本不得被猜测填充");
  const oldClient = { ...spoofed, id: "solo:old-client", gameVersion: "v0.2" };
  assert.equal((await store.record(oldClient)).accepted, true, "已发布旧版客户端仍应归入原版本");
  await store.flush();
  const schema1 = { ...legacy, id: "schema1:raw", schemaVersion: 1 };
  const logPath = join(dataDir, "matches-2026-08.jsonl");
  await appendFile(logPath, JSON.stringify(schema1) + "\n");
  const beforeRestore = await readFile(logPath, "utf8");
  const migrated = createStatisticsStore({ dataDir, currentVersion: "v0.3", now: () => time });
  await migrated.ready();
  assert.equal(migrated.publicLeaderboard(LEGACY_STATISTICS_VERSION).modes.multiplayer.matches, 5);
  assert.equal(migrated.diagnostics().totalRecords, 7, "旧记录应完整恢复，不因合并分组而丢失");
  for (const oldVersion of [undefined, "unversioned", "v0.1", "v0.2", "v0.3", "v0.3.0"]) {
    assert.equal(statisticsVersionGroup(oldVersion), LEGACY_STATISTICS_VERSION);
  }
  for (const newVersion of ["v0.3.1", "v0.4", "v1.0"]) assert.equal(statisticsVersionGroup(newVersion), newVersion);
  assert.equal(migrated.publicLeaderboard().modes.multiplayer.totalMatches, 5);
  assert.equal(migrated.publicLeaderboard().modes.multiplayer.currentVersionMatches, 5);

  // 模拟正式站首次读取旧日志后再升版，不需要在原文件上执行迁移。
  const nextRelease = createStatisticsStore({ dataDir, currentVersion: "v0.4", now: () => time });
  await nextRelease.ready();
  assert.equal(nextRelease.publicLeaderboard().modes.multiplayer.matches, 0);
  assert.equal(nextRelease.publicLeaderboard().modes.multiplayer.totalMatches, 5);
  assert.equal(nextRelease.publicLeaderboard().modes.multiplayer.currentVersionMatches, 0);
  assert.equal(nextRelease.publicLeaderboard(LEGACY_STATISTICS_VERSION).modes.multiplayer.matches, 5);
  assert.equal(await readFile(logPath, "utf8"), beforeRestore, "升版读取不得改写旧日志");
  for (const id of ["next-release", "next-hotfix"]) {
    await nextRelease.record({ ...hotfix, id, gameVersion: "v0.4", buildId: id }, { trusted: true });
  }
  assert.equal((await nextRelease.record({ ...hotfix, id: "next-release", gameVersion: "v0.4" }, { trusted: true })).reason, "duplicate");
  assert.equal(nextRelease.publicLeaderboard().modes.multiplayer.totalMatches, 7, "总场数不能按阵容或版本别名重复累计");
  assert.equal(nextRelease.publicLeaderboard().modes.multiplayer.currentVersionMatches, 2);
  assert.equal(nextRelease.publicLeaderboard(LEGACY_STATISTICS_VERSION).modes.multiplayer.currentVersionMatches, 2, "切换历史组不改变当前版本计数");
  const futureReload = createStatisticsStore({ dataDir, currentVersion: "v0.4" });
  await futureReload.ready();
  for (const version of [LEGACY_STATISTICS_VERSION, "v0.4"]) {
    assert.deepEqual(futureReload.publicLeaderboard(version).modes, nextRelease.publicLeaderboard(version).modes);
  }
  assert.ok((await readFile(logPath, "utf8")).startsWith(beforeRestore), "新增对局只能追加，不覆盖历史内容");

  const bunnyStore = createStatisticsStore({ dataDir: join(dataDir, "bunny"), currentVersion: GAME_VERSION, now: () => time });
  await bunnyStore.ready();
  for (const id of ["bunny_haruhi", "haruhi"]) {
    const sim = new MatchSimulation({ mode: "pvp", aiSeats: [], teamLoadouts: { A: { main: "kyon", sub1: id, sub2: "yuki" } } });
    sim.teamA.configureFormation(2);
    if (id === "bunny_haruhi") for (let i = 0; i < 4; i++) {
      sim.teamA.startCooldown("sub1", 0);
      assert.equal(sim.teamA.castSubSkill("sub1"), true);
    }
    // 存储测试消费结算读模型，不伪造权威对局的时间或胜者。
    const summary = { ...sim.statisticsSummary(), durationSeconds: 120, tick: 3600, winnerSeat: "A" };
    const entry = buildServerMatchStatisticsRecord({
      room: { id, mode: "pvp", seats: { A: "a", B: "b" }, startedAt: time - 120000, match: { statisticsSummary: () => summary } },
      getPlayerById: (key) => ({ id: key }), now: time,
    });
    assert.deepEqual(Object.keys(entry.participants[0].loadout), ["main", "sub1", "sub2"], "伴随舰不能进入阵容 key");
    assert.equal(entry.participants[0].loadout.sub1, id);
    assert.equal(Object.hasOwn(sim.serializeState(), "telemetry"), false);
    assert.equal((await bunnyStore.record(entry, { trusted: true })).accepted, true);
  }
  const bunnyLineups = bunnyStore.publicLeaderboard().modes.multiplayer.lineups;
  assert.equal(bunnyLineups.find((row) => row.lineup.sub1 === "bunny_haruhi").games, 1);
  assert.equal(bunnyLineups.find((row) => row.lineup.sub1 === "haruhi").games, 1, "新旧春日不得合并归档");
  await bunnyStore.flush();
  const bunnyReload = createStatisticsStore({ dataDir: join(dataDir, "bunny"), currentVersion: GAME_VERSION, now: () => time });
  await bunnyReload.ready();
  assert.deepEqual(bunnyReload.publicLeaderboard().modes, bunnyStore.publicLeaderboard().modes);

  const wizardStore = createStatisticsStore({ dataDir: join(dataDir, "wizard"), currentVersion: GAME_VERSION, now: () => time });
  await wizardStore.ready();
  const wizardLoadout = { main: "wizard_yuki", sub1: "future1096", sub2: "kyon" };
  const wizardSim = new MatchSimulation({ mode: "pvp", aiSeats: [], teamLoadouts: { A: wizardLoadout } });
  const wizardSummary = { ...wizardSim.statisticsSummary(), durationSeconds: 95, tick: 2850, winnerSeat: "A" };
  const wizardMpEntry = buildServerMatchStatisticsRecord({
    room: { id: "wizard-mp", mode: "pvp", seats: { A: "a", B: "b" }, startedAt: time - 95000, match: { statisticsSummary: () => wizardSummary } },
    getPlayerById: (key) => ({ id: key }), now: time,
  });
  assert.deepEqual(Object.keys(wizardMpEntry.participants[0].loadout), ["main", "sub1", "sub2"]);
  assert.equal(wizardMpEntry.participants[0].loadout.main, "wizard_yuki");
  assert.equal(Object.hasOwn(wizardSim.serializeState(), "telemetry"), false);
  assert.equal((await wizardStore.record(wizardMpEntry, { trusted: true })).accepted, true);
  const wizardSoloEntry = buildSoloStatisticsRecord(
    {
      eventId: "wizard-solo",
      gameVersion: GAME_VERSION,
      rulesetVersion: "test-ruleset",
      profile: { nickname: "单人测试" },
      summary: { ...wizardSim.statisticsSummary(), durationSeconds: 80, tick: 2400, winnerSeat: "A" },
    },
    { id: "solo-p1", clientId: "solo-client-secret", faction: "blue", locale: "zh" },
    { hashSalt: "test-salt", now: time },
  );
  wizardSoloEntry.participants[0].player = { ...wizardSoloEntry.participants[0].player, idHash: "anon-solo-wizard" };
  assert.equal((await wizardStore.record(wizardSoloEntry, { trusted: false })).accepted, true);
  const wizardBoard = wizardStore.publicLeaderboard();
  const wizardMpRow = wizardBoard.modes.multiplayer.lineups.find((row) => row.lineup.main === "wizard_yuki");
  const wizardSoloRow = wizardBoard.modes.solo.lineups.find((row) => row.lineup.main === "wizard_yuki");
  assert.equal(wizardMpRow?.games, 1, "外星魔法使·长门联机阵容应正常归档");
  assert.equal(wizardSoloRow?.games, 1, "外星魔法使·长门单人阵容应正常归档");
  assert.equal(Object.hasOwn(wizardMpRow, "clientId"), false, "公开榜单不得泄露私有标识");
  assert.equal(Object.hasOwn(wizardSoloRow, "clientId"), false, "公开榜单不得泄露私有标识");
  console.log("胜率统计存储校验通过：去重、匿名化、恢复、新旧春日独立归档、外星长门归档及伴随舰阵容排除。");
} finally {
  await rm(dataDir, { recursive: true, force: true });
}
