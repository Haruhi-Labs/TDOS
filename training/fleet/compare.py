"""在相同场景比较手写教练、纯模仿和强化策略，共享同一套低层控制。"""
import argparse
import json
from collections import Counter, defaultdict
from pathlib import Path

from arena import Arena
from qualify import schedule


def run(args):
    paths = {"教练":{}, "模仿":{"actor":str(args.bc.resolve())}, "强化":{"actor":str(args.rl.resolve())}}
    jobs = []
    for job in schedule(args.rl, "dev", 412809, shuffle=True):
        if job["mixed"] or job["group"] in ("ffa4","ffa5"):
            continue
        if job["seed"] >= 6*(412809+args.rounds):
            continue
        for name, files in paths.items():
            jobs.append(dict(job, files=files, policy=name))
    wins = defaultdict(Counter)
    with Arena(args.workers) as arena, args.output.open("x") as out:
        for i, (job, match) in enumerate(zip(jobs,arena.run(jobs))):
            if match["rejects"]:
                raise ValueError(f"出现动作拒绝 {match['rejects']}")
            group = job["group"]
            wins[group][job["policy"]] += int(match["result"]==1)
            wins[group]["局数"] += int(job["policy"]=="教练")
            print(json.dumps(dict(job=job, match=match),ensure_ascii=False),file=out,flush=True)
            if (i+1)%30 == 0:
                print("已完成",i+1,"总场次",len(jobs),flush=True)
    for group, row in wins.items():
        print(group,dict(row))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("bc",type=Path)
    parser.add_argument("rl",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--rounds",type=int,default=8)
    parser.add_argument("--workers",type=int,default=4)
    run(parser.parse_args())
