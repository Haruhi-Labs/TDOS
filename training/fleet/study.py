"""同阵容全席开局巡检，以及按原赛程对战固定 AI。胜负和开局策略分别统计。"""
import argparse
import hashlib
import json
import random
from pathlib import Path

from arena import Arena, BASE, FORMATS
from qualify import digest_code, schedule


def survey():
    # 每种赛制每种阵容只计一次。五人混战末组的补位单独标记。
    for fmt in FORMATS:
        players = 2 if fmt=="duel" else int(fmt[-1]) if fmt.startswith("ffa") else int(fmt[0])*2
        rng = random.Random("formation-"+fmt)
        for part, n in [("train",360),("dev",72),("test",72)]:
            indices = rng.sample(range(n),n)
            for i in range(0,n,players):
                group = indices[i:i+players]
                yield dict(format=fmt,seed=rng.randrange(10000000,30000000),
                           indices=group+indices[:players-len(group)],take=len(group),split=part,
                           limit=36,allLearn=True,opponent="self")


def run(args):
    baseline = json.loads((BASE/"results.json").read_text())
    base = BASE/"actor.json"
    if hashlib.sha256(base.read_bytes()).hexdigest()!=baseline["策略摘要"]:
        raise ValueError("冻结的战术权重已更改")
    if args.mode=="survey":
        jobs = list(survey())
    else:
        jobs = list(schedule(base,"test",baseline["随机种子"],baseline["轮换次数"],True))
    def signature():
        return [digest_code(),hashlib.sha256(args.policy.read_bytes()).hexdigest(),
                hashlib.sha256(Path(__file__).read_bytes()).hexdigest()]
    stamp = signature()
    for job in jobs:
        job.pop("files",None)
        job["trackFormation"]=True
    done=0
    if args.output.exists():
        with args.output.open() as src:
            for line in src:
                row=json.loads(line)
                if done>=len(jobs) or row["job"]!=jobs[done] or row["stamp"]!=stamp:
                    raise ValueError("续跑参数和历史数据不一致")
                done+=1
    files=dict(actor=str(base),formation=str(args.policy.resolve()))
    print("已完成",done,"总数",len(jobs),flush=True)
    with args.output.open("a") as out, Arena(args.workers) as arena:
        todo = jobs[done:]
        for job,r in zip(todo,arena.run([dict(j,files=files) for j in todo]),strict=True):
            if r["rejects"]:
                raise ValueError(f"对局 {r['seed']} 动作被拒 {r['rejects']}")
            r.pop("trajectories")
            for trace in r.get("formations",[]):
                if "opening" not in trace:
                    raise ValueError("缺少开局策略")
                trace.pop("steps")
            print(json.dumps(dict(job=job,match=r,stamp=stamp),separators=(",",":")),file=out,flush=True)
            done+=1
            if done%40==0:
                print("已完成",done,job["format"],flush=True)
    if done!=len(jobs) or signature()!=stamp:
        raise ValueError("实验文件变更或赛程不完整")
    print("评测完成",done)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("mode",choices=["survey","matches"])
    parser.add_argument("policy",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--workers",type=int,default=8)
    run(parser.parse_args())
