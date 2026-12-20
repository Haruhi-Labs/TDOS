import { CHARACTER_TEXT as BASE_CHARACTER_TEXT } from "./character-text.js";
import { BUNNY_CHARACTER_TEXT } from "./bunny-haruhi-text.js";
import { EN_MESSAGES } from "./messages-en.js";
import { JA_MESSAGES } from "./messages-ja.js";

const WIZARD_YUKI_TEXT = {
  zh: {
    name: "外星魔法使·长门",
    shortName: "魔法使长门",
    title: "战术复刻与反机群控场法师舰",
    flavor: "以旋律与魔力重编战局",
    flagshipSkill: {
      name: "谜样的吉他手",
      overview: "永久复刻前置位分舰技能（冷却-{cdReduction}%、能耗-{costReduction}%）；侦察机转为纳米僚机，水晶球扫描{divinationRadius}范围动向。",
      description: "开局永久复刻副舰一的分舰技能，享受冷却-{cdReduction}%与能耗-{costReduction}%折算（复刻古泉或朝仓时需主舰单飞后可用；复刻兔女郎春日转为「激奏共鸣」：回{encoreHeal}%生命/{encoreEnergy}%能量并获{encoreDuration}秒四维+{encoreBoost}%，冷却{encoreCooldown}秒/耗能{encoreCost}）。常规战区侦察改为发射纳米僚机（主舰{nanoMainCount}架/分舰{nanoSubCount}架，同队上限{nanoCap}架，视野{nanoVision}，寿命{nanoLife}秒），触碰敌舰造成{nanoDamage}伤害并沉默{nanoSilence}秒（{nanoImmunity}秒抗性）。占卜水晶球以主舰为圆心每{divinationRotation}秒扫描半径{divinationRadius}区域，外推{divinationHorizon}秒预测落点，{divinationIdentifyRadius}内辨识角色。",
    },
    subSkill: {
      name: "Starring Inferno",
      overview: "前两拍精准闪电与木马劫持共振；每第{infernoEvery}拍原地引导超粗激光多脉冲压制并净空航空单位。",
      description: "冷却{infernoCooldown}秒，耗能{infernoCost}。第1、2拍发射射程{lightningRange}的瞬发闪电，对最近敌舰造成{lightningDamage}%最大生命伤害，同时释放半径{hijackRadius}脉冲劫持敌方无人机最长{hijackDuration}秒；同战区存活无人机达到{resonanceMinDrones}架且含木马机时，对半径{resonanceRadius}敌舰引发过载失速（{shockLock}秒禁控禁射+{shockRecovery}秒恢复，{shockImmunity}秒免疫）。每第{infernoEvery}拍原地失速锁向蓄力{laserCharge}秒后照射{laserFire}秒（共{laserTotal}秒），射程{laserRange}、半宽{laserRadius}，按{laserInterval}秒间隔结算{laserPulses}次脉冲（命中1/2/3+舰每跳{laserSingle}%/{laserDouble}%/{laserTriple}%最大生命，单舰吃满{laserSingleTotal}%），并摧毁路径上所有航空单位。引导期间友方净化不会打断。",
    },
  },
  en: {
    name: "Wizard Yuki",
    shortName: "Wizard Yuki",
    title: "Tactical Replication & Anti-Air Control",
    flavor: "Rewriting the battlefield with melody and magic",
    flagshipSkill: {
      name: "Mysterious Guitarist",
      overview: "Replicates sub-ship 1 skill (CD -{cdReduction}%, Cost -{costReduction}%); deploys nano drones and scans within {divinationRadius}.",
      description: "Permanently replicates the first sub-ship active skill with {cdReduction}% cooldown reduction and {costReduction}% energy discount (Koizumi and Asakura require solo main; Bunny Haruhi converts to Guitar Encore: +{encoreHeal}% HP, +{encoreEnergy}% energy, +{encoreBoost}% stats for {encoreDuration}s, {encoreCooldown}s CD / {encoreCost} EN). Regular zone scouts convert to nano drones (main {nanoMainCount} / sub {nanoSubCount}, max {nanoCap} per team, vision {nanoVision}, life {nanoLife}s) dealing {nanoDamage} damage and {nanoSilence}s silence ({nanoImmunity}s immunity). A divination crystal sweeps radius {divinationRadius} every {divinationRotation}s, extrapolating {divinationHorizon}s predicted paths and identifying ships within {divinationIdentifyRadius}.",
    },
    subSkill: {
      name: "Starring Inferno",
      overview: "Lightning and drone hijack beats alternate with a channeled wide laser on every beat {infernoEvery}.",
      description: "Cooldown {infernoCooldown}s, cost {infernoCost} EN. Beats 1 & 2 fire instant lightning (range {lightningRange}, {lightningDamage}% max HP to nearest enemy) and release a {hijackRadius}-radius pulse hijacking enemy drones for up to {hijackDuration}s; with {resonanceMinDrones}+ drones in the zone including a Trojan drone, enemies within {resonanceRadius} suffer overload shock ({shockLock}s lock + {shockRecovery}s recovery, {shockImmunity}s immunity). Every beat {infernoEvery} locks position to charge {laserCharge}s and fire for {laserFire}s ({laserTotal}s total, range {laserRange}, half-width {laserRadius}), pulsing {laserPulses} times every {laserInterval}s ({laserSingle}%/{laserDouble}%/{laserTriple}% max HP for 1/2/3+ ships, {laserSingleTotal}% max single target) while destroying all aircraft in the beam. Friendly cleanses do not interrupt channeling.",
    },
  },
  ja: {
    name: "外星魔法使い・長門",
    shortName: "魔法使い長門",
    title: "戦術複製・対航空制圧艦",
    flavor: "旋律と魔力で戦局を書き換える",
    flagshipSkill: {
      name: "謎のギタリスト",
      overview: "副艦1のスキルを永久複製（冷却-{cdReduction}%・消費-{costReduction}%）。ナノ僚機と半径{divinationRadius}の占卜走査を得る。",
      description: "副艦1のスキルを冷却-{cdReduction}%・消費-{costReduction}%で永久複製（古泉・朝倉は主艦単独時のみ使用可能。バニーハルヒは「激奏共鳴」へ換算：HP{encoreHeal}%・EN{encoreEnergy}%回復、{encoreDuration}秒間能力+{encoreBoost}%、冷却{encoreCooldown}秒/消費{encoreCost}）。通常の戦区偵察はナノ僚機（主艦{nanoMainCount}機/副艦{nanoSubCount}機、上限{nanoCap}機、視界{nanoVision}、寿命{nanoLife}秒）となり、接触時{nanoDamage}ダメージ＋{nanoSilence}秒沈黙（{nanoImmunity}秒耐性）。水晶玉は半径{divinationRadius}を{divinationRotation}秒で走査し、{divinationHorizon}秒先の予測地点を描画（{divinationIdentifyRadius}以内で艦種識別）。",
    },
    subSkill: {
      name: "Starring Inferno",
      overview: "1・2拍目は電撃と乗っ取り共振、{infernoEvery}拍目は極太レーザーを照射して全航空機を浄空する。",
      description: "冷却{infernoCooldown}秒、消費{infernoCost}。1・2拍目は射程{lightningRange}の即時電撃（先頭の敵艦に最大HPの{lightningDamage}%）と半径{hijackRadius}の乗っ取りパルス（最大{hijackDuration}秒）。同戦区に{resonanceMinDrones}機以上の航空機と乗っ取り機がいる場合、半径{resonanceRadius}の敵艦へ過負荷失速（{shockLock}秒操作不能＋{shockRecovery}秒回復、{shockImmunity}秒耐性）。{infernoEvery}拍目ごとにその場で{laserCharge}秒チャージ後{laserFire}秒照射（計{laserTotal}秒、射程{laserRange}、半幅{laserRadius}）、{laserInterval}秒毎に{laserPulses}回判定（1/2/3+艦で各{laserSingle}%/{laserDouble}%/{laserTriple}%、単艦最大{laserSingleTotal}%）し射線上の全航空機を破壊する。味方の浄化では中断されない。",
    },
  },
};

export const CHARACTER_TEXT = Object.fromEntries(Object.entries(BASE_CHARACTER_TEXT)
  .map(([locale, characters]) => [
    locale,
    {
      ...characters,
      bunny_haruhi: BUNNY_CHARACTER_TEXT[locale],
      wizard_yuki: WIZARD_YUKI_TEXT[locale],
    },
  ]));

export const MESSAGES = {
  ja: JA_MESSAGES,
  en: EN_MESSAGES,
};
