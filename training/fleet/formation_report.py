"""将受控开局概率、全阵容实测时机与留出对抗分开，核对各自的样本分母。"""
import argparse
import csv
import hashlib
import json
import math
import statistics as stats
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

from arena import BASE, FORMATS
from qualify import digest_code, schedule
from study import survey

NAMES = dict(haruhi="春日",koizumi="古泉",yuki="长门",future1096="朝比奈",kyon="阿虚",
             tsuruya="鹤屋",asakura="朝仓",shamisen="三味线",bunny_haruhi="兔女郎春日")
MODES = dict(zip(FORMATS,["1v1","2v2","3v3","三方混战","四方混战","五方混战","六方混战"]))


def key(fmt, lineup):
    return (fmt, *(lineup[k] for k in ("main","sub1","sub2")))


def read_scores(path):
    scores = {}
    with path.open() as stream:
        for line in stream:
            fmt, lineup, *policies = json.loads(line)
            k = key(fmt,lineup)
            if k in scores or len(set(k[1:]))!=3 or set(k[1:])-NAMES.keys() or len(policies)!=1 or any(
                    len(p)!=3 or min(p)<0 or not math.isclose(sum(p),1) for p in policies):
                raise ValueError("开局策略数据无效")
            scores[k]=policies
    if Counter(k[0] for k in scores)!={f:504 for f in FORMATS}:
        raise ValueError("开局覆盖不全")
    return scores


def opening_summary(scores):
    result = {}
    for fmt in FORMATS:
        group = {k:p[0] for k,p in scores.items() if k[0]==fmt}
        def describe(k):
            return dict(阵容=list(k[1:]),开局全分=round(group[k][2],7))
        ordered = sorted(group,key=lambda k:group[k][2])
        means = [round(stats.mean(p),7) for p in zip(*group.values(),strict=True)]
        result[fmt] = dict(阵容数=len(group),保持=means[0],只分一艘=means[1],立即全分=means[2],
                           全分最低=describe(ordered[0]),全分最高=describe(ordered[-1]))
    return result


def data(path,jobs,stamp):
    with path.open() as stream:
        for row,job in zip(map(json.loads,stream),jobs,strict=True):
            job.pop("files",None)
            job["trackFormation"]=True
            m=row["match"]
            if (row["stamp"]!=stamp or job!=row["job"] or m["seed"]!=job["seed"] or
                    m["format"]!=job["format"] or m["rejects"] or m["result"] not in (-1,0,1)
                    or (not m["finished"] and m["result"]!=0)):
                raise ValueError("对局摘要、顺序或指令校验不通过")
            yield job,m


def timing(rows):
    def median(field):
        seconds = [r[field]/30 for r in rows if r[field] is not None]
        return round(stats.median(seconds),2) if seconds else None
    return dict(席次=len(rows),开局维持=sum(r["first"]!=0 for r in rows),
                开局仅一艘=sum(r["first"]==0 and r["second"]!=0 for r in rows),
                开局全分=sum(r["second"]==0 for r in rows),
                同帧放两艘=sum(r["second"] is not None and r["first"]==r["second"] for r in rows),
                首舰中位秒=median("first"),次舰中位秒=median("second"),
                缺首次指令=sum(r["first"] is None for r in rows),
                缺二次指令=sum(r["second"] is None for r in rows),
                接敌前全分=sum(r["second"] is not None and
                          (r["contact"] is None or r["second"]<r["contact"]) for r in rows),
                接敌帧全分=sum(r["second"] is not None and r["second"]==r["contact"] for r in rows))


