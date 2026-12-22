import assert from "node:assert/strict";
import { validatePromotion } from "./release/promotion.mjs";
import release from "../shared/release.json" with { type: "json" };
import "tsx/esm";

const { GAME_VERSION, GAME_VERSION_LABELS, PUBLISHED_GAME_VERSIONS, normalizeGameVersion } = await import("../shared/game-version.js");
const plan = { kind: "hotfix", baseMain: "a".repeat(40), sourceDev: "b".repeat(40), commits: ["c".repeat(40)], scope: "full", evaluation: "隔离环境完成双端评估" };
assert.equal(release.version, GAME_VERSION);
assert.deepEqual(PUBLISHED_GAME_VERSIONS, [release.version, ...(release.previousVersions ?? [])]);
assert.deepEqual(GAME_VERSION_LABELS, release.labels);
assert.ok(Object.isFrozen(PUBLISHED_GAME_VERSIONS) && Object.isFrozen(GAME_VERSION_LABELS));
for (const version of PUBLISHED_GAME_VERSIONS) {
  assert.match(version, /^v\d+\.\d+(?:\.\d+)?$/);
  assert.equal(normalizeGameVersion(version), version);
}
validatePromotion(plan, release, release);
assert.throws(() => validatePromotion(plan, release, { version: "v99.0" }), /热更新/);
assert.throws(() => validatePromotion({ ...plan, kind: "release" }, release, release), /递增/);
validatePromotion({ ...plan, kind: "release" }, release, { version: "v99.0", labels: { zh: "版本 v99.0", en: "v99.0", ja: "v99.0" } });
assert.throws(() => validatePromotion({ ...plan, evaluation: "" }, release, release), /评估/);
assert.throws(() => validatePromotion({ ...plan, commits: [plan.commits[0], plan.commits[0]] }, release, release), /不重复/);
assert.throws(() => validatePromotion({ ...plan, scope: "all" }, release, release), /部署范围/);
console.log("晋级契约校验通过：热更新保留版本、发版递增、来源清单、评估依据与部署范围。");

// 临时仓库验证真实择取链，确保未选择的 dev 改动不会混入候选。
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { git, checkPromotion } = await import('./release/promotion.mjs');
const previousCwd = process.cwd();
const directory = mkdtempSync(join(tmpdir(), 'tdos-promotion-'));
try {
  process.chdir(directory);
  git('init', '-b', 'main');
  git('config', 'user.name', '流程测试'); git('config', 'user.email', 'release-test@example.invalid');
  mkdirSync('shared'); mkdirSync('deploy');
  mkdirSync('src/changelog', { recursive: true });
  mkdirSync('src/i18n');
  const modules = ['src/changelog/entries', 'src/i18n/messages-en', 'src/i18n/messages-ja'];
  for (const path of modules) writeFileSync(path + '.js', '原版\n');
  writeFileSync('shared/release.json', JSON.stringify(release));
  writeFileSync('game.txt', '基线\n');
  git('add', '.'); git('commit', '-m', '基线');
  const base = git('rev-parse', 'HEAD');
  git('switch', '-c', 'dev');
  writeFileSync('game.txt', '修复\n');
  git('add', '.'); git('commit', '-m', '选择的修复');
  const selected = git('rev-parse', 'HEAD');
  writeFileSync('unselected.txt', '尚未评估的功能\n');
  git('add', '.'); git('commit', '-m', '不选择的功能');
  const sourceDev = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/dev', sourceDev);
  git('switch', '-c', 'hotfix/test', base);
  git('cherry-pick', '-x', selected);
  writeFileSync('deploy/promotion.json', JSON.stringify({ ...plan, baseMain: base, sourceDev, commits: [selected] }));
  git('add', '.'); git('commit', '-m', '记录评估与选择来源');
  assert.equal(checkPromotion(base).commits[0], selected);
  assert.throws(() => git('show', 'HEAD:unselected.txt'), /./, '未选择的功能不应存在于候选');
  writeFileSync('extra.txt', '未经 dev 评估的改动\n');
  git('add', '.'); git('commit', '-m', '额外改动');
  assert.throws(() => checkPromotion(base), /额外改动/);
  for (const extension of ['.js', '.ts']) {
    git('switch', '-c', 'release/' + extension.slice(1), base);
    if (extension === '.ts') {
      for (const path of modules) git('mv', path + '.js', path + '.ts');
      git('commit', '-m', '迁移版本模块');
    }
    const baseMain = git('rev-parse', 'HEAD');
    git('cherry-pick', '-x', selected);
    mkdirSync('deploy', { recursive: true });
    writeFileSync('deploy/promotion.json', JSON.stringify({ ...plan, kind: 'release', baseMain, sourceDev, commits: [selected] }));
    writeFileSync('shared/release.json', JSON.stringify({ version: 'v99.0', labels: { zh: 'v99.0', en: 'v99.0', ja: 'v99.0' } }));
    git('add', '.'); git('commit', '-m', '递增版本');
    assert.throws(() => checkPromotion(baseMain), /必须提供游戏内更新日志/);
    for (const path of modules) writeFileSync(path + extension, '新版本\n');
    git('add', '.'); git('commit', '-m', '填写三语日志');
    assert.equal(checkPromotion(baseMain).kind, 'release');
    writeFileSync(modules[0] + (extension === '.js' ? '.ts' : '.js'), '重复版本\n');
    git('add', '.'); git('commit', '-m', '同时包含两份实现');
    assert.throws(() => checkPromotion(baseMain), /重复实现/);
  }
  console.log('真实 Git 晋级校验通过：选择性择取、来源追踪及额外改动拒绝。');
} finally { process.chdir(previousCwd); rmSync(directory, { recursive: true, force: true }); }

await import("./verify-release-process.mjs");
