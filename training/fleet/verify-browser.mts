import assert from "node:assert/strict";
import { chromium } from "playwright";

const { preview, loadActor } = await import("./preview.mjs");
const { infer } = await import("./network.mjs");
const { formationDecision } = await import("./formation.mjs");
const { battle, formats } = await import("./arena.mjs");

const path = process.argv[2];
const actor = loadActor(path,process.argv[3]);
const server = await preview(path,process.argv[3]);
let browser;
try {
  const url = server.resolvedUrls!.local[0];
  browser = await chromium.launch({headless:true,executablePath:process.env.FLEET_CHROMIUM});
  const page = await browser.newPage({locale:"zh-CN",viewport:{width:1440,height:900}});
  const errors: string[] = [], started: string[] = [];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("console",msg=>{
    if (msg.text().includes("已载入强化学习舰队")) started.push(msg.text());
    if (msg.type()==="error") console.error(msg.text().slice(0,240));
  });
  await page.route("**/*",route=>route.request().url().startsWith(url) ? route.continue() : route.abort());
  await page.goto(url+"play");
  await page.locator('.solo-flow-item[data-action="standard"]').click();
  const entry = page.locator('.solo-flow-item[data-action="difficulty:master"]');
  await entry.waitFor();
  assert.equal(await page.locator('.solo-flow-item[data-action^="difficulty:"]').count(),4);
  assert.match(await entry.innerText(),/极限/);
  if (!path) assert.match(await entry.innerText(),/敌方数值 ×1.0 · 强化学习版AI/);
  else assert.match(await entry.innerText(),actor.formation ? /自选分舰模型/ : /固定分离对照/);
  await entry.click();
  for (let slot=0;slot<3;slot++) {
    await page.locator('.cs-book > .cs-page-right .cs-enlist-cta[data-action="select"]').click();
    if (slot<2) {
      await page.locator(".cs-nav-next").click();
      await page.locator(".cs-page-flipper").waitFor({state:"detached"});
    }
  }
  await page.locator(".cs-launch").click();
  await page.locator("#battleView").waitFor({state:"visible"});
  await page.locator("#splitOneBtn").click();
  await page.waitForFunction(()=>!document.querySelector<HTMLButtonElement>('.fleet-row[data-ship="sub1"]')!.disabled);
  assert.ok(started.length,"单人会话未启用训练模型");
  console.log("本地标准对战的选角、模型开局和玩家分舰已通过");
  const jobs = formats.map(format=>({format,seed:53182,limit:24,record:true,trackFormation:true,traceDecisions:true,opponent:"normal"}));
  const matches = jobs.map(j=>battle(j,{actor}));
  const reference = matches.map(m=>m.trajectories);
  const {native,actions,formationActions} = await page.evaluate(async ({actor,jobs,reference})=>{
    const {battle} = await import("/training/fleet/arena.mjs");
    const {infer} = await import("/training/fleet/network.mjs");
    const matches = jobs.map(j=>battle(j,{actor}));
    const native = matches.map(m=>m.trajectories);
    const formationActions = matches.map(m=>m.formations!.map(t=>t.actions??[]));
    const actions = reference.map(game=>game.map(steps=>{
      let hidden: number[] | undefined;
      return steps.map(step=>{
        const result = infer(actor,step,hidden);
        hidden = result.hidden;
        return result.action;
      });
    }));
    return {native,actions,formationActions};
  },{actor,jobs,reference});
  const recorded = (games: typeof reference)=>games.map(game=>game.map(steps=>steps.map(s=>s.action)));
  const expected = recorded(reference);
  const traces = recorded(native);
  assert.deepEqual(actions,expected);
  const replay = native.map(game=>game.map(steps=>{
    let hidden: number[] | undefined;
    return steps.map(step=>{
      const result = infer(actor,step,hidden);
      hidden = result.hidden;
      return result.action;
    });
  }));
  assert.deepEqual(replay,traces);
  assert.deepEqual(errors,[]);
  console.log("七种赛制的观测双向交叉回放通过，宏动作完全相同");
  assert.deepEqual(formationActions,matches.map(m=>m.formations!.map(t=>t.actions??[])));
  if (actor.formation) {
    console.log("七种赛制的分舰决策帧与指令逐项一致");
    // 同一组合法观测在两个运行时走完整概率计算，独立于后续物理积分。
    const samples = jobs.flatMap(job=>battle({...job,split:"train",learnFormation:true,
      sampleSeed:job.seed}, {actor}).formations!.flatMap(t=>t.steps));
    const replayed = await page.evaluate(async ({samples,head})=>{
      const {formationDecision} = await import("/training/fleet/formation.mjs");
      return samples.map(s=>formationDecision(head,s.x,s.count).probabilities);
    },{samples,head:actor.formation});
    assert.ok(samples.length>0);
    for (const [i,s] of samples.entries()) {
      const p: number[]=formationDecision(actor.formation,s.x,s.count).probabilities;
      assert.equal(replayed[i].length,p.length);
      assert.ok(p.every((v,j)=>Math.abs(v-replayed[i][j])<1e-10));
    }
    console.log("同观测分舰概率核对通过",samples.length);
  }
  for (const [i,g] of native.entries()) for (const [seat,t] of g.entries()) {
    for (const [j,step] of t.entries()) {
      const row = reference[i][seat][j];
      if (step.action!==row.action) console.log("独立模拟出现战术差异",
        jobs[i].format,"秒",j*2,"可见舰数",step.context[12]*4,row.context[12]*4,
        "实体数",step.entities.length,row.entities.length,"目标距离",step.context[14]*500,row.context[14]*500);
    }
  }
  assert.deepEqual(traces,expected);
  assert.deepEqual(errors,[]);
  console.log("浏览器和节点进程在七种赛制前 24 秒的宏动作一致");
} finally {
  await browser?.close();
  await server.close();
}
