"""为归档候选生成不含本机路径的逐局结果，复查赛程、代码摘要与胜率。"""
import argparse
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

from evaluate import summary
from qualify import check, digest_code, schedule


def build(model, source, seed, cycles):
    digest = hashlib.sha256(model.read_bytes()).hexdigest()
    code = digest_code()
    rows = defaultdict(list)
    pairings = defaultdict(list)
    jobs = schedule(model,"test",seed,cycles,shuffle=True)
    with source.open() as stream:
        for job, entry in zip(jobs, map(json.loads,stream),strict=True):
            recorded = entry["job"].copy()
            job.pop("files")
            # 模型按内容验证，允许训练输出复制到正式归档位置。
            if (entry["model"]!=digest or entry["code"]!=code or
                    list(recorded.pop("files"))!=["actor"] or recorded!=job):
                raise ValueError("评测赛程或文件不匹配")
            match = entry["match"]
            if (job["seed"]!=match["seed"] or match["format"]!=job["format"]
                    or match["result"] not in [-1,0,1] or not match["finished"] and match["result"]!=0):
                raise ValueError("无效的对局记录")
            label = job["group"] + ("-规则对照" if job["baseline"] else "")
            score = match["result"]
            rows[label].append("超" if not match["finished"] else "胜" if score==1 else "负" if score==-1 else "平")
            pairings[label].append(job["indices"])
    check(*summary(source))
    groups = {}
    for key, outcomes in rows.items():
        if key.startswith("mixed-") and not key.endswith("-规则对照"):
            baseline = key+"-规则对照"
            if pairings[key]!=pairings[baseline]:
                raise ValueError("混编对照场景未正确匹配")
        groups[key] = dict(场次=len(outcomes),统计=dict(Counter(outcomes)),逐局="".join(outcomes))
    return dict(策略摘要=digest,模拟代码摘要=code,规则版本=json.loads(model.read_text())["rules"],
                分区="test",随机种子=seed,轮换次数=cycles,洗牌=True,结果=groups)


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model",type=Path)
    parser.add_argument("source",type=Path)
    parser.add_argument("report",type=Path)
    parser.add_argument("--seed",type=int,default=1659311)
    parser.add_argument("--cycles",type=int,default=2)
    args = parser.parse_args()
    result = build(args.model,args.source,args.seed,args.cycles)
    if args.report.exists():
        if json.loads(args.report.read_text())!=result:
            raise SystemExit("逐局结果与归档不一致")
        print("逐局结果与归档一致")
    else:
        args.report.write_text(json.dumps(result,indent=2,ensure_ascii=False)+"\n")
