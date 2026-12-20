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
      overview: "永久复刻前置位分舰技能并享受冷却与能耗折算；侦察机转化为纳米僚机，并定期以占卜水晶球预测近距动向。",
      description: "永久复刻前置位分舰技能并享受冷却与能耗折算；侦察机转化为纳米僚机，并定期以占卜水晶球预测近距动向。",
    },
    subSkill: {
      name: "Starring Inferno",
      overview: "前两拍释放精准闪电并劫持近距敌机触发木马共振；第三拍原地引导超粗激光进行多脉冲压制并净空航空单位。",
      description: "前两拍释放精准闪电并劫持近距敌机触发木马共振；第三拍原地引导超粗激光进行多脉冲压制并净空航空单位。",
    },
  },
  en: {
    name: "Wizard Yuki",
    shortName: "Wizard Yuki",
    title: "Tactical Replication & Anti-Air Control",
    flavor: "Rewriting the battlefield with melody and magic",
    flagshipSkill: {
      name: "Mysterious Guitarist",
      overview: "Permanently replicates the first sub-ship skill with reduced cooldown and cost, deploys nano drones, and scans nearby motion.",
      description: "Permanently replicates the first sub-ship skill with reduced cooldown and cost. Regular scouts convert into nano drones, and a divination crystal scans nearby enemy motion.",
    },
    subSkill: {
      name: "Starring Inferno",
      overview: "Alternates lightning hijack beats with a heavy channeled laser finale.",
      description: "First two beats fire lightning and hijack nearby enemy aircraft to trigger resonance shock. Every third beat channels a wide multi-pulse laser that clears all aircraft along its path.",
    },
  },
  ja: {
    name: "外星魔法使い・長門",
    shortName: "魔法使い長門",
    title: "戦術複製・対航空制圧艦",
    flavor: "旋律と魔力で戦局を書き換える",
    flagshipSkill: {
      name: "謎のギタリスト",
      overview: "先頭副艦のスキルを永久に複製し、偵察機をナノ僚機化するとともに近距離動向を予測走査する。",
      description: "先頭副艦のスキルを冷却短縮・消費軽減付きで永久に複製する。通常偵察機はナノ僚機へ変換され、水晶玉で近距離の敵動向を予測走査する。",
    },
    subSkill: {
      name: "Starring Inferno",
      overview: "電撃と機体乗っ取りの拍に続き、3拍目で極太レーザーを照射する。",
      description: "1・2拍目は精密電撃を放ち近距離の敵機を乗っ取って共振衝撃を狙う。3拍目ごとにその場で極太レーザーを多段照射し、射線上の全航空機を破壊する。",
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