def catalog(path, scores, stream):
    by_format = defaultdict(list)
    seen = set()
    with path.open("w",encoding="utf-8-sig",newline="") as output:
        out=csv.writer(output,lineterminator="\n")
        out.writerow(["模式","旗舰","副舰一","副舰二","维持概率","仅分第一艘概率","立即全分概率",
                      "首舰主动分离秒","次舰主动分离秒","初见敌舰秒","种子","席位","分区"])
        for job,m in stream:
            for lineup,r in zip(m["loadouts"][:job["take"]],m["formations"][:job["take"]],strict=True):
                k=key(job["format"],lineup)
                if k in seen:
                    raise ValueError("阵容重复计入")
                seen.add(k)
                by_format[k[0]].append(r)
                seconds = [round(r[f]/30,3) if r[f] is not None else "" for f in ["first","second","contact"]]
                out.writerow([MODES[k[0]],*(NAMES[name] for name in k[1:]),
                              *(round(p,6) for p in scores[k][0]),*seconds,job["seed"],r["seat"],job["split"]])
    if seen!=scores.keys():
        raise ValueError("阵容计时缺失")
    return {f:timing(rows) for f,rows in by_format.items()}


def paired(stream,baseline):
    results = defaultdict(list)
    times = defaultdict(list)
    for job,m in stream:
        group=job["group"]+("-规则对照" if job["baseline"] else "")
        results[group].append("超" if not m["finished"] else {1:"胜",0:"平",-1:"负"}[m["result"]])
        times[group].extend(m.get("formations",[]))
    summary={}
    for group,archived in baseline["结果"].items():
        before=archived["逐局"]
        after="".join(results[group])
        if group.endswith("规则对照") and after!=before:
            raise ValueError("原样复演的纯规则对照与存档不一致")
        pairs=Counter((a=="胜",b=="胜") for a,b in zip(before,after,strict=True))
        summary[group]=dict(场次=len(after),旧胜=before.count("胜"),新胜=after.count("胜"),
                            仅旧胜=pairs[True,False],仅新胜=pairs[False,True],超时=after.count("超"),
                            主动分舰=timing(times[group]),逐局=after)
    return summary


def main(args):
    baseline=json.loads((BASE/"results.json").read_text())
    stamp=[digest_code(),hashlib.sha256(args.policy.read_bytes()).hexdigest(),
           hashlib.sha256((BASE/"study.py").read_bytes()).hexdigest()]
    # 两次训练覆盖相同阵容，需重新推理以防误用另一模型的概率文件。
    expected = subprocess.check_output(["node",BASE/"opening.mjs",args.policy])
    if expected!=args.opening.read_bytes():
        raise ValueError("开局概率与指定模型复演不符")
    scores=read_scores(args.opening)
    if hashlib.sha256((BASE/"actor.json").read_bytes()).hexdigest()!=baseline["策略摘要"]:
        raise ValueError("基础战术与对照存档不符")
    report=dict(分舰策略摘要=stamp[1],模拟代码摘要=digest_code(portable=True),评测程序摘要=stamp[2],
                战术摘要=baseline["策略摘要"],开局文件摘要=hashlib.sha256(expected).hexdigest(),
                原赛程种子=baseline["随机种子"],
                开局分布=opening_summary(scores))
    if args.survey:
        report["开局巡检"]=catalog(args.csv,scores,data(args.survey,survey(),stamp))
    if args.matches:
        jobs=schedule(BASE/"actor.json","test",baseline["随机种子"],baseline["轮换次数"],True)
        report["对抗"]=paired(data(args.matches,jobs,stamp),baseline)
    for name,rows in report.items():
        if isinstance(rows,dict):
            for k,r in rows.items():
                print(k,{field:v for field,v in r.items() if field!="逐局"})
    if args.report:
        content=json.dumps(report,indent=2,ensure_ascii=False)+"\n"
        if args.report.exists() and args.report.read_text()!=content:
            raise ValueError("复核结果与存档不符")
        if not args.report.exists():
            args.report.write_text(content)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("policy",type=Path)
    parser.add_argument("opening",type=Path)
    parser.add_argument("--matches",type=Path)
    parser.add_argument("--survey",type=Path)
    parser.add_argument("--csv",type=Path,default=BASE/"runs"/"formation.csv")
    parser.add_argument("--report",type=Path)
    main(parser.parse_args())
