# Master endgames and short self-play runs

Based on muradhub/boneyard at `f049ef628b47b7347f8a196ba05565aa47f51ecc`. Training and evaluation ran on a free Colab T4. The deployed network is unchanged.

## What changed in play

Browser Master now tries alpha-beta search when public counts and voids imply exactly one allocation, the stock is empty, at most 12 tiles remain and the game is a duel or teams. It maximizes future point margin for the acting side, including passes, blocks and Fives scores. The network breaks ties. A 30,000-node limit and half the time budget bound the attempt. An incomplete search discards its partial scores and falls back to the original rollouts.

| Draw and two-ended Fives duels | Pairs | Ahead | Tied | Behind | Points per round ± SE |
|---|---:|---:|---:|---:|---:|
| Selected public endings | 150 | 15 | 135 | 0 | +0.287 ± 0.083 |
| Complete rounds, reduced opening budget | 300 | 23 | 277 | 0 | +0.233 ± 0.053 |

Each pair swaps sides on the same deal and averages the two point margins. A tied pair can include two decisive games. In the first test, Rookie played until an empty stock, eight or fewer tiles and a choice. This selected 150 of 854 deals. In the second test, both sides used the original search capped at four worlds per move until the solver could apply. The common prefix runs once. A game ending before that point counts as a tie. From the test position onward the reference uses the original Master settings (up to 1,536 worlds or 1.2 seconds), with solving disabled. Both players use the shipped weights.

These results cover two duel variants under the stated budgets. Full-budget complete matches, four-ended Fives and team strength remain unmeasured. Independent exhaustive play also checked the solver's values and moves in 30 small duel positions.

## Learning signal

Each run starts a new three-block network and uses 12 PPO updates of 262,144 decisions each, under 0.8% of the published model's 400M training decisions. The schedule decays across this short budget. The three checkpoints measure the averaged greedy policy against Club with 512 duplicate deals per mode, seed 12345, averaged equally across all 12 modes. Higher normalized utility is better. Runs overlapped on the VM, so compare decisions, not elapsed time.

- Opening weights start at 0.25 and reach 1 after two rotations of played tiles. They are normalized over choices in each minibatch. Forced moves, value training and tile reading keep their original treatment.
- The shorter trace uses GAE lambda 0.4 instead of 0.7.
- Guided PPO adds cross-entropy against the frozen browser policy's full legal move distribution on the same seat's observation. The coefficient is 0.35 times the fraction of training remaining, reaching zero at the last update. This uses prior training knowledge and extra inference per step.
- The imitation control zeroes the PPO actor term while keeping the same guidance, entropy, tile reading, value updates and KL guard.

### Utility against Club

| Training | Width | 1.05M | 2.10M | 3.15M | Mean of checkpoints |
|---|---:|---:|---:|---:|---:|
| PPO | 384 | .0082 | .0447 | .0512 | .0347 |
| Lighter opening | 384 | .0111 | .0325 | .0434 | .0290 |
| Shorter trace | 384 | −.0140 | .0249 | .0508 | .0206 |
| Guided PPO | 384 | .0472 | .0744 | .0802 | .0673 |
| Imitation control | 384 | .0050 | .0623 | .0892 | .0522 |
| PPO | 640 | .0046 | .0377 | .0509 | .0311 |
| Guided PPO | 640 | .0202 | .0674 | .0897 | .0591 |

### Held-out head-to-head utility

Each comparison uses 2,048 fresh deals per mode, seed 59003 plus the mode index, with sides rotated. All players here use greedy policies without search. Standard errors describe deal sampling. Only one training seed was run per width (1 at 384 and 2 at 640), so the results cannot isolate width from seed or estimate training variance.

| Candidate | Opponent | Mean ± SE |
|---|---|---:|
| Guided 384 | PPO 384 | +.0409 ± .0024 |
| Guided 640 | PPO 640 | +.0404 ± .0025 |
| Lighter opening | PPO 384 | +.0016 ± .0024 |
| Shorter trace | PPO 384 | +.0011 ± .0024 |
| Guided 384 | Imitation control | −.0089 ± .0021 |
| Guided 384 | Shipped Shark | −.0388 ± .0023 |
| Guided 640 | Shipped Shark | −.0392 ± .0023 |

Guidance improved the learning curve and beat the matched PPO baseline in all 12 modes at both widths. Both reward-only variants were inconclusive head to head and weaker on curve average. The imitation control learned more slowly at first but beat guided PPO at the endpoint. These runs support transferring prior knowledge. They do not establish better reward-only learning or a reason to replace the shipped weights.

The [raw measurements](signal-results.json) include per-mode results, histories, configurations and local checkpoint hashes. The saved candidates are under `runs/{guided,wideguide,imitate}/final.pt` in the working copy. These files are ignored by Git.

## Reproduction

Use a clean copy with the changes on a GPU runtime. The two Node commands run the browser benchmarks on the runtime CPU.

```sh
python -m scripts.signal_study
node scripts/endings.mjs 150 42
node scripts/endings.mjs 300 392 4
python -m pytest -q
node --test web/tests/*.test.js
```

Use `--teacher_coef 0.35` with `python -m domino.train` to enable guidance and keep `web/model` as the teacher. Each training option defaults to the original PPO behavior. The short-run schedule has not been validated for a long training run.
