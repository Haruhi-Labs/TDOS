"""冻结舰队战术，按同种子双采样的相对回报训练两次分离的策略。"""
import argparse
import hashlib
import json
import random
import time
from pathlib import Path

import torch
from torch import nn

from arena import Arena, BASE, FORMATS


class Formation(nn.Module):
    def __init__(self, neutral=False):
        super().__init__()
        self.first = nn.Linear(64,24)
        self.last = nn.Linear(24,3)
        # 保留观望的探索概率，避免刚初始化就几乎没有后续决策数据。
        nn.init.zeros_(self.last.weight)
        with torch.no_grad():
            self.last.bias.copy_(torch.tensor([0. if neutral else 1.85,0.,0.]))

    def forward(self, x, count):
        z = self.last(self.first(x).tanh())
        return torch.distributions.Categorical(logits=z.masked_fill(torch.arange(3)>count[:,None],-1e8))

    def export(self, path, base):
        path.write_text(json.dumps(dict(version=1,rules=base["rules"],
            w=self.first.weight.tolist(),b=self.first.bias.tolist(),
            out=self.last.weight.tolist(),bias=self.last.bias.tolist()),allow_nan=False,separators=(",",":")))


def schedule(epoch, args, path):
    rng = random.Random(args.seed+epoch)
    # 对局初段用全席自博弈收集信用信号，随后延长时域并加入固定对手。
    horizon = 48 if epoch<=18 else 100 if epoch<=30 else 240
    for i in range(args.pairs):
        seed = args.seed+10000*epoch+i
        fmt = FORMATS[(i+epoch)%len(FORMATS)]
        opponent = "self" if epoch<=18 else rng.choice(["self","self","old","master","normal"])
        files = dict(actor=str(args.actor.resolve()),formation=str(path.resolve()))
        if opponent=="old":
            files["old"] = files["actor"]
        job = dict(format=fmt,split="train",seed=seed,limit=horizon,opponent=opponent,
                   flip=bool(rng.getrandbits(1)),files=files,learnFormation=True,allLearn=opponent=="self")
        for repeat in range(2):
            yield dict(job,sampleSeed=seed*2+repeat)


def update(net, opt, matches):
    steps, adv = [], []
    traces = []
    def reward(t):
        return t["balance"] + t["result"]
    for a,b in zip(matches[::2],matches[1::2],strict=True):
        if a["rejects"] or b["rejects"]:
            raise ValueError(f"动作被拒绝 {a['seed']} {a['rejects']} {b['rejects']}")
        for left,right in zip(a["formations"],b["formations"],strict=True):
            assert a["seed"]==b["seed"] and left["seat"]==right["seat"]
            for t,other in ((left,right),(right,left)):
                traces.append(t)
                steps.extend(t["steps"])
                adv.extend([reward(t)-reward(other)]*len(t["steps"]))
    if not steps:
        raise ValueError("没有可训练的分舰决策")
    x, count, action, old = [torch.tensor([s[k] for s in steps]) for k in ["x","count","action","logp"]]
    adv = torch.tensor(adv)
    adv /= adv.square().mean().sqrt().clamp_min(0.03)
    for iteration in range(5):
        policy = net(x,count)
        logp = policy.log_prob(action)
        if iteration==0 and float((logp.detach()-old).abs().max())>2e-4:
            raise ValueError("分舰采样与训练图概率不一致")
        ratio = (logp-old).exp()
        loss = -torch.minimum(ratio*adv,ratio.clamp(.8,1.2)*adv).sum()/len(traces)
        loss -= .004*policy.entropy().mean()
        opt.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(net.parameters(),1,error_if_nonfinite=True)
        opt.step()
    return dict(席次=len(traces),决策=len(steps),立即全分=sum(t["second"]==0 for t in traces),
                未全分=sum(t["second"] is None for t in traces),
                实际终局=sum(m["finished"] for m in matches))


def train(args):
    args.run.mkdir(parents=True,exist_ok=True)
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    base=json.loads(args.actor.read_text())
    if base.get("formation") is not None:
        raise ValueError("基础战术不能包含分舰模型")
    params = dict(actor=hashlib.sha256(args.actor.read_bytes()).hexdigest(),seed=args.seed,pairs=args.pairs)
    if args.neutral:
        params["neutral"]=True
    net=Formation(args.neutral)
    opt=torch.optim.Adam(net.parameters(),lr=.009)
    checkpoint=args.run/"state.pt"
    start=0
    def save(epoch):
        net.export(args.run/f"formation-{epoch:03d}.json",base)
        temp=checkpoint.with_suffix(".tmp")
        torch.save(dict(epoch=epoch,params=params,network=net.state_dict(),optimizer=opt.state_dict()),temp)
        temp.replace(checkpoint)
    if checkpoint.exists():
        state=torch.load(checkpoint,weights_only=True,map_location="cpu")
        if params!=state["params"]:
            raise ValueError("续训必须使用相同配置")
        start=state["epoch"]
        net.load_state_dict(state["network"])
        opt.load_state_dict(state["optimizer"])
    else:
        save(0)
    with Arena(args.workers) as arena:
        for epoch in range(start+1,args.epochs+1):
            begin=time.monotonic()
            path=args.run/f"formation-{epoch-1:03d}.json"
            jobs=list(schedule(epoch,args,path))
            matches=list(arena.run(jobs))
            for group in opt.param_groups:
                group["lr"]=.009 if epoch<=18 else .005 if epoch<=30 else .003
            metrics=update(net,opt,matches)
            save(epoch)
            print(epoch,metrics,"耗时",round(time.monotonic()-begin,2),flush=True)
            with (args.run/"metrics.jsonl").open("a") as out:
                print(json.dumps(dict(epoch=epoch,**metrics),ensure_ascii=False),file=out)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("run",type=Path)
    parser.add_argument("--actor",type=Path,default=BASE/"actor.json")
    parser.add_argument("--pairs",type=int,default=14)
    parser.add_argument("--seed",type=int,default=364719)
    parser.add_argument("--epochs",type=int,default=40)
    parser.add_argument("--neutral",action="store_true",help="三个动作从等概率起步，对照初始化偏好")
    parser.add_argument("--workers",type=int,default=9)
    train(parser.parse_args())
