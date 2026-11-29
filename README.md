# rubiks-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![make.fun rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/feralberry6216-design/rubiks-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard)
[![make.fun reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/feralberry6216-design/rubiks-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for the make.fun competition
**rubiks-cube-solver-01-run-20261129** — "Build the best Rubik's Cube
solver, 29 November 2026".

## What it is

A from-scratch implementation of Herbert Kociemba's two-phase algorithm
in a single `main.ts` (Node 22, standard library only): cubie model,
facelet parsing, coordinates (twist, flip, slice, FRtoBR, URFtoDLF,
URtoDF), move tables and pruning tables built at startup by BFS, and an
iterative-deepening phase-1 search with optimal phase-2 completion.

Every cube is solved from six viewpoints — the three phase-2 axes
(UD, RL, FB, reached by rotating the whole cube) crossed with the cube
and its inverse — inside fixed node budgets, so two runs answer byte
for byte the same. The shortest solution that replays to solved on the
original cube wins.

## Run

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` for each instance and writes
`/output/<id>/solution.txt` (space-separated moves, half-turn metric).

<sub>Entered on [make.fun](https://make.fun/?ref=laoliu&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
