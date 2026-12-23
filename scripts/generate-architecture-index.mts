// 只生成文件定位索引；静态入出边不等同于运行调用或状态所有权。
import { writeFileSync } from 'node:fs';
import { dirname, resolve, relative, basename, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { sourceGraph } from './source-module.mjs';

const root = resolve(import.meta.dirname, '..');
const modules = sourceGraph(root);
const files = [...modules.keys()].sort((left, right) => dirname(left).localeCompare(dirname(right)) || left.localeCompare(right));
const incoming = new Map<string, number>();
const outgoing = new Map<string, number>();
for (const [id, source] of modules) {
  const targets = new Set(source.imports
    .filter(({ target, typeOnly, dynamic }) => !typeOnly && !dynamic && modules.has(target))
    .map(({ target }) => target));
  outgoing.set(id, targets.size);
  for (const target of targets) incoming.set(target, (incoming.get(target) || 0) + 1);
}
const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
let output = `# 架构模块索引\n\n源码基线 \`${revision}\`（生成时工作树）。共 ${files.length} 个 JS/TS 模块，范围为 \`shared\`、\`server\`、\`src\`。样式、素材、测试、发布脚本不在此索引中。\n\n运行 \`node scripts/generate-architecture-index.mjs\` 更新。出入边只统计本表范围内不同模块间的静态运行时引用，不计纯类型和动态导入。行数与引用数量不衡量架构质量，状态持有和实际消费见 [架构地图](architecture-map.md)。\n`;
let group;
for (const id of files) {
  const source = modules.get(id)!;
  const file = relative(root, source.file).split(sep).join('/');
  if (dirname(file) !== group) {
    group = dirname(file);
    output += `\n## \`${group}\`\n\n| 模块 | 行数 | 静态出边 | 范围内入边 |\n| --- | ---: | ---: | ---: |\n`;
  }
  output += `| [${basename(file)}](../${file}) | ${source.lines} | ${outgoing.get(id)} | ${incoming.get(id) || 0} |\n`;
}
writeFileSync(resolve(root, 'docs/architecture-module-index.md'), output);
console.log(`架构模块索引已更新：${files.length} 个模块。`);
