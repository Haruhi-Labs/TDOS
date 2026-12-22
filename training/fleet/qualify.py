"""固定赛程和门槛。续跑必须使用相同模型、对局代码和参数。"""
import argparse
import hashlib
import json
import random
from pathlib import Path

from arena import Arena, BASE
from evaluate import summary

TARGETS = {"normal":.8, "duel":.6, "2v2":.6, "3v3":.6, "ffa6":.3}
ROUNDS = {"normal":36,"duel":36,"2v2":18,"3v3":18,"ffa3":6,"ffa4":5,"ffa5":4,
          "ffa6":8,"mixed-2v2":6,"mixed-3v3":6}


def schedule(model, split, seed, cycles=1, shuffle=False):
    for group, rounds in ROUNDS.items():
        fmt = "duel" if group=="normal" else group.removeprefix("mixed-")
        ffa = fmt.startswith("ffa")
        count = int(fmt[-1]) if ffa else 2 if fmt=="duel" else int(fmt[0])*2
        mixed = group.startswith("mixed-")
        rng = random.Random(f"{seed}-{group}")
        order = []
        for i in range(rounds*cycles):
            if shuffle and len(order) < count:
                # 完整轮换后重新洗牌，禁止同场重复阵容。
                order = rng.sample(range(72),72)
            lineup = dict(indices=order[:count]) if shuffle else dict(offset=i*count)
            del order[:count]
            for j in range(count if ffa else 2):
                for baseline in ([False,True] if mixed else [False]):
                    yield dict(format=fmt, group=group, seed=6*(seed+i)+(j if ffa else 0),
                               split=split, flip=not ffa and j==1, mixed=mixed, **lineup,
                               baseline=baseline, opponent="normal" if group=="normal" else "master",
                               files={"actor":str(model.resolve())})


def check(results, rejects):
    def rate(group):
        r = results[group]
        return r[1]/(r[1]+r[0]+r[-1])
    failures = [group for group, goal in TARGETS.items() if rate(group)<goal]
    for group in ["ffa3","ffa4","ffa5"]:
        if rate(group)<=1/int(group[-1]):
            failures.append(group)
    for group in ["mixed-2v2","mixed-3v3"]:
        if rate(group)<=rate(group+"-规则对照"):
            failures.append(group)
    if rejects:
        failures.append("动作被拒绝")
    if failures:
        raise SystemExit("未达标 " + "、".join(failures))
    print("所有预设门槛通过")


def digest_code(*, portable=False):
    digest = hashlib.sha256()
    paths = [BASE/f"{key}.mjs" for key in ("controller","arena","worker","orders","sensing","network","runtime","formation")]
    paths.extend((BASE.parent.parent/"shared").rglob("*.[jt]s"))
    for path in sorted(paths):
        relative = path.relative_to(BASE.parent.parent).as_posix()
        # 原始赛程仍核对完整目录。可移植报告剔除仅本机存在且未导入的旧模拟器副本。
        if portable and relative in {"shared/game-core.baseline.js", "shared/game-core.fair0.js"}:
            continue
        digest.update(relative.encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()


def run(args):
    if args.cycles < 1:
        raise ValueError("轮换次数必须为正数")
    jobs = list(schedule(args.model,args.split,args.seed,args.cycles,args.shuffle))
    digest = hashlib.sha256(args.model.read_bytes()).hexdigest()
    code = digest_code()
    done = 0
    if args.output.exists():
        with args.output.open() as source:
            for entry in map(json.loads,source):
                if (done >= len(jobs) or entry["job"] != jobs[done] or entry["model"] != digest
                        or entry.get("code") != code):
                    raise ValueError("历史评测与本轮参数、模型或代码不一致")
                done += 1
    print("模型摘要",digest,"已完成",done,"总场次",len(jobs),flush=True)
    with Arena(args.workers) as arena, args.output.open("a") as out:
        for job, match in zip(jobs[done:],arena.run(jobs[done:])):
            match.pop("trajectories")
            match.pop("loadouts")
            print(json.dumps(dict(job=job,match=match,model=digest,code=code)),file=out,flush=True)
            done += 1
            if done % 24==0:
                print("已完成",done,"最近赛制",job["group"],flush=True)
    if done != len(jobs) or digest != hashlib.sha256(args.model.read_bytes()).hexdigest() or code != digest_code():
        raise ValueError("评测未完成或文件已变更")
    check(*summary(args.output))


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--workers",type=int,default=7)
    parser.add_argument("--split",choices=["dev","test"],default="test")
    parser.add_argument("--seed",type=int,default=721405)
    parser.add_argument("--cycles",type=int,default=1)
    parser.add_argument("--shuffle",action="store_true")
    run(parser.parse_args())
