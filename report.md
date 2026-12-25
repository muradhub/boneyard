# Agent report

What each coding agent proposed, why, what the evidence said, and what was decided.

Every agent worked in its own clone, had to back each idea with a test or a short experiment, and was told to report
failed ideas too. The lead (Claude Opus 5.6) read every diff, re-ran the tests and made the accept/reject calls.

**Rule for everyone, human request:** strict POMDP. No player, critic, training target or search may use opponents'
hands or the boneyard order. `tests/test_no_leak.py` and `web/tests/no_leak.test.js` reshuffle all hidden tiles and
require bit-identical inputs and moves; agents were not allowed to edit them and their hashes were checked after every run.

## Wave 1: bugs and first UX pass

### sol-a (GPT-6.2 Sol, medium): Python engine, PPO, evaluation, search

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Imagined deals must always respect known voids | Greedy dealing could paint itself into a corner; 7 to 11 broken deals in 7,680. Reserving room for constrained tiles (Hall's condition) gives 0 | Accept | Search should never imagine a deal that public information rules out |
| 2 | Same imagined boneyard order for every candidate move | Moves were compared under different draw luck | Accept | Proper paired comparison, less noise for free |
| 3 | Give each bot only the views of its own turns | The evaluator ran both bots on all tables and discarded half, so a bot was briefly handed the rival's hand | Accept | Moves were unaffected, but this is exactly what the POMDP rule forbids |
| 4 | Separate random streams for deals and bots | An unused random draw in a bot changed later deals (10/24 vs 12/24 wins) | Accept | Evaluations are now reproducible and comparable |
| 5 | No NaN when a window has no labels or decisions | Two failing tests on tiny windows | Accept | Real edge case |
| 6 | Check KL before the step, not after the epoch | A batch far past the limit still applied four Adam steps | Accept | Safer. No measurable change in normal runs, as the agent said |
| 7 | Count collection time in the time-based schedule | First update of a one-minute run used almost the full initial learning rate | Accept | Correct |
| 8 | Hard error when `--resume` finds no checkpoint | A mistyped path silently started over | Changed | An error would break "reconnect and continue" on Colab. It now prints that it starts from scratch |
| 9 | Keep the opening seat valid when a table shrinks | Seat 3 could be asked to lead a duel | Accept | Only reachable with mixed modes and `winner_leads`, cheap to fix |

### haiku-a (Claude Haiku 5.5): browser game logic

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Do not mark a seat void after it draws a tile that fits | 6,377 "false voids" in 54,430 decisions, all about the player's own hand | **Reject** | The drawn tile must be played at once, so the flag is true for everyone else who sees it (0 false in 53,272 decisions). The change would cut the voids known about rivals from 1.26 to 0.19 per decision, the most useful clue in Draw |
| 2 | Survive an AI worker that fails to load | Game froze for good at "Vera leads." | Accept | Real bug; opponents now fall back to the rule-based player |
| 3 | Remove a dead condition in the "agreed with the AI" count | Always false | Accept | Cleanup |
| 4 | Retry imagined deals that break a void (browser) | 42 broken in 8,040 adversarial deals, 0 after | Accept | Browser counterpart of sol-a's fix |

### sonnet-a (Claude Sonnet 5.6): UX and visuals

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Yellow tab above every playable tile | The slight lift alone was easy to miss | Accept | Clearest single improvement; keeps yellow meaning "you can play here" |
| 2 | Move phone controls up when the hand has two rows | Buttons covered the upper row of a 16-tile hand | Accept | Real bug in long Draw rounds |
| 3 | Solid menu panel in the evening theme | Small text was unreadable on the lantern light | Accept | Also looks better |
| 4 | Spoken move log for screen readers | Opponents' moves were not announced; draws are read as counts only | Accept | Leaks nothing. Not tried with a real screen reader |
| 5 | Focus returns to your moves, Escape clears a picked tile | Keyboard players had to tab back every turn | Accept | |
| 6 | "Which end? Pick a yellow space", and the open total in Fives | Two-ended choices were unclear | Accept | |
| 7 | Layout fixes for phones held sideways | Top of the menu was unreachable | Accept | |

## Wave 2: speed

### sol-b (GPT-6.2 Sol, medium): training throughput on the Colab T4

Profile of one iteration first: PPO update 70.6%, engine 15.9%, views and encoding 4.3%, policy 4.0%, value 3.4%, advantages 1.1%.

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Half precision (fp16) in the update | 90k to 128k decisions/s (+39 to 42%). At equal steps, two seeds: +0.004 and -0.009 against full precision. The agent asked for a longer run because of the second seed | Accept | The two seeds disagree in sign and average -0.003, while 40% more decisions in the same time is worth about +0.01 on the baseline curve. Later runs all use it |
| 2 | Fused Adam | -0.2 to +2.5% speed | Reject | Within run-to-run variation, as the agent concluded |
| 3 | Grouped weight averaging | -1.4 to +1.2% speed, identical results | Reject | Same |

### haiku-b (Claude Haiku 5.5): speed of the AI in the browser

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Run the dense layers in a small WebAssembly SIMD kernel, written as bytes so no build step is needed | Dense layers were about 80% of a forward pass. 723 to 106 microseconds; same move in 336 of 336 positions | Accept | Re-measured here: 678 to 94 microseconds, 212 to 1,529 imagined deals in 1.2 s, 120 of 120 moves identical. The old JavaScript loop stays as a fallback, and I added a test that both agree |
| 2 | Send the input layer through the same kernel | The sparse loop took 62 of 176 microseconds | Accept | One code path instead of two |
| 3 | Blocked JavaScript loop, 64-bit weights, skipping zeros, legal logits only, fewer allocations | Each measured or estimated at 0 to 4% | Reject | Agree with the agent |
| 4 | More imagined deals make Master stronger | 232 deals: +3.94 points per deal against the plain network, 1,568 deals: +5.61. The gap is about one standard error | Not confirmed | The game itself stopped at 48 imagined deals, so I tested 600 against 48 directly on 300 duplicate deals: +0.4 ± 0.7 points per deal, 84 won and 71 lost. More deals alone buy nothing measurable. The speed is still useful: easy moves are quick and phones do less work |

### sol-d (GPT-6.2 Sol, medium): Master's search

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Draw imagined deals from the exact distribution that fits every known void | The old dealer could still break a void and skewed the odds: in a small case it put a tile with one seat 29% of the time instead of 11%, and 10% of its deals were impossible. The new one matches enumeration | Accept | A correctness fix. The true deal always fits the voids, so the exact dealer can never run dry |
| 2 | Same imagined draw order for every candidate move | Moves were compared under different draw luck | Accept | The browser counterpart of sol-a's fix in Python, which I had missed |
| 3 | Drop moves that are clearly behind and spend the time on close ones | With a small budget (160 network calls a turn): four players +17.9 ± 6.0 points per deal over 18 deals, duel +4.9 ± 2.8, teams level | Accept, without the strength claim | I replayed new against old Master as the game runs it, up to 1.2 s a move, 280 new duplicate deals: 1v1 -0.7 ± 1.4, four players +1.6 ± 2.3, teams -0.8 ± 2.0. No measurable difference. Kept for points 1 and 2 and because clear moves now end early |
| 4 | Stop after one deal when everything left is forced | 48 imagined deals became 1 with the same move | Accept | |
| 5 | Same random numbers for all playouts | Variance ratio 0.997 ± 0.045 | Reject | No effect, removed by the agent |
| 6 | Drop the pull towards the network's own choice | +0.9 ± 3.0 points per deal | Reject | Within noise, as the agent said |

## Wave 3: learning faster

### astra (GPT-6.3 Astra, medium): the learning signal

Scores are average utility per round over all 12 modes against the rule-based club player, 2,048 duplicate deals per mode.

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Leave forced moves out of the policy update | 41% of decisions have a single legal move. They teach the policy nothing, but their results shifted and scaled the signal of every real choice. At 6M decisions +0.005 and +0.009 (two seeds); at 20M, a fresh seed, 0.042 to 0.058 (+0.016) and +0.012 head to head, ahead in 11 of 12 modes | Accept | Same sign on all three seeds, and larger in the longer run. The tile-reading loss got slightly worse (0.993 to 1.009), which the agent reported itself. Only one seed at 20M, so the size of the gain is uncertain |
| 2 | Early bonus for moves that score, shed pips and keep suits | +0.002 and +0.005 at 6M, faster loss of exploration | Reject | Within noise, and it teaches human rules of thumb the AI should find or beat by itself |

### sonnet-b (Claude Sonnet 5.6): PPO settings

23 variants in three sweeps of 6M decisions with two seeds each, then a confirmation at 20M decisions with an unused seed on top of astra's change. Head-to-head numbers are against each sweep's own reference.

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Shorter credit assignment, λ 0.95 to 0.7 | The value network explains only about 0.3 of the results, the rest is luck of the deal, so long traces are mostly noise. 0.85 beat 0.95 by +0.014, 0.7 beat 0.85 by +0.024, on both seeds each time | Accept | The largest single gain from settings |
| 2 | Minibatch 16,384 to 4,096 | Updates used a tenth of the allowed policy change. +0.027, both seeds. 2,048 added nothing | Accept | |
| 3 | Learning rate 5e-4 to 2e-3 | +0.014 over 1e-3 at 6M, level with it at 20M, better tile reading (0.993 against 1.003) | Accept | |
| | *All three together at 20M* | *0.051 to 0.086 against club, +0.035 head to head* | | *About 7M decisions now reach what took 20M* |
| 4 | Six epochs instead of three | +0.011 with the old settings, -0.019 with the new ones, and nearly twice the cost | Reject | A good example of why combinations need testing |
| 5 | Horizon 16 or 128, entropy 0.01 or 0.05, clip 0.3 | All within seed noise or worse | Reject | |
| 6 | Value loss weight 1.0 | +0.004 to +0.006 | Reject | Too small to separate from noise |

The agent's long sleeps inside the shared Colab kernel blocked the others for a while. It said so in its report and stopped when told.

### sol-c (GPT-6.2 Sol, medium): inputs and network shape

Two seeds at 6M decisions, then a fresh seed at 20M. Every arm used sonnet-b's better settings (with λ 0.85). Scores against the club player.

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Order the two open ends, so a board and its mirror image are the same position | 85% of positions got a different answer when mirrored. 6M: +0.021 and +0.018, head to head +0.020 and +0.026 | Accept | A symmetry the network no longer has to learn. I added a test for it |
| 2 | Judge each move by the board it leaves behind: new ends, own tiles that still fit, Fives points, known voids of the next two seats | The flat output had to learn this separately for each of 56 moves. 6M: +0.035 and +0.032 | Accept | The best single idea of the project. All eight features come from the player's own view |
| | *Both together* | *6M: +0.043 and +0.039. 20M: 0.081 to 0.098, +0.017 head to head, tile reading 1.001 to 0.993* | Accept | *Policy file 0.5% larger, no measurable cost per move in the browser* |
| 3 | Wider and shallower, 448 x 2 | Same speed in the browser | Not tested | The agent ran out of GPU time, so there is no strength number |
| 4 | Narrower and deeper, 320 x 5 | 29 to 43% slower per move | Reject | Master's search would pay for it on every playout |

### Last screen, everything merged

Run by the lead: 6M decisions, two seeds. Current setup: +0.073 and +0.072 against the club player. The setup before any agent worked on it needed 52M decisions for +0.070.

| Variant | Against club | Head to head | Decision |
|---|---|---|---|
| λ 0.5 instead of 0.7 | +0.079, +0.084 | +0.003, +0.005 | Keep 0.7: under the 0.01 noise limit, and 0.7 was confirmed at 20M |
| Learning rate 1e-3 instead of 2e-3 | +0.078, +0.074 | -0.002, -0.003 | Keep 2e-3 |
| Network 512 wide instead of 384 | +0.080, +0.072 | -0.001, -0.003 | Keep 384: no gain at this length, and slower in the browser |

## Wave 4: finish

### sonnet-c (Claude Sonnet 5.6): second visual and phone pass

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Lighter rims, and a designed back for every tile | Dark tiles read as flat black shapes and face-down tiles were blank blocks. All 28 backs share one texture, so they reveal nothing | Accept | The biggest visual gain of the project |
| 2 | Shadows sat too far from standing tiles | The shadow camera's default depth range turned a small bias into about 0.4 units, a whole tile's thickness | Accept | Real bug of mine |
| 3 | One soft contact shade under all tiles | Tiles held in the hand cast a blocky grey band | Changed | Same look, but the agent drew it with a canvas blur that Safari lacks. I compute it instead, and fixed my own leaf shade, which had the same problem |
| 4 | Result card beside the table, a bottom sheet on phones | It covered the finished chain just when you want to study it | Accept | |
| 5 | Up to 8 larger tiles per row on phones | 46 to 52 px wide instead of about 43 | Accept | Calculated from the layout; not tried on a physical phone |
| 6 | One row for long hands on desktops | The second row hid half of the first | Accept | Real bug |
| 7 | Boneyard clear of buttons and screen edges on phones and tablets | Seen in five layouts | Accept | |
| 8 | Whose turn it is: the name plate fills with the player's colour | Yellow should only mean "you can play here" | Accept | |
| 9 | Match win: highlighted winner, match record, a ripple along the chain | The match ended like any other round | Accept | Off when the system asks for reduced motion |

Cost: 85 draw calls before and after on desktop, 87 on a phone-sized window; frame time within run-to-run noise.

### haiku-c (Claude Haiku 5.5): cheating and integration audit

Result: no hidden information reaches a decision, a network input, a search or a training signal, in Python or in the browser. New tests cover all 12 modes one by one and the timing of the training labels; each was shown to fail when the rule is broken on purpose. 1,800 random rounds (33,021 decisions) matched exactly between the browser engine, the Python engine and the independent rules.

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Turn the hand in the menu's demo game face down | The screenshot shows six open tiles | Reject | It is a show game between AIs. The person watching has no seat in it, and the open hand makes the menu |
| 2 | Hide Master's thinking time, always 1.3 s | Forced moves came back in 0 ms, others in 300 to 1,264 ms, so the pause told how many moves it had | Changed | Real tell, but a fixed 1.3 s makes the game drag. The shortest pause now varies between 0.6 and 1.3 s |
| 3 | Remove the test hook `window.boneyard` | Anyone adding `?test` to the address could read every hand | Changed | It now exists only on localhost, where the screenshot and timing scripts need it |
| 4 | Say so when a hint is not available | The button did nothing without the network | Accept | |
| 5 | Ties at the end of a match go to the human | Both sides on exactly 100 read "You win the match" | Accept | Level at the top now means another round |
| 6 | A player's own void flag after a forced draw | Its own hand holds the tile | Reject | Same point as haiku-a's: the flag is public and true for everyone who sees it |
| 7 | Side tiles on phones may show a sliver of their face | Geometry only | Checked | Not on phones. Following it up, I found three real ways to peek, below |

Found by the lead while checking point 7, all on the screen rather than in the AI, all fixed:

- Each face-down boneyard tile was tilted by an angle computed from the tile itself, so a patient player could have learned to read it. The tilt now belongs to the place.
- After a round the open tiles slid into the shuffle and on to their new owners, so a known tile could be followed into a new hand. They are now swapped unseen while face down.
- One in 28 tiles dealt to a side seat turned its face towards the camera for a moment. Faces a player may not see are no longer drawn at all, which also saves about 20 draw calls.

## Wave 5: smooth on a weak laptop

A player found the animations laggy on this machine: a 15 W laptop, Intel Iris Plus graphics, a 1920x1080 window. Four Claude Sonnet 5.6 agents looked at one side each while the lead worked on the drawing loop. Times are per frame at that size. 60 frames a second leave 16.7 ms for everything.

Before and after, measured in turns, two runs each, same machine and window:

| | Before | After |
|---|---|---|
| Late frames while tiles are played | 5%, 3% | 0%, 0% |
| Late frames while the player thinks | 22%, 20% | 0%, 0% |
| Longest frame while tiles are played | 36, 50 ms | 17, 17 ms |
| Longest frame of the deal | 50, 50 ms | 34, 34 ms |
| Drawing one frame with a tile moving | 10.1, 10.6 ms | 6.6, 7.4 ms |
| Page script per frame, thinking | 3.2, 3.1 ms | 0.2, 0.2 ms |
| Frames drawn per second, thinking | 60 | 12 |
| Triangles | 48,770 | 15,732 |

The picture is the same to the eye at noon and in the evening. What is left is one missed frame at the start of a deal. Not measured: a real phone. A phone-sized window on this laptop holds 60 as well.

### Lead: draw only what changed

| # | Change | Reasoning | Result |
|---|---|---|---|
| 1 | Draw a frame only when something on it changed | The full table was drawn 60 times a second even while the player was thinking | With nothing moving, only the swaying leaves ask for a new frame, 12 times a second |
| 2 | Redraw the shadows only when a tile that casts one has moved | The shadow pass cost about 3 ms of every frame | Free while the table is still |
| 3 | Do not draw faces nobody may see | Found in the audit above | About 20 fewer draw calls |
| 4 | Tiles that fly start gently | perf-4 measured that they began at three times their average speed, up to 250 px from one frame to the next, and left the choice open | Same duration, easier to follow by eye |

### perf-1 (Claude Sonnet 5.6): what each pixel and triangle costs

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Shadow map of 1024 instead of 2048, half the blur radius | The soft edge keeps its width on the table. Saves 2.0 ms, at most 0.044% of pixels visibly differ | Accept | perf-3 proposed the same on its own |
| 2 | Light the table as a matt surface | It fills the screen and has no visible shine. Saves about 1 ms; one run said 3.4 and the agent did not trust it | Accept | It changes a shader inside three.js by name, so it has to be checked when that library is updated |
| 3 | Draw the table after the tiles | Pixels under tiles were lit twice. Identical picture | Accept | Free |
| 4 | Two rounding steps on tile edges instead of four | A third of the triangles, 0.1 to 0.5 ms | Accept | Only the edges differ, and I cannot see it |
| 5 | Turn off edge smoothing | The only way it found to 5 ms a frame, but tile edges turn into stairs | Reject | The frame rate holds without it |
| 6 | Simpler tile materials, no surroundings map, no clearcoat | Small or no savings; the stone look goes or the picture darkens | Reject | The agent advised against them too |

### perf-2 (Claude Sonnet 5.6): long frames

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Put the leaf shade together on the graphics card | Sending the drawn leaves over cost 6 to 7 ms, 20 times a second. Now 0.2 to 0.4 ms, and at most 3 of 255 brightness steps differ | Accept | The main cause of the lag, and my own design. It needs three more parts of three.js; I rebuilt that file from source and got the agent's file byte for byte |
| 2 | Prepare every shader before the game starts, and do not ask for shader logs | Chrome stood still for 90 to 133 ms the first time a yellow tab or a drop target appeared | Accept | Hovering: worst frame 133 to 19 ms. I also send all textures over in advance |
| 3 | Do not paint the tile set twice at start-up | 57 pictures were drawn twice | Accept | |
| 4 | Restore the leaves if the browser takes the graphics card away | They exist only there | Accept | The agent noted that the surroundings map has the same weakness, so I restore that too |
| 5 | Wait two frames between the menu and the first deal | The browser draws the buttons in the middle of the deal. The agent only mentioned it | Accept | Together with 2: longest frame of the deal from 67 to 33 ms in single runs |
| 6 | Memory clean-up, picking under the pointer, page layout, the AI's thread | Measured, and none of them causes a long frame | No change | Useful to know |

### perf-3 (Claude Sonnet 5.6): fitting the machine

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | Half-size leaf picture without mipmaps | 5.5 to 7.2 ms down to about 2.2 | Replaced | perf-2's version costs a tenth of that |
| 2 | Leaves hold still while tiles move | Nobody watches both | Replaced | Not needed at 0.3 ms |
| 3 | Resolution that follows the machine | Judges real frame gaps, changes only between moves, needs two bad moves in a row, and takes a step back if it did not help. Five tests | Accept | Never needed on this laptop now. Tested with a simulated load, not on a slow phone |
| 4 | At most 1.75 pixels per point instead of 2 | A phone-sized window costs 6.0 instead of 7.9 ms and is hard to tell apart | Accept | |
| 5 | A graphics setting: Auto, High, Light | Auto cannot feel heat or an emptying battery | Accept | The agent only sketched it; I built it |
| 6 | Sharp at rest, softer while moving | Every switch costs 8 to 14 ms and the picture snaps | Reject | The agent advised against it too |

### perf-4 (Claude Sonnet 5.6): how it feels

None of these saves time. They make the same frames feel better.

| # | Suggestion | Agent's reasoning and evidence | Decision | Conclusion |
|---|---|---|---|---|
| 1 | A dragged tile follows the pointer by time | It moved once per mouse event, so after a quick flick it stopped 198 px behind. Now 0 | Accept | Real bug of mine |
| 2 | Keep a raised tile raised at its lower edge | Lifting took it from under the pointer, so it dropped and rose again: 35 to 39 times in 40 small moves. Now 0 | Accept | Real bug of mine |
| 3 | Click when the tile lands | The sound waited for the whole chain and came 80 to 150 ms late. Now 1 to 2 ms | Accept | |
| 4 | A busy page must not swallow the start of a move | After a 200 ms pause the first step was 89 px instead of 33 | Accept | |
| 5 | Do not restart a move that is already heading to the same place | It changed speed in mid-air, and the next step began too early | Accept | |
| 6 | Deal fewer tiles at once | Every frame draws all tiles anyway | Reject | The agent advised against it too |

## Wave 6: a second core, and music

Asked for by the player: "a lot better now", but moving tiles still stuttered now and then, so use one more core for them. Done by the lead alone.

The earlier measurements had missed the cause twice over: they ran without a visible window, and with the sound off. This time Chrome's own record of the frames that reached the screen was read, in a real window with sound on, counting only the time in which tiles move.

| | Before | After |
|---|---|---|
| Frames lost while tiles are played | 3 of 213, 3 of 213 | 1 of 353, 0 of 354 |
| Frames lost during a deal | 17, 15 | 6, 6, nearly all before the first tile moves |
| Longest freeze during a deal | 249, 183 ms | 117, 117 ms, while the menu closes |
| Graphics process, ms of tile drawing per frame of a deal | 7.9, 8.4 | 1.6, 1.5 |
| Drawing orders per frame | 65 | 7 |

| # | Change | Reasoning |
|---|---|---|
| 1 | The table is drawn on a thread of its own | Plates, sounds and settings can no longer hold up a moving tile. If a browser cannot do it, or the thread fails to load, the same code runs in the page. Both ways were played with a real mouse |
| 2 | Open the audio device while the page loads | The first sound of a game froze the page for 100 to 170 ms, in the middle of the deal. The worst stutter of all |
| 3 | Draw all tiles together | Bodies are copies of one shape and faces are one sheet, instead of about 60 separate orders |
| 4 | Name plates on small layers of their own, fading by opacity only | Whenever a tile landed, repainting the plates cost 13 to 19 ms, one lost frame each time. A second core does not help here: Chrome paints the page and the tiles in one shared process |
| 5 | Paint the game's buttons before the deal starts | 160 ms that nobody notices, instead of a freeze among flying tiles |

**Music.** Slow seventh chords on a soft electric piano over a pad, sometimes a few notes of a tune, no beat. It is composed as it plays, half a minute at a time, so it never loops and needs no audio files. It stays in C major, the key of the game's chimes. As played it sits about 30 dB below full scale and varies by about 1 dB, with no clicks. Composing half a minute takes about a second on a background thread. On, Quiet and Off are in the settings, M switches it, and it pauses in a hidden tab. Whether it is pleasant was judged from measurements only; nobody has reviewed it by ear yet.

## The final run

One run with every accepted change: 400 million decisions, 88 minutes of training on a free Colab T4, in two sittings.
Scores are average utility per round over all 12 modes, as in wave 3.

**Was the long run worth it?** The score against the club player looked flat for most of it, so stopping early was
considered. Direct matches between checkpoints, 4,096 duplicate deals per mode, are more sensitive:

| Match | Result | Reading |
|---|---|---|
| 115M against the earlier 20M network | +0.024 ± 0.003 (1,024 deals) | Clear gain |
| 189M against 115M | +0.007 ± 0.0016 | Small but real gain |
| 273M against 189M | +0.0005 ± 0.0015 | Nothing measurable |
| 400M against 115M | +0.015 ± 0.0015, ahead in all 12 modes | About half the total gain came late, as the learning rate fell |

**How strong is it?** The same network with and without looking ahead 32 imagined deals per move:

| Opponent | Network alone | With lookahead |
|---|---|---|
| Club player | +0.126 ± 0.002, ahead in 12 of 12 modes | +0.147 ± 0.003, ahead in 12 of 12 |
| Expert: rules, memory and 32 imagined deals per move | +0.038 ± 0.003, clearly ahead in 11 of 12, level in 4-player Block | +0.065 ± 0.003, clearly ahead in 12 of 12 |
| The network alone | | +0.032 ± 0.002, clearly ahead in 11 of 12, level in 1v1 Block |

**Master in the browser** against the plain network, with its real limit of 1.2 seconds a move, duplicate deals:

| Table | Deals | Points per deal | Won / lost |
|---|---|---|---|
| 1v1 | 240 | +2.3 ± 0.6 | 59 / 26 |
| 4 players | 120 | +1.4 ± 0.9 | 16 / 8 |
| 2v2 | 120 | +1.4 ± 0.9 | 19 / 14 |

So Master is a real step up in 1v1. At the other two tables it is ahead, but not by enough to be sure from this sample.
Wave 2 found that 600 imagined deals were no better than 48. That was with an earlier network and was not tested again.

**Checks on the shipped file:** the browser and Python picked the same move in 376 of 376 recorded positions with a
choice, all 45 tests pass, and the hashes of the two guard tests are unchanged.

**Not measured:** play against people.
