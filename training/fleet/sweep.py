"""所有可选有序阵容各出战一次，单独用来发现薄弱角色，不混入留出集胜率。"""
import argparse
import json
import random
from collections import Counter
from pathlib import Path

from arena import Arena
from evaluate import summary


def run(args):
    rng = random.Random(622406)
    jobs = []
    for split, count in [("train",360), ("dev",72), ("test",72)]:
        order = rng.sample(range(count),count)
        for i in range(0,count,2):
            for flip in [False,True]:
                jobs.append(dict(format="duel",seed=622406+len(jobs)//2,flip=flip,mixed=False,
                                 split=split, indices=order[i:i+2], opponent="master",
                                 files={"actor":str(args.model.resolve())}))
    seen = set()
    played, wins = Counter(), Counter()
    with Arena(args.workers) as arena, args.output.open("x") as out:
        for job, match in zip(jobs,arena.run(jobs)):
            choice = match["loadouts"][match["start"]]
            seen.add(tuple(choice[k] for k in ("main","sub1","sub2")))
            played[choice["main"]] += 1
            wins[choice["main"]] += int(match["result"]==1)
            print(json.dumps(dict(job=job,match=match)),file=out,flush=True)
            if len(seen)%72==0:
                print("已覆盖",len(seen),flush=True)
    for main in played:
        print(main,wins[main],"/",played[main])
    _, rejects = summary(args.output)
    if len(seen)!=504 or rejects:
        raise SystemExit("全阵容巡检失败")


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--workers",type=int,default=7)
    run(parser.parse_args())
