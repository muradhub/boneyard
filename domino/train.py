"""python -m domino.train --out runs/main --max_minutes 60"""
import argparse
import dataclasses
import os

from .ppo import Config, Trainer


def main():
    ap = argparse.ArgumentParser()
    for f in dataclasses.fields(Config):
        if f.name == "mode_weights":
            ap.add_argument("--mode_weights", type=float, nargs=12)
        elif f.name == "eval_rivals":
            ap.add_argument("--eval_rivals", nargs="+")
        else:
            ap.add_argument(f"--{f.name}", type=type(f.default))
    ap.add_argument("--resume", action="store_true", help="continue from OUT/latest.pt")
    args = vars(ap.parse_args())
    resume = args.pop("resume")
    cfg = Config(**{k: v for k, v in args.items() if v is not None})
    latest = os.path.join(cfg.out, "latest.pt")
    trainer = Trainer(cfg)
    if resume and os.path.isfile(latest):
        trainer.load(latest)
        print(f"resumed at {trainer.steps/1e6:.1f}M steps", flush=True)
    elif resume:
        print(f"no checkpoint at {latest}, starting from scratch", flush=True)
    print("saved", trainer.train(log=lambda s: print(s, flush=True)))


if __name__ == "__main__":
    main()
