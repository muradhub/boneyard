"""Records Python games and network outputs that the browser code must reproduce."""
import json
import os
import sys

import torch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from domino.bots import _pick, club_bot  # noqa: E402
from domino.env import DominoEnv  # noqa: E402
from domino.export import export  # noqa: E402
from domino.model import PolicyNet  # noqa: E402
from domino.obs import encode  # noqa: E402
from domino.tiles import NUM_MODES  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "..", "web", "tests", "fixtures")


def main():
    os.makedirs(OUT, exist_ok=True)
    torch.manual_seed(0)
    net = PolicyNet(16, 2)
    torch.nn.init.normal_(net.pi.weight)
    torch.nn.init.normal_(net.move.weight, std=0.25)
    ck = os.path.join(OUT, "tiny.pt")
    torch.save(dict(net=dict(hidden=16, blocks=2), policy=net.state_dict()), ck)
    export(ck, OUT)
    os.remove(ck)
    net.load_state_dict({k: v.half().float() for k, v in net.state_dict().items()})

    B = NUM_MODES * 3
    env = DominoEnv(B, seed=11)
    env.reset(mode=torch.arange(B) % NUM_MODES)
    games = [dict(variant=int(env.variant[i]), table=int(env.table[i]), starter=int(env.cur[i]),
                  deck=env.deck[i].tolist(), steps=[], points=[0, 0, 0, 0]) for i in range(B)]
    live = torch.ones(B, dtype=torch.bool)
    while live.any():
        v = env.view()
        obs = encode(v)
        with torch.no_grad():
            logits, read = net(obs)
        rand = _pick(torch.rand(B, 56, generator=env.gen) * 9, v.legal, env.gen)
        act = torch.where(torch.rand(B, generator=env.gen) < 0.5, rand, club_bot(v, env.gen))
        seats = env.cur.clone()
        r = env.step(act)
        for i in live.nonzero().flatten().tolist():
            nz = obs[i].nonzero().flatten().tolist()
            games[i]["steps"].append(dict(
                seat=int(seats[i]), action=int(act[i]), legal=v.legal[i].nonzero().flatten().tolist(),
                obs={k: round(float(obs[i, k]), 5) for k in nz},
                logits=[round(x, 3) for x in logits[i].tolist()],
                read=[round(x, 3) for x in read[i].flatten().tolist()[:12]]))
            for s in range(4):
                games[i]["points"][s] += int(r.points[i, s])
            if r.done[i]:
                games[i]["winner"] = int(r.winner[i])
        live &= ~r.done
    with open(os.path.join(OUT, "games.json"), "w") as f:
        json.dump(games, f, separators=(",", ":"))
    print(len(games), "games")


if __name__ == "__main__":
    main()
