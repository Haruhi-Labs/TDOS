import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rules = 'shared/protocol/ruleset-version.js';
const fleet = /^shared\/game\/ai\/(?:policy\/fleet\/[\w-]+\.js(?:on)?|bridge\/fleet-runner\.js)$/;
const companions = new Set(['docs/architecture.md', 'scripts/verify-fleet-policy.mjs', 'training/fleet/runtime.mjs']);
const version = /^export const RULESET_VERSION = "ruleset-\d{8}-\d{2}";/;

export function fleetOnly(paths, readRules) {
  if (!paths.some(path => fleet.test(path))) return false;
  if (!paths.every(path => fleet.test(path) || companions.has(path) || path === rules)) return false;
  if (!paths.includes(rules)) return true;
  const [before, after] = readRules();
  return version.test(before) && version.test(after) && before.replace(version, '') === after.replace(version, '');
}

function fleetDiff(base, head) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  git('merge-base', '--is-ancestor', base, head);
  const paths = git('diff', '--no-renames', '--name-only', '-z', base, head, '--').split('\0').filter(Boolean);
  return fleetOnly(paths, () => [base, head].map(ref => git('show', ref + ':' + rules)));
}

export async function devRegression(base, fetchInfo, isFleetDiff = fleetDiff) {
  if (!/^[0-9a-f]{40}$/.test(base) || /^0+$/.test(base)) return 'full';
  try {
    if (!isFleetDiff(base, 'HEAD')) return 'full';
    // 上一次推送可能被取消或部署失败，不能漏掉尚未上线的改动。
    const info = await fetchInfo();
    if (info.channel === 'staging' && info.base === '/test-game/' && info.commit === base) return 'fleet';
  } catch {
    console.warn('无法确认变更范围或测试服基线，执行完整回归');
  }
  return 'full';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scope = await devRegression(process.env.BEFORE_SHA, async () => {
    const response = await fetch('https://haruyuki.cn/test-game/build-info.json', {
      signal: AbortSignal.timeout(5000), cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) throw new Error('测试服构建信息不可用');
    return response.json();
  });
  console.log('scope=' + scope);
}
