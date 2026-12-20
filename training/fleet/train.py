"""先用非特权战术示范预热，再按完整对局采样，用循环 MAPPO 自博弈。"""
import argparse
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F

from arena import Arena, FORMATS
from model import FleetNet


def episodes(matches):
    for match in matches:
        if match["rejects"]:
            raise ValueError(f"动作被拒绝，种子 {match['seed']}，{match['rejects']}")
        for steps in match["trajectories"]:
            if steps:
                yield steps, match["end"], match["result"]


def batch(rows):
    n, t = len(rows), max(len(seq) for seq, _, _ in rows)
    m = max(len(p["entities"]) for seq, _, _ in rows for p in seq)
    context = np.zeros((n, t, 32), np.float32)
    entities = np.zeros((n, t, m, 32), np.float32)
    mask = np.zeros((n, t, 7), bool)
    central = np.zeros((n, t, 4), np.float32)
    valid = np.zeros((n, t), bool)
    actions = np.zeros((n, t), np.int64)
    labels = np.zeros_like(actions)
    old = np.zeros((n,t), np.float32)
    rewards = np.zeros_like(old)
    for i, (seq, end, result) in enumerate(rows):
        for j, p in enumerate(seq):
            valid[i,j] = True
            context[i,j] = p["context"]
            entities[i,j,:len(p["entities"])] = p["entities"]
            mask[i,j] = p["mask"]
            central[i,j] = p["global"]
            actions[i,j] = p["action"]
            labels[i,j] = p["label"]
            old[i,j] = p.get("logp", 0)
            after = seq[j+1]["global"] if j+1 < len(seq) else end
            # 势能只依赖真实主副舰血量，差分相消，阵亡席位仍分享终局收益。
            def potential(x):
                return 0.35*(x[0] - x[2])
            rewards[i,j] = potential(after) - potential(p["global"])
        rewards[i,len(seq)-1] += result
    return tuple(map(torch.from_numpy, (context, entities, mask, central, valid, actions, labels, old, rewards)))


def update(model, opt, rows, imitate, rng):
    if not rows:
        raise ValueError("未采集到有效决策")
    rng.shuffle(rows)
    batches = [batch(rows[i:i+16]) for i in range(0, len(rows), 16)]
    correct = total = 0
    prepared = []
    with torch.no_grad():
        for data in batches:
            *inputs, valid, actions, labels, old, rewards = data
            logits, values = model(*inputs)
            values = values * valid
            logp = logits.log_softmax(-1).gather(-1, actions.unsqueeze(-1)).squeeze(-1)
            if not imitate and (logp[valid] - old[valid]).abs().max() > 2e-4:
                raise ValueError("采样和训练策略的对数概率不一致")
            correct += (logits.argmax(-1)[valid] == labels[valid]).sum().item()
            total += int(valid.sum())
            adv = torch.zeros_like(values)
            # 以完整序列计算广义优势，始终从各席位自己的零隐藏状态开始。
            next_v = next_a = 0
            for j in reversed(range(valid.shape[1])):
                delta = rewards[:,j] + 0.997*next_v - values[:,j]
                adv[:,j] = (delta + 0.997*0.96*next_a)*valid[:,j]
                next_v, next_a = values[:,j], adv[:,j]
            prepared.append((data, adv[valid], (values+adv)[valid]))
    advantages = torch.cat([item[1] for item in prepared])
    for _ in range(1 if imitate else 4):
        rng.shuffle(prepared)
        for data, adv, returns in prepared:
            *inputs, valid, actions, labels, old, rewards = data
            logits, values = model(*inputs)
            logits = logits[valid]
            bc = F.cross_entropy(logits, labels[valid])
            critic = F.mse_loss(values[valid], returns)
            if imitate:
                loss = bc + 0.5*critic
            else:
                dist = torch.distributions.Categorical(logits=logits)
                ratio = (dist.log_prob(actions[valid]) - old[valid]).exp()
                a = (adv - advantages.mean()) / (advantages.std(unbiased=False)+1e-6)
                surrogate = torch.minimum(a*ratio, a*ratio.clamp(0.82,1.18))
                loss = -surrogate.mean() + 0.5*critic - 0.015*dist.entropy().mean() + 0.03*bc
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 0.5, error_if_nonfinite=True)
            opt.step()
    return {"决策":total, "示范一致率":round(correct/total,4), "优势标准差":round(float(advantages.std()),4)}


