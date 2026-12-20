"""生成含战术标签的专家对局，开发期与规则基线交手。"""
import argparse
import json
from arena import Arena, FORMATS

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output")
    parser.add_argument("--rounds", type=int, default=12)
    parser.add_argument("--seed", type=int, default=10000)
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    jobs = [dict(format=f, opponent=o, seed=args.seed+i, flip=i % 2 == 1, record=True, limit=330)
            for i in range(args.rounds)
            for f, o in [("duel", "normal"), ("duel", "master"), ("2v2", "master"), ("3v3", "master"),
                         (FORMATS[3+i % 4], "master"), ("ffa6", "master")]]
    with Arena(args.workers) as a, open(args.output, "x") as out:
        for j, r in zip(jobs, a.run(jobs)):
            r["opponent"] = j["opponent"]
            print(json.dumps(r, separators=(",", ":")), file=out, flush=True)
            print(r["format"], r["opponent"], r["result"], round(r["seconds"]), r["rejects"], flush=True)
