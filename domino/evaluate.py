"""Head-to-head evaluation with duplicate deals and full matches."""
import argparse
import json

import torch

from .bots import BOTS, net_policy
from .env import DominoEnv, View
from .tiles import MODE_NAMES, NUM_MODES, TABLE_SEATS, TEAMS


def _seat_plan(mode, B, device):
    """Which seats the candidate takes: every deal is replayed from every side."""
    table = mode % 4
    k = 2 if table == TEAMS else TABLE_SEATS[table]
    turn = torch.arange(B, device=device) % k
    seats = torch.arange(4, device=device)[None]
    mine = (seats % 2 == turn[:, None]) if table == TEAMS else (seats == turn[:, None])
    return mine & (seats < TABLE_SEATS[table]), k


def _bot_generators(device, seed):
    return tuple(torch.Generator(device=device).manual_seed(seed ^ salt)
                 for salt in (0x13579BDF, 0x2468ACE0))


def _actions(view, live, candidate_turn, cand, rival, generators):
    # Finished tables still advance in the engine, but need no policy calls.
    action = view.legal.long().argmax(1)
    for mask, bot, gen in zip((candidate_turn, ~candidate_turn), (cand, rival), generators):
        rows = (live & mask).nonzero().flatten()
        if rows.numel():
            action[rows] = bot(View(*(x[rows] for x in view)), gen)
    return action


@torch.no_grad()
def play_rounds(cand, rival, mode, deals=1024, device="cpu", seed=0):
    """Average utility and win share of `cand` against tables full of `rival`.

    Each deal (hands, boneyard order, starter) is replayed with the candidate in every
    seat, so luck of the draw largely cancels."""
    k = 2 if mode % 4 == TEAMS else TABLE_SEATS[mode % 4]
    B = deals * k
    env = DominoEnv(B, device, seed=seed)
    generators = _bot_generators(device, seed)
    n = TABLE_SEATS[mode % 4]
    deck = torch.rand(deals, 28, device=device, generator=env.gen).argsort(-1)
    start = torch.randint(0, n, (deals,), device=device, generator=env.gen)
    env.reset(mode=mode, deck=deck.repeat_interleave(k, 0), starter=start.repeat_interleave(k))
    mine, _ = _seat_plan(mode, B, device)
    i = torch.arange(B, device=device)
    util, won = torch.zeros(B, device=device), torch.zeros(B, device=device)
    tied = torch.zeros(B, device=device)
    live = torch.ones(B, dtype=torch.bool, device=device)
    seat = mine.int().argmax(1)
    while live.any():
        v = env.view()
        act = _actions(v, live, mine[i, env.cur], cand, rival, generators)
        r = env.step(act)
        util += r.reward[i, seat] * live
        w = r.winner
        won += (live & r.done & (w >= 0) & mine[i, w.clamp(min=0)]).float()
        tied += (live & r.done & (w < 0)).float()
        live &= ~r.done
    per_deal = util.view(deals, k).mean(1)
    wins = won.view(deals, k).mean(1)
    fair = 0.5 if mode % 4 == TEAMS else 1 / n
    return dict(
        mode=MODE_NAMES[mode],
        utility=per_deal.mean().item(),
        utility_se=(per_deal.std() / deals**0.5).item(),
        round_win=wins.mean().item(),
        round_win_se=(wins.std() / deals**0.5).item(),
        round_tie=tied.mean().item(),
        fair=fair,
    )


@torch.no_grad()
def play_matches(cand, rival, mode, matches=512, target=100, device="cpu", seed=0):
    """Share of full matches (first side to `target` points) won by `cand`."""
    env = DominoEnv(matches, device, seed=seed, modes=[mode], winner_leads=True)
    generators = _bot_generators(device, seed)
    mine, _ = _seat_plan(mode, matches, device)
    i = torch.arange(matches, device=device)
    score = torch.zeros(matches, 4, device=device)
    live = torch.ones(matches, dtype=torch.bool, device=device)
    won = torch.zeros(matches, device=device)
    teams = mode % 4 == TEAMS
    while live.any():
        v = env.view()
        act = _actions(v, live, mine[i, env.cur], cand, rival, generators)
        r = env.step(act)
        gain = r.points + r.points[:, [2, 3, 0, 1]] if teams else r.points
        score += gain * live[:, None]
        over = live & r.done & (score.max(1).values >= target)
        best = score == score.max(1, keepdim=True).values
        share = (best & mine).sum(1) / best.sum(1)
        won = torch.where(over, share.float(), won)
        live &= ~over
    p = won.mean().item()
    fair = 0.5 if teams else 1 / TABLE_SEATS[mode % 4]
    return dict(mode=MODE_NAMES[mode], match_win=p, match_win_se=(won.std() / matches**0.5).item(), fair=fair)


def summary(cand, rival, modes=range(NUM_MODES), **kw):
    rows = [play_rounds(cand, rival, m, **kw) for m in modes]
    return dict(utility=sum(r["utility"] for r in rows) / len(rows), rows=rows)


def load_policy(path, device="cpu"):
    from .model import PolicyNet

    ck = torch.load(path, map_location=device, weights_only=True)
    net = PolicyNet(**ck["net"]).to(device)
    net.load_state_dict(ck["policy"])
    return net.eval()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("checkpoint")
    ap.add_argument("--rival", default="club", help="random, greedy, club, expert or a checkpoint path")
    ap.add_argument("--worlds", type=int, default=0, help="lookahead deals for the candidate (0 = network only)")
    ap.add_argument("--deals", type=int, default=2048)
    ap.add_argument("--matches", type=int, default=1024)
    ap.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    ap.add_argument("--json")
    a = ap.parse_args()
    from .search import expert_bot, search_policy

    net = load_policy(a.checkpoint, a.device)
    cand = search_policy(net, a.worlds) if a.worlds else net_policy(net)
    rivals = dict(BOTS, expert=expert_bot())
    rival = rivals[a.rival] if a.rival in rivals else net_policy(load_policy(a.rival, a.device))
    rows = []
    for m in range(NUM_MODES):
        r = play_rounds(cand, rival, m, a.deals, a.device)
        r.update(play_matches(cand, rival, m, a.matches, device=a.device))
        rows.append(r)
        print(f"{r['mode']:>10}  utility {r['utility']:+.3f} ±{r['utility_se']:.3f}   "
              f"round win {r['round_win']:.1%}   match win {r['match_win']:.1%} "
              f"±{r['match_win_se']:.1%}  (fair {r['fair']:.0%})", flush=True)
    if a.json:
        with open(a.json, "w") as f:
            json.dump(dict(checkpoint=a.checkpoint, rival=a.rival, worlds=a.worlds, rows=rows), f, indent=1)


if __name__ == "__main__":
    main()
