"""Run from the repository root with python -m scripts.compare_short guided:base ..."""
import argparse
import json
import math

from domino.bots import net_policy
from domino.evaluate import load_policy, play_rounds
from domino.export import load_export
from domino.tiles import NUM_MODES


def player(name):
    model = load_export("web/model") if name == "shipped" else load_policy(f"runs/{name}/final.pt")
    return net_policy(model.cuda())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("pairs", nargs="+")
    parser.add_argument("--deals", type=int, default=2048)
    parser.add_argument("--seed", type=int, default=59003)
    args = parser.parse_args()
    for pair in args.pairs:
        a, b = map(player, pair.split(":"))
        rows = [play_rounds(a, b, mode, deals=args.deals, seed=args.seed + mode, device="cuda")
                for mode in range(NUM_MODES)]
        mean = sum(r["utility"] for r in rows) / NUM_MODES
        se = math.sqrt(sum(r["utility_se"] ** 2 for r in rows)) / NUM_MODES
        print(json.dumps(dict(pair=pair, mean=mean, se=se, seed=args.seed,
                              deals=args.deals, rows=rows)), flush=True)


if __name__ == "__main__":
    main()
