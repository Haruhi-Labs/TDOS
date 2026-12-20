# 外星魔法使·长门（`wizard_yuki`）规则与实现说明

外星魔法使·长门是独立于原版长门有希（`yuki`）的变体角色，允许与原版长门同队编成。首版立绘复用原版 `yuki` 蓝/红素材，不请求独立的 `wizard_yuki.webp`。

## 基础属性

| 属性 | 数值 | 说明 |
| --- | --- | --- |
| `hp` | 720 | 标准法师舰体 |
| `energy` / `energyRegen` | 170 / 14.8 | 高能量池与高回能，支撑三拍循环与复刻技能轮转 |
| `moveDrain` | 7.2 | 巡航低能耗 |
| `speed` / `turnRate` / `accel` | 31 / 0.48 / 0.94 | 低航速，中上转向灵活度 |
| `vision` / `range` | 176 / 520 | 常规主力舰视野与射程，不继承原版分离视野加成 |
| `damage` / `fireRate` | 24 / 0.45 | 基础炮击输出适中，核心在技能连携与节拍爆发 |
| `radius` | 11.52 | 与原版长门一致 |

## 旗舰技：谜样的吉他手（`mysterious_guitarist`）

当 `wizard_yuki` 位于主舰槽（`main`）时提供 1 项动态代理主动技与 2 项常驻被动。队伍技能被全局封印时，主动施放、纳米转化与占卜扫描同步暂停。

### 1. 前置位分舰技能永久复刻

- 开局按冻结编队的 `loadout.sub1` 绑定复刻技能，整局永久保留，不因 `sub1` 未分离、沉默或阵亡而丢失；主舰阵亡后失效。
- 冷却缩减 10%（`Math.round(baseCooldown * 0.9 * 10) / 10`），能量消耗减免 20%（`Math.round(baseCost * 0.8)`）。
- 复刻古泉一树（`koizumi`）或朝仓凉子（`asakura`）时，要求主舰处于单飞无附着状态（`fleetMemberCountForShip("main") === 1`），否则界面提示「单飞后可用」并禁用施放。
- 复刻兔女郎春日（`bunny_haruhi`）时折算为「激奏共鸣」（`guitar_encore`）：冷却 27 秒、耗能 48，主舰立即回复 12% 最大生命与 20% 最大能量，并获得 8 秒航速/转向/伤害/射速 +18%（可被涤除）。
- 复刻 `target === "point"` 技能（如 `future1096` 的 1096 光线）时，客户端点击旗舰按钮进入战场瞄准态，再点击战场通过统一动作协议发送带坐标的 `cast_flagship_skill`。

### 2. 纳米机器僚机

- 主舰存活且技能未封印时，常规战区侦察（`pattern === "zone"`）改为发射纳米僚机：主舰每次 2 架，已分离副舰每次 1 架，同队并存上限 6 架（超出时按创建先后退役最早一架）。
- 机体参数：`hp = 1`、`radius = 4.2`、`vision = 156`、`life = 18s`、巡航航速 `64`、不开火。
- 进入 `156` 范围扑击可见敌舰（航速 `98`），触碰自爆造成 16 点技能伤害并施加 3.0 秒沉默（同目标 7.0 秒纳米抗性免疫，友方净化沉默时保留抗性）。

### 3. 占卜水晶球

- 以主舰为圆心扫描半径 `480` 区域，逆时针周期 `2.0s` / 圈。
- 不提供真实视野。私有回波仅通过单席私有雷达通道（`mode: "divination"`）下发给受控席位，绝不读取目标私有航线，仅以采样帧瞬时速度外推 `2.5s` 带噪预测轨迹与落点（`<= 240` 辨识角色）。
- 公开扫线 `radarSweep` 仅含圆心、角度与半径，观战视角只绘制公开 `480` 扫线与圆周虚线，敌方在迷雾外既不可见主舰也不可见扫线。

## 分舰技：Starring Inferno（`starring_inferno`）

- 冷却 `12.0s`，耗能 `56`，目标模式 `point`。
- 维护本舰私有节拍计数 `infernoCastCount`，前两拍为常规态，每第 3 拍为强化态。

### 常规态（第 1、2 拍）

- **精准闪电**：沿瞄准方向释放最大射程 `560`、半宽 `12` 的瞬发闪电束，命中最近敌舰造成 `10%` 最大生命技能伤害；遇敌方古泉屏障消耗 1 层耐久并截断。
- **木马无人机劫持**：以自身为圆心释放半径 `260` 脉冲，临时劫持敌方存活且未免疫的无人机最长 `5.0s`（若为敌席位最后唯一存活单位则直接摧毁）。劫持期间敌方常规攻击与侦察机互撞跳过该机；超时、超射程、施法者阵亡、封印、被视野波驱散或触发共振后归还并永久标记 `hijackImmune`。
- **木马共振冲击**：同战区存活无人机总数 `>= 3` 且含本舰劫持木马机时，对半径 `220` 内敌舰施加过载失速（前 `1.0s` 禁控禁射，后 `2.5s` 航速线性恢复，同目标 `10.0s` 免疫）。

### 强化态（第 3 拍：超粗激光）

- 施放后立即原地失速锁向，进入 `1.09s` 蓄力 + `3.00s` 照射（共 `4.09s`）。该引导为自身独占态而非负面状态：友方净化不会打断，仅敌方硬控/击退/封印/阵亡可打断。
- 最大射程 `680`、半宽 `28`，照射期每 `0.50s` 结算 1 次脉冲（共 6 次）。命中 1/2/3+ 舰时每跳分别为目标最大生命的 `4.5% / 3.8% / 3.2%`（单舰吃满 `27.0%`）；每跳命中屏障扣 1 层耐久并截断当帧光束。
- 照射期间摧毁有效线段内全场所有航空无人机（含敌我与木马机，不含舰船与伴随舰）。

## 前端快照与状态契约

- `ship.wizardYuki`：`{ replicatedSubId, requiresSoloMain, soloReady, infernoCastCount, nextBeat, nextMode, channeling }`
- `ship.infernoShock`：`{ active, controlLocked, lockRemaining, recoveryRemaining }`
- `team.nanoScoutIds`、`team.hijackedDroneIds`、`team.wizardInfernoEffects`
- 状态图标顺序 `170` 投影：`guitar_encore`、`inferno_ready`、`inferno_channel`、`inferno_shock`；纳米沉默复用 `silence` 并传入动态持续时长 `3s`。
- 客户端插值对上述离散状态与数组只读浅拷贝最新权威帧，绝不回写源快照或根据平滑值解锁技能。
- 战场绘制同时兼容 WebGL2、WebGL1 与 Canvas2D 三种渲染后端，并支持减少动态效果偏好。

## 自动化验证

- 纯规则与 AI：`npm run test:core:wizard-yuki`、`npm run test:core:wizard-yuki-ai`
- 前端/渲染/三语/视角隔离：`npm run test:ui:wizard-yuki`
- 相关既有回归：`npm run check:static`、`npm run build`、`npm run test:ui:status`、`npm run test:ui:skills`、`npm run test:ui:command`、`npm run test:ui:spectator`
