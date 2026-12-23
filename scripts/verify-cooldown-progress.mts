import assert from "node:assert/strict";
import { tsImport } from "tsx/esm/api";

const {
  clearCooldownProgress,
  cooldownProgressRatio,
  mirrorCooldownProgress,
  resolveCooldownDuration,
  setCooldownButtonLabel,
  setCooldownProgress,
} = await tsImport("../src/battle/cooldown-progress.js", import.meta.url);

assert.equal(cooldownProgressRatio(20, 20), 1, "冷却开始时阴影覆盖整个按钮");
assert.equal(cooldownProgressRatio(10, 20), 0.5, "冷却过半时阴影覆盖半个按钮");
assert.equal(cooldownProgressRatio(0, 20), 0, "冷却结束时阴影完全退去");
assert.equal(cooldownProgressRatio(Number.NaN, 20), 0, "异常剩余时间安全回退");
assert.equal(cooldownProgressRatio(30, 20), 1, "异常超量冷却限制在完整按钮内");
assert.equal(cooldownProgressRatio(-1, 20), 0);
assert.equal(cooldownProgressRatio(1, Infinity), 0);
assert.equal(cooldownProgressRatio("5", "20"), 0.25);
assert.equal(resolveCooldownDuration(), 0);
assert.equal(setCooldownProgress(null, 1, 2), 0);
clearCooldownProgress(undefined);
setCooldownButtonLabel(null, "就绪");

const autoScoutDuration = resolveCooldownDuration({
  remaining: 5.1,
  suggestedDuration: 5.2,
});
assert.equal(autoScoutDuration, 5.2, "自动侦察使用完整双倍冷却周期");
assert.equal(resolveCooldownDuration({
  remaining: 2.5,
  suggestedDuration: 2.6,
  previousRemaining: 2.7,
  previousDuration: autoScoutDuration,
  active: true,
}), 5.2, "同一轮侦察冷却跨过阈值时不跳动");
assert.equal(resolveCooldownDuration({
  remaining: 18,
  suggestedDuration: 18,
  previousRemaining: 0.1,
  previousDuration: 20,
  active: true,
}), 18, "剩余时间上跳时识别为新一轮冷却");

function fakeButton() {
  const classes = new Set();
  const properties = new Map();
  return {
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
      contains: (name: string) => classes.has(name),
    },
    style: {
      setProperty: (name: string, value: string) => properties.set(name, value),
      removeProperty: (name: string) => properties.delete(name),
      getPropertyValue: (name: string) => properties.get(name) || "",
    },
  };
}

const selectedSkillButton = fakeButton();
setCooldownProgress(selectedSkillButton, 15, 20, "sub1:first");
assert.ok(
  Math.abs(setCooldownProgress(selectedSkillButton, 5, 12, "sub2:second") - (5 / 12)) < 1e-6,
  "切换舰船后按新技能的冷却周期计算",
);

const stableButton = fakeButton();
assert.equal(setCooldownProgress(stableButton, 8, 10, "flagship"), 0.8, "冷却遮罩初始比例异常");
assert.equal(
  setCooldownProgress(stableButton, 8.08, 10, "flagship"),
  0.8,
  "同一轮冷却的小幅校时回跳仍会令遮罩反向抖动",
);
assert.equal(
  stableButton.style.getPropertyValue("--cooldown-offset"),
  "-20.000%",
  "冷却遮罩未转换为稳定的整层平移距离",
);
assert.equal(
  setCooldownProgress(stableButton, 9, 10, "flagship"),
  0.9,
  "真正的新一轮冷却未能重新覆盖按钮",
);

const otherButton = fakeButton();
assert.equal(setCooldownProgress(otherButton, 5, 10, 1), 0.5);
assert.equal(setCooldownProgress(stableButton, 8, 8, "flagship"), 0.8, "其他按钮不能覆盖原按钮的缓存");
assert.equal(setCooldownProgress(otherButton, 4, 8, "1"), 0.4, "周期键转为字符串后应复用缓存");
mirrorCooldownProgress(null, otherButton);
mirrorCooldownProgress(otherButton, undefined);
assert.equal(otherButton.style.getPropertyValue("--cooldown-progress"), "0.4000");
mirrorCooldownProgress(stableButton, otherButton);
assert.equal(setCooldownProgress(otherButton, 7, 8, "flagship"), 0.7, "镜像按钮应继承冷却周期");
assert.equal(setCooldownProgress(stableButton, 0, 8, "flagship"), 0);
mirrorCooldownProgress(stableButton, otherButton);
for (const button of [stableButton, otherButton]) {
  assert.equal(button.classList.contains("has-cooldown-progress"), false);
  assert.equal(button.style.getPropertyValue("--cooldown-progress"), "");
  assert.equal(button.style.getPropertyValue("--cooldown-offset"), "");
  assert.equal(setCooldownProgress(button, 4, 8, "flagship"), 0.5);
}

const label = { textContent: "" };
const labeledButton = { querySelector: () => label, textContent: "保留" };
setCooldownButtonLabel(labeledButton, "冷却中");
assert.equal(label.textContent, "冷却中");
assert.equal(labeledButton.textContent, "保留");
const plainButton = { querySelector: () => null, textContent: "" };
setCooldownButtonLabel(plainButton, "就绪");
assert.equal(plainButton.textContent, "就绪");

console.log("冷却按钮阴影进度、缓存隔离、镜像清理与标签检查通过");
