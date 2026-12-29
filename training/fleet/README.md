# 通用舰队强化学习

游戏的四档难度共用[通用战术](actor.json)与[自主快速分离](formation-neutral.json)。单人标准对战可直接选择，联机等待室由房主或比赛主持选择，实际操作由服务端执行。每席独立决策，所有阵容共用参数。简单档 AI 舰船血量和伤害为 ×0.8，其余三档为 ×1.0，见[难度校准与复验](LADDER.md)。原独立强化学习选项的本地记录按极限读取。

主动技能由程序决定施放。朝比奈主舰的进攻和转防依据及换边复测见[形态切换对照](FUTURE1096.md)。

胜率、超时和分离时机见[分舰实验](FORMATION.md)。其中「等概率起步」为采用版，「主模型」为延迟分离对照。第一版固定分离的历史数据见[训练报告](RESULTS.md)。

报告中的历史提交号来自训练工作区。合入 `dev` 时只提取了强化学习相关改动，干净检出可直接验证内置策略与权重。按历史提交号导出分阶段训练代码需要原训练仓库的提交历史。

## 本地试玩

项目依赖就绪后，从仓库根目录运行以下命令。无需 Python、模型服务或联网账号。

```sh
node training/fleet/preview.mjs
# 以下两条分别启动固定分离和延迟分离对照
node training/fleet/preview.mjs training/fleet/actor.json
node training/fleet/preview.mjs training/fleet/actor.json training/fleet/formation.json
```

打开终端打印的回环地址，选「标准对战」。不传参数时四档均使用游戏内置模型，仅简单档 AI 的血量和伤害降至 ×0.8。指定外部模型时选「极限」进入对照实验。预览使用独立 Vite 配置，只监听本机，不代理身份、联机或统计服务，单人成绩上报已关闭。按 Ctrl+C 退出。

使用 `node training/fleet/export-selected.mjs` 可从两份原始权重无损生成内置的单精度快照。运行 `npm run test:ai:fleet` 验证权重和七种赛制的决策帧，运行 `node training/fleet/verify-browser.mjs` 验证默认试玩入口。训练目录中的原始权重与历史报告保留原规则版本。接入版本 `ruleset-20261220-02` 显式兼容此次训练的观测与动作，后续规则变更需要重新校验模型。

离线模拟可直接导入 [createExperiment](runtime.mjs)。传入与 MatchSimulation 一致的对局设置、实验席位数组和 JSON 模型。席位不能与内置 aiSeats 重叠，未注册的席位、损坏的模型和规则不兼容都会报错。接入方可在开局校验失败时退回原 MatchSimulation。离线控制器消费本席观测，不可将客户端推理结果写入联机权威状态。

```js
import { readFileSync } from "node:fs";
import { createExperiment } from "./training/fleet/runtime.mjs";
import { scenario } from "./training/fleet/arena.mjs";
const actor = { ...JSON.parse(readFileSync("training/fleet/actor.json","utf8")),
  formation: JSON.parse(readFileSync("training/fleet/formation-neutral.json","utf8")) };
const { options, seats } = scenario({format:"3v3",seed:267,split:"dev"});
const game = createExperiment({...options,seed:267},seats,actor);
for (let i=0;i<900 && game.phase==="running";i++) game.update();
console.log(game.elapsed,game.rejectedOrders);
```

## 策略的边界

- 采用共享模拟器的 30 Hz 固定步长，观察来自 buildMultiFleetObservation。决斗也移除特权情报和敌方出生点。仅看到己方状态、友军存活与血量摘要、合法视野、雷达、猎杀、弹道和本席记忆。策略不共享隐藏状态，也不会自动获得队友坐标。
- 每两秒选择一次宏动作。32 维上下文查询可变长实体列表，交叉注意力和 48 维 GRU 汇总局势，掩码限制当前可选的侧舷、压制、冲锋、脱离、集结、外围侦察和搜索。导出 24,871 个参数，浏览器与 Node 共享 JavaScript 推理。每席各自保留历史。
- 每 10 个逻辑帧通过既有动作端口实施分舰、规避、航线、施法和侦察。手写执行器负责技能规则和微操，使用现有 AI 专属侦察机发射及改派动作。健康舰接管队形，被猎杀舰牵制。队战根据本席出生方向推算集合点，混战可在外围等待。拦截机预估相遇时间，舰船在侧舷对准时减速回能。
- 非特权教练提供初始示范。训练先做行为克隆，再用共享策略、集中价值网络和完整席位序列执行循环 MAPPO。价值网络可访问阵营血量摘要，导出时移除。胜负回报为 ±1，平局和截断为 0，另加生存血量差的势能变化。提前阵亡仍分享阵营结果。每批比较采样端与训练端的动作对数概率。
- 先练决斗，再混合七种赛制。对手池含普通、同数值极限、教练、历史模型和当前策略，部分训练局与普通规则队友混编。训练使用 240 秒采样上限，正式评测 360 秒，达到上限算未胜。

## 训练及复核

以下命令在本目录运行。游戏依赖按仓库锁文件安装，浏览器检查使用配套的 Playwright Chromium。训练另需 Python 3.11+、PyTorch 和 NumPy，独立评测只需 Node 和 Python 标准库。生成文件放在忽略的 runs 目录。

```sh
mkdir -p runs
node verify.mjs actor.json
node coverage.mjs actor.json
PLAYWRIGHT_BROWSERS_PATH="$PWD/runs/chromium" ../../node_modules/.bin/playwright install chromium --only-shell
PLAYWRIGHT_BROWSERS_PATH="$PWD/runs/chromium" node verify-browser.mjs actor.json
python3 qualify.py actor.json runs/qualification.jsonl --cycles 2 --shuffle --seed 1659311
python3 report.py actor.json runs/qualification.jsonl runs/new-results.json
python3 sweep.py actor.json runs/all.jsonl
node challenge.mjs actor.json runs/qualification.jsonl
node challenge.mjs actor.json runs/qualification.jsonl --mixed
```

- qualify.py 固定赛程，异常中断可以用相同参数继续，模型或对局代码变化后请使用新输出路径。report.py 按文件内容校验权重和模拟代码，并核对全部逐局结果。查看中间结果可用 `python3 evaluate.py runs/qualification.jsonl --summary`。
- 第一版 `results.json` 的历史摘要还包含本机忽略的 `shared/game-core.baseline.js` 和 `shared/game-core.fair0.js`。两者均未被对战导入。严格复验原摘要需要 `becea30` 源码和当时这两份文件。干净检出时用新路径生成报告，再对照两份报告的「结果」字段，保留旧存档。
- 先按固定乱序隔离 504 个有序阵容。训练、开发和留出集各有 360、72 和 72 个，双方都从各自分区出场。决斗与组队交换阵营，混战每轮覆盖所有席位。全阵容巡检单列，不合并到留出分数。胜率参考区间为逐局 Wilson 近似，未校正镜像对局相关性。
- 以下命令用于以当前执行器重新训练。归档模型跨执行器分阶段训练，原始提交与参数见报告。继续同一轮实验时保留目录、种子和每轮局数，增加 epochs 即可。仅加载本机可信检查点，保留历史 JSON 供联赛抽取。每个训练目录使用单独的输出文件。

```sh
python3 probe.py runs/new-demo.jsonl --workers 7 --rounds 22
python3 train.py runs/new --demo runs/new-demo.jsonl --workers 7 --games 21 --epochs 28
python3 evaluate.py runs/new-dev.jsonl --model runs/new/actor-028.json --rounds 8
python3 compare.py runs/new/actor-000.json runs/new/actor-028.json runs/new-compare.jsonl
```
