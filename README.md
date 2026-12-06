[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver

A Rubik's Cube solver built for the [make.fun](https://make.fun) bounty
"Build the best Rubik's Cube solver, 6 December 2026"
(`rubiks-cube-solver-01-run-20261206`).

`main.ts` (Node 22, no dependencies) reads `/input/<id>/cube.txt` — a
54-letter Kociemba facelet string — and writes a move sequence to
`/output/<id>/solution.txt` for each of the 10 cubes in a set.

## How it works

A two-phase solver, written from scratch:

- **Phase 1** reaches the subgroup G1 (all corners and edges oriented, the
  E-slice edges in the E slice) with IDA\* over `(corner twist, edge flip,
  E-slice)` coordinates, guided by exact BFS pruning tables.
- **Phase 2** solves inside G1 with IDA\* over `(corner permutation,
  UD-edge permutation, E-edge permutation)`, again with exact pruning
  tables.

For each cube it tries many phase-1 states (at the minimal depth and a few
deeper) and keeps the shortest total solution. The search is cut off by a
fixed node budget, never by the wall clock, so two runs write identical
bytes. On the kit's practice set it averages about 20 moves per cube.

## Local run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see `LICENSE`.
