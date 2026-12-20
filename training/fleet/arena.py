"""多进程复用无画面模拟器。每个工作线程独占一个节点进程。"""
import json
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = Path(__file__).resolve().parent
FORMATS = ["duel", "2v2", "3v3", "ffa3", "ffa4", "ffa5", "ffa6"]


class Arena:
    def __init__(self, workers):
        self.pool = ThreadPoolExecutor(max_workers=workers)
        self.local = threading.local()
        self.children = []

    def play(self, args):
        if not hasattr(self.local, "child"):
            child = subprocess.Popen(["node", str(BASE / "worker.mjs")], text=True,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            self.children.append(child)
            self.local.child = child
        child = self.local.child
        child.stdin.write(json.dumps(args) + "\n")
        child.stdin.flush()
        line = child.stdout.readline()
        if not line:
            raise RuntimeError(f"对局进程退出，参数为 {args}")
        return json.loads(line)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.pool.shutdown(cancel_futures=True)
        for child in self.children:
            child.stdin.close()
            child.wait()

    def run(self, jobs):
        return self.pool.map(self.play, jobs)
