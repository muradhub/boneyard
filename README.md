# Boneyard

Dominoes in the browser against an AI that learned by playing itself. It never sees your tiles.

**[Play it here](https://muradhub.github.io/boneyard/)**

![A 1v1 game in progress](docs/duel.jpg)

- Three rule sets (Draw, Block and Fives) at four tables (1v1, 3 players, 4 players, 2v2 teams)
- In Fives the first double opens four ways, so there can be four ends to play on and to count
- Four levels, from Rookie to Master, picked separately for everyone else at the table, your partner included
- A hint button, and "Their read": what an opponent thinks you hold, worked out from play alone.
  The hints you used stand beside your score after each round
- Quiet background music, electric piano and strings, composed as you play
- No account, no server and no build step. The network is a 1.25 MB file that runs on your own machine

A personal project by [muradhub](https://github.com/muradhub), enhanced with AI coding agents.

| Four players, evening, "Their read" open | On a phone-sized screen |
|---|---|
| ![Four players in the evening theme](docs/four-players.jpg) | <img src="docs/phone.jpg" alt="The phone layout" width="220"> |

## It does not cheat

Every player, in the game and in training, gets only what a person in that seat would know: their own tiles, the
table, how many tiles the others hold, and who had to draw or pass. That also goes for the value network, which many
training setups let see every hand. The strongest level looks ahead by *imagining* hands that fit what it has seen.

[`tests/test_no_leak.py`](tests/test_no_leak.py) and [`web/tests/no_leak.test.js`](web/tests/no_leak.test.js) reshuffle
all hidden tiles and require exactly the same inputs and moves.

## How strong is it?

**It has not been measured against people.** These are results against two computer opponents written by hand:

- **Club** follows sound rules of thumb: shed heavy tiles and doubles early, stay flexible, block suits the others lack.
- **Expert** also remembers every pass and draw, imagines 32 deals that fit them, and plays each possible move out.

The network plays its first choice, without looking ahead. All other seats belong to the opponent, or both seats of the
other team in 2v2. "Points per round" is its own score minus the average rival's.

| Rules | Table | Matches to 100 won against Club | Points per round against Club | Points per round against Expert |
|---|---|---|---|---|
| Draw | 1v1 | 86% (even: 50%) | +7.9 ± 0.3 | +2.9 ± 0.4 |
| Draw | 3 players | 44% (even: 33%) | +3.0 ± 0.2 | +1.0 ± 0.3 |
| Draw | 4 players | 31% (even: 25%) | +2.0 ± 0.2 | +1.1 ± 0.3 |
| Draw | 2v2 | 68% (even: 50%) | +5.9 ± 0.3 | +1.6 ± 0.5 |
| Block | 1v1 | 89% (even: 50%) | +2.4 ± 0.1 | +0.7 ± 0.1 |
| Block | 3 players | 60% (even: 33%) | +2.8 ± 0.1 | +1.4 ± 0.2 |
| Block | 4 players | 47% (even: 25%) | +3.5 ± 0.1 | +0.2 ± 0.2 |
| Block | 2v2 | 85% (even: 50%) | +4.7 ± 0.2 | +2.0 ± 0.3 |
| Fives | 1v1 | 69% (even: 50%) | +8.7 ± 0.3 | +1.8 ± 0.5 |
| Fives | 3 players | 41% (even: 33%) | +3.1 ± 0.2 | +1.2 ± 0.4 |
| Fives | 4 players | 31% (even: 25%) | +2.3 ± 0.2 | +0.6 ± 0.3 |
| Fives | 2v2 | 60% (even: 50%) | +5.2 ± 0.4 | +1.2 ± 0.5 |

The ± is one standard error; for the match column it is about one percentage point. Every deal is replayed with the
network in each seat, so lucky hands largely cancel out: 4,096 deals and 2,048 matches per row against Club, 2,048 deals
against Expert.

**Four ends in Fives.** The rows above, and all of the training, use the simpler chain with two ends. In the browser the
first double opens four ways, and the network copes without having been retrained: it is shown the ends two at a time,
and points are counted over all of them. It keeps most of its lead over Club (points per deal, network and Club in
alternate seats, 2,500 deals per table, both columns on the same deals):

| Fives | Two ends | Four ends |
|---|---|---|
| 1v1 | +7.9 ± 0.4 | +5.4 ± 0.4 |
| 3 players | +4.5 ± 0.5 | +4.3 ± 0.4 |
| 4 players | +5.3 ± 0.6 | +4.9 ± 0.5 |
| 2v2 | +5.5 ± 0.4 | +4.5 ± 0.4 |

Looking ahead makes it stronger still. With 32 imagined deals per move it beats the plain network in 11 of the 12 modes,
is level in 1v1 Block, and is clearly ahead of Expert in all 12. In the browser, Master beat Shark by 2.3 ± 0.6 points
per deal in 1v1 (240 deals). With four ends in Fives, 32 imagined deals per move were worth 4.3 ± 1.0 points per deal
against the plain network in 1v1 (240 deals).

| Level | How it plays |
|---|---|
| Rookie | Drops its heaviest tile and blunders now and then |
| Regular | The club player |
| Shark | The network's first choice |
| Master | The network, plus up to 1.2 seconds of looking ahead through deals it imagines |

## Run it yourself

The game is plain files, so any web server will do:

```bash
python -m http.server 8123 --directory web
```

Then open <http://localhost:8123>.

Training needs Python 3.10 or newer, PyTorch and NumPy:

```bash
python -m domino.train --out runs/main --total_steps 400000000 --eval_every 40    # add --resume to continue
python -m domino.evaluate runs/main/final.pt --rival club --deals 4096 --matches 2048
python -m domino.export runs/main/final.pt web/model
bash scripts/test.sh                                                               # needs pytest and Node 22
```

The published network took 400 million decisions, about 88 minutes of training on a free Colab T4.
[`notebooks/train_colab.ipynb`](notebooks/train_colab.ipynb) does the same steps in Colab.

The [short training study](docs/signal-study.md) compares equal decision budgets at two model sizes
and measures the browser's endgame search against the original Master.

## How it works

- **Engine** (`domino/env.py`): thousands of tables at once on the graphics card. The browser has its own version
  (`web/js/engine.js`), and tests replay recorded Python games in it move by move. Only the browser has the four-ended
  chain, laid out in `web/js/layout.js`.
- **Training** (`domino/ppo.py`): PPO, with one network playing every seat against itself. Each seat learns only from its
  own decisions.
- **Network** (`domino/model.py`): three residual layers of 384 units. It scores the 56 possible moves, partly by the
  board each would leave behind, and guesses who holds every unseen tile.
- **Master** (`web/js/players.js`) samples possible hands consistent with public information and plays out
  candidate moves with the network. In small duel and team endings where only one deal is possible and
  the stock is empty, it tries to solve the remaining game exactly.
- **Table** (`web/js/table3d.js`): three.js on its own thread. It draws only when something changed, to stay smooth on
  integrated graphics. In a browser without graphics acceleration, `web/js/soft.js` lights the table top once and
  paints the tiles over it in 2D, about 40 times faster than drawing all of it in 3D on the processor.

## Enhanced with AI agents

AI coding agents were set to work on separate parts of the project: finding bugs, faster learning, a faster browser AI,
smoother animation, and checking that nothing cheats. Each had to back its ideas with a test or a short experiment, and
many ideas were turned down. [`report.md`](report.md) lists every suggestion, the evidence, and what was decided.

## Known limits

- Tested in Chrome on Windows and on one Android phone. It has not been tried in Safari or Firefox.
- If tiles move in jerks on a computer, check that graphics acceleration is on in the browser's system settings.
- With three or four players under Draw and Fives, the network wins only somewhat more matches than its even share.

## Licence

[MIT](LICENSE). The game includes [three.js](web/vendor/three.LICENSE) (MIT) and the
[Gabarito](web/fonts/gabarito.LICENSE) typeface under their own licences.
