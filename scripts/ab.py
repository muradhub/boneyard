"""Short A/B training runs with equal step budgets.

python scripts/ab.py --steps 6e6 --seeds 1 2 --parallel 2 \
    base: "bigclip:--clip 0.3" "othercode@/content/other:--lr 1e-3"

Each variant is `name[@source_dir]:flags for domino.train`. The first one is the baseline.
Reports final utility against the club bot (2048 duplicate deals per mode), the average over
the learning curve, training speed, and duplicate-deal play against the baseline.
"""
import argparse
import json
import os
import shlex
import subprocess
import sys
import time

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("variants", nargs="+")
    ap.add_argument("--steps", type=float, default=6e6)
    ap.add_argument("--seeds", type=int, nargs="+", default=[1])
    ap.add_argument("--parallel", type=int, default=1)
    ap.add_argument("--deals", type=int, default=2048)
    ap.add_argument("--out", default=os.path.join(ROOT, "runs", "ab"))
    a = ap.parse_args()
    jobs, running = [], []
    for spec in a.variants:
        head, _, flags = spec.partition(":")
        name, _, src = head.partition("@")
        for seed in a.seeds:
            out = os.path.abspath(os.path.join(a.out, f"{name}-s{seed}"))
            cmd = [sys.executable, "-m", "domino.train", "--out", out, "--seed", str(seed),
                   "--total_steps", str(int(a.steps)), "--eval_every", "4", "--eval_deals", "128",
                   *shlex.split(flags)]
            jobs.append((name, seed, out, cmd, src or ROOT))
    t0 = time.time()
    for name, seed, out, cmd, src in jobs:
        while sum(p.poll() is None for p, _ in running) >= a.parallel:
            time.sleep(0.5)
        os.makedirs(out, exist_ok=True)
        log = open(os.path.join(out, "log.txt"), "w")
        running.append((subprocess.Popen(cmd, cwd=src, stdout=log, stderr=subprocess.STDOUT), out))
    for p, out in running:
        if p.wait():
            print(open(os.path.join(out, "log.txt")).read()[-3000:])
            sys.exit(f"{out} failed")

    sys.path.insert(0, ROOT)
    import torch
    from domino.bots import BOTS, net_policy
    from domino.evaluate import load_policy, summary

    dev = "cuda" if torch.cuda.is_available() else "cpu"
    base = {}
    print(f"trained in {time.time() - t0:.0f}s, {a.steps/1e6:.1f}M steps each")
    print(f"{'variant':>16} seed  vs club   curve avg   steps/s   vs baseline")
    for name, seed, out, _, src in jobs:
        hist = json.load(open(os.path.join(out, "history.json")))
        curve = sum(h["vs_club"] for h in hist) / len(hist)
        sps = sum(h["sps"] for h in hist) / len(hist)
        try:
            cand = net_policy(load_policy(os.path.join(out, "final.pt"), dev))
            final = summary(cand, BOTS["club"], deals=a.deals, device=dev, seed=777)["utility"]
            base.setdefault(seed, cand)
            duel = summary(cand, base[seed], deals=a.deals, device=dev, seed=778)["utility"]
        except Exception as e:  # different architecture in the other source tree
            final, duel = hist[-1]["vs_club"], float("nan")
            print("  (head-to-head skipped:", type(e).__name__, "- shapes differ)")
        print(f"{name:>16} {seed:>4}  {final:+.4f}   {curve:+.4f}   {sps/1e3:6.0f}k   {duel:+.4f}", flush=True)


if __name__ == "__main__":
    main()
