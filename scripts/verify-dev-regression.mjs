import assert from 'node:assert/strict';
import { devRegression, fleetOnly } from './dev-regression.mjs';

const fleet = 'shared/game/ai/policy/fleet/duel-line.json';
const rules = 'shared/protocol/ruleset-version.js';
const before = 'export const RULESET_VERSION = "ruleset-20261221-01";\n';
const after = 'export const RULESET_VERSION = "ruleset-20261222-01";\n';

assert.ok(fleetOnly([fleet, 'shared/game/ai/bridge/fleet-runner.js', 'docs/architecture.md', rules],
  () => [before, after]));
assert.ok(!fleetOnly([fleet, rules], () => [before, after + 'export const flag = true;\n']));
for (const paths of [
  [], [rules], ['docs/architecture.md'], [fleet, 'shared/game/match.js'],
  [fleet, 'src/view.js'], [fleet, 'server/server.js'], [fleet, '.github/workflows/ci.yml'],
  [fleet, 'shared/game/ai/bridge/observation.js'], [fleet, 'shared/game/ai/policy/fleet-x/other.js'],
]) assert.ok(!fleetOnly(paths), paths.join(', '));

const base = 'a'.repeat(40);
const info = { channel: 'staging', base: '/test-game/', commit: base };
const choose = (changes, deployed, sha = base) => devRegression(sha, async () => deployed, () => changes);
assert.equal(await choose(true, info), 'fleet');
assert.equal(await choose(false, info), 'full');
assert.equal(await choose(true, info, '0'.repeat(40)), 'full');
assert.equal(await choose(true, { ...info, channel: 'production' }), 'full');
assert.equal(await choose(true, { ...info, commit: 'b'.repeat(40) }), 'full');
assert.equal(await devRegression(base, async () => { throw new Error('模拟超时'); }, () => true), 'full');
console.log('开发回归选择校验通过，混合改动、版本逻辑变化或基线异常时保留完整回归。');