def jobs_for(epoch, args, rng, files):
    # 课程从决斗过渡到全模式；联赛同时保留历史策略和不同等级的固定对手。
    for i in range(args.games):
        f = "duel" if epoch <= 2 else FORMATS[i % len(FORMATS)]
        opponent = rng.choice(["normal","master","teacher","past","self","self"])
        paths = {"actor":str(files[-1])}
        if opponent in ("self", "past"):
            paths[opponent] = str(rng.choice(files) if opponent == "past" else files[-1])
        yield dict(format=f, opponent=opponent, files=paths, sample=True, record=True,
                   seed=args.seed+epoch*10000+i, flip=bool(rng.getrandbits(1)), limit=240,
                   mixed=f in ("2v2","3v3") and rng.random()<0.25)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("run",type=Path)
    parser.add_argument("--demo",type=Path)
    parser.add_argument("--workers",type=int,default=6)
    parser.add_argument("--games",type=int,default=28)
    parser.add_argument("--epochs",type=int,default=12)
    parser.add_argument("--warmup",type=int,default=24)
    parser.add_argument("--seed",type=int,default=471869)
    args = parser.parse_args()
    torch.set_num_threads(2)
    torch.manual_seed(args.seed)
    rng = random.Random(args.seed)
    model = FleetNet()
    opt = torch.optim.Adam(model.parameters(),lr=0.003)
    args.run.mkdir(parents=True,exist_ok=True)
    checkpoint = args.run / "state.pt"
    def save(epoch):
        dest = args.run / f"actor-{epoch:03d}.json"
        model.export(dest)
        temp = checkpoint.with_suffix(".tmp")
        torch.save(dict(epoch=epoch, network=model.state_dict(), optimizer=opt.state_dict(),
                        random=rng.getstate(),seed=args.seed,games=args.games),temp)
        temp.replace(checkpoint)
    if checkpoint.exists():
        state = torch.load(checkpoint, map_location="cpu",weights_only=True)
        if (state["seed"],state["games"]) != (args.seed,args.games):
            raise ValueError("续训种子和每轮局数必须保持一致")
        model.load_state_dict(state["network"])
        opt.load_state_dict(state["optimizer"])
        rng.setstate(state["random"])
        start = state["epoch"]
    else:
        if not args.demo:
            parser.error("首次训练需要 --demo 示范数据")
        with args.demo.open() as source:
            rows = list(episodes(map(json.loads,source)))
        for n in range(args.warmup):
            print("模仿",n+1,update(model,opt,rows,True,rng),flush=True)
        opt = torch.optim.Adam(model.parameters(),lr=0.00045)
        start = 0
        save(0)
    with Arena(args.workers) as arena:
        for epoch in range(start+1,args.epochs+1):
            begin = time.monotonic()
            files = [(args.run/f"actor-{n:03d}.json").resolve() for n in range(epoch)]
            jobs = list(jobs_for(epoch,args,rng,files))
            matches = list(arena.run(jobs))
            metrics = update(model,opt,list(episodes(matches)),False,rng)
            save(epoch)
            print("强化",epoch,metrics,"胜平负",[sum(m["result"]==k for m in matches) for k in (1,0,-1)],
                  "耗时秒",round(time.monotonic()-begin,2),flush=True)
            with (args.run/"league.jsonl").open("a") as log:
                for job,m in zip(jobs,matches):
                    print(json.dumps(dict(epoch=epoch,job=job,result=m["result"],finished=m["finished"])),file=log)


if __name__ == "__main__":
    main()
