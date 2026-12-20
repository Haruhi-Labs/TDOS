"""预先分离阵容、交换席位、平局和超时均不计胜。"""
import argparse
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
from arena import Arena, FORMATS


def evaluate(model, rounds, split, seed, groups, workers, output):
    jobs = []
    for i in range(rounds):
        for group in groups:
            mode = "duel" if group == "normal" else group.removeprefix("mixed-")
            copies = int(mode[-1]) if mode.startswith("ffa") else 2
            for j in range(copies):
                jobs.append(dict(format=mode, seed=(seed+i)*6+(j if copies>2 else 0),
                                 flip=bool(j%2), split=split, mixed=group.startswith("mixed-"),
                                 opponent="normal" if group=="normal" else "master",
                                 files={"actor":str(model.resolve())} if model else {}))
    with Arena(workers) as arena, output.open("x") as out:
        for i, (job, match) in enumerate(zip(jobs,arena.run(jobs))):
            match.pop("trajectories")
            print(json.dumps(dict(job=job, match=match)), file=out, flush=True)
            if (i+1)%20 == 0:
                print("完成",i+1,"/",len(jobs),flush=True)


def summary(path):
    results = defaultdict(Counter)
    rejects = Counter()
    for entry in map(json.loads, path.open()):
        job, match = entry["job"], entry["match"]
        group = ("mixed-" if job["mixed"] else "") + (job["format"] if job["opponent"]=="master" else "normal")
        if job.get("baseline"): group += "-规则对照"
        results[group][match["result"]] += 1
        results[group]["timeout"] += int(not match["finished"])
        rejects.update(match["rejects"])
    for group, r in results.items():
        n = r[1]+r[0]+r[-1]
        p = r[1]/n
        z = 1.96
        center = (p + z*z/(2*n))/(1+z*z/n)
        half = z*math.sqrt(p*(1-p)/n+z*z/(4*n*n))/(1+z*z/n)
        print(f"{group} 胜 {r[1]}/{n} ({p:.1%}) 参考区间 [{center-half:.1%}, {center+half:.1%}] 超时 {r['timeout']}")
    print("动作拒绝",dict(rejects))
    return results, rejects


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", type=Path)
    parser.add_argument("--split",choices=["dev","test"],default="dev")
    parser.add_argument("--rounds",type=int,default=4)
    parser.add_argument("--groups",nargs="+",default=["normal",*FORMATS])
    parser.add_argument("--workers",type=int,default=6)
    parser.add_argument("--seed",type=int,default=832357)
    parser.add_argument("--summary",action="store_true")
    args = parser.parse_args()
    if not args.summary:
        evaluate(args.model,args.rounds,args.split,args.seed,args.groups,args.workers,args.output)
    summary(args.output)
