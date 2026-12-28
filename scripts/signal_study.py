"""Reproduce the short GPU experiment with python -m scripts.signal_study."""
from pathlib import Path
import subprocess
import sys

import torch


RUNS = {
    "base": (384, 1, []),
    "phase": (384, 1, ["--opening_weight", "0.25"]),
    "short": (384, 1, ["--lam", "0.4"]),
    "guided": (384, 1, ["--teacher_coef", "0.35"]),
    "imitate": (384, 1, ["--teacher_coef", "0.35", "--actor_coef", "0"]),
    "wide": (640, 2, []),
    "wideguide": (640, 2, ["--teacher_coef", "0.35"]),
}


def main():
    if not torch.cuda.is_available():
        sys.exit("This study requires a GPU runtime.")
    for name, (width, seed, flags) in RUNS.items():
        folder = Path("runs") / name
        if folder.exists():
            sys.exit(f"{folder} already exists. Use a clean checkout to reproduce the study.")
        subprocess.run([
            sys.executable, "-m", "domino.train", "--out", str(folder),
            "--total_steps", "3145728", "--hidden", str(width), "--seed", str(seed),
            "--eval_every", "4", "--eval_deals", "512", "--eval_rivals", "club", *flags,
        ], check=True)
    subprocess.run([
        sys.executable, "-m", "scripts.compare_short", "guided:base", "guided:shipped",
        "phase:base", "short:base", "wideguide:wide", "wideguide:shipped", "guided:imitate",
    ], check=True)


if __name__ == "__main__":
    main()
