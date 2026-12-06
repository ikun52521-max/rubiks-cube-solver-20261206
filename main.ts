// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
// A two-phase solver written from scratch: phase 1 reaches the subgroup G1
// (all pieces oriented, E-slice edges in the E slice) with IDA* over
// (corner twist, edge flip, E-slice) coordinates; phase 2 solves inside G1
// with IDA* over (corner permutation, UD-edge permutation, E-edge permutation).
// Deterministic: the search is cut off by a fixed node budget, never by the
// clock, so two runs write the same bytes. No network, no environment reads.
//
// Input: /input/<id>/cube.txt, a 54-letter Kociemba facelet string.
// Output: /output/<id>/solution.txt, moves separated by spaces (HTM).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube ---
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF
// DL DB FR FL BL BR (0..11). The six clockwise face turns, as cubie
// permutations + orientation deltas (the kit's cube spec, U R F D L B).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B
// Move number = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

// A cubie cube: cp/co (8 corners), ep/eo (12 edges). Arrays are plain JS
// arrays of small ints; applyMove mutates in place.
function newCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function applyBasic(c, b) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = c.cp[f]; co[i] = (c.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = c.ep[f]; eo[i] = (c.eo[f] + b.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}
function applyMove(c, m) {
  const b = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyBasic(c, b);
}
function applyMoves(c, moves) { for (const m of moves) applyMove(c, m); }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet tables for parsing cube.txt (Kociemba order, faces U R F D L B).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = newCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------- coordinates ---
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Binomial coefficients C[n][k] for n <= 12.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const cnk = (n, k) => (k < 0 || k > n || n < 0 ? 0 : CNK[n][k]);

function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function coFromTwist(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function eoFromFlip(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f % 2; sum += eo[i]; f = (f / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}
// Slice: positions of the 4 E-slice edges (8..11) among the 12 edge slots,
// ranked as sum_k C(pos[k], k+1) over the sorted positions. Solved = 494.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let idx = 0;
  for (let k = 0; k < 4; k++) idx += cnk(pos[k], k + 1);
  return idx;
}
function epFromSlice(s) {
  const pos = new Array(4);
  let rest = s;
  for (let k = 3; k >= 0; k--) {
    let p = 11;
    while (cnk(p, k + 1) > rest) p--;
    pos[k] = p;
    rest -= cnk(p, k + 1);
  }
  const ep = new Array(12);
  let u = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = 8 + pos.indexOf(i);
    else ep[i] = u++;
  }
  return ep;
}
// Lehmer-code permutation index (0..n!-1) and its inverse.
function permIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIndex(idx, n) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    p[i] = pool.splice(q, 1)[0];
  }
  return p;
}
const cpOf = (cp) => permIndex(cp);
function epUDOf(ep) { return permIndex(ep.slice(0, 8)); }
function epEOf(ep) { return permIndex(ep.slice(8, 12).map((v) => v - 8)); }
const SOLVED_SLICE = 494;

// --------------------------------------------------------- move tables ---
// moveTable[nCoords][nMoves]: coordinate after applying move m.
function buildCoordMove(n, decode, encode, moves) {
  const tab = new Int32Array(n * moves.length);
  for (let c = 0; c < n; c++) {
    const cube = decode(c);
    for (let mi = 0; mi < moves.length; mi++) {
      const cc = cloneCube(cube);
      applyMove(cc, moves[mi]);
      tab[c * moves.length + mi] = encode(cc);
    }
  }
  return tab;
}
const MOVES18 = [];
for (let m = 0; m < 18; m++) MOVES18.push(m);

let twistMove, flipMove, sliceMove, cpMove, epUDMove, epEMove;
function buildMoveTables() {
  twistMove = buildCoordMove(2187,
    (t) => { const c = newCube(); c.co = coFromTwist(t); return c; },
    (c) => twistOf(c.co), MOVES18);
  flipMove = buildCoordMove(2048,
    (f) => { const c = newCube(); c.eo = eoFromFlip(f); return c; },
    (c) => flipOf(c.eo), MOVES18);
  sliceMove = buildCoordMove(495,
    (s) => { const c = newCube(); c.ep = epFromSlice(s); return c; },
    (c) => sliceOf(c.ep), MOVES18);
  cpMove = buildCoordMove(40320,
    (i) => { const c = newCube(); c.cp = permFromIndex(i, 8); return c; },
    (c) => cpOf(c.cp), P2MOVES);
  epUDMove = buildCoordMove(40320,
    (i) => { const c = newCube(); c.ep = permFromIndex(i, 8).concat([8, 9, 10, 11]); return c; },
    (c) => epUDOf(c.ep), P2MOVES);
  epEMove = buildCoordMove(24,
    (i) => { const c = newCube(); c.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromIndex(i, 4).map((v) => v + 8)); return c; },
    (c) => epEOf(c.ep), P2MOVES);
}

// ------------------------------------------------------- pruning tables ---
// Exact BFS distances over a pair of coordinates. Start state is the solved
// pair; distances fit in an int8 (max depth well under 20).
function buildPrune(nA, nB, moveA, moveB, moves, startA, startB) {
  const N = nA * nB;
  const prun = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let qh = 0; let qt = 0;
  const start = startA * nB + startB;
  prun[start] = 0;
  q[qt++] = start;
  const nm = moves.length;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s];
    const a = (s / nB) | 0;
    const b = s - a * nB;
    const baseA = a * nm;
    const baseB = b * nm;
    for (let mi = 0; mi < nm; mi++) {
      const ns = moveA[baseA + mi] * nB + moveB[baseB + mi];
      if (prun[ns] < 0) { prun[ns] = d + 1; q[qt++] = ns; }
    }
  }
  return prun;
}
let flipSlicePrun, twistSlicePrun, cpEPrun, epUDEPrun;
function buildPruneTables() {
  flipSlicePrun = buildPrune(2048, 495, flipMove, sliceMove, MOVES18, 0, SOLVED_SLICE);
  twistSlicePrun = buildPrune(2187, 495, twistMove, sliceMove, MOVES18, 0, SOLVED_SLICE);
  cpEPrun = buildPrune(40320, 24, cpMove, epEMove, P2MOVES, 0, 0);
  epUDEPrun = buildPrune(40320, 24, epUDMove, epEMove, P2MOVES, 0, 0);
}

// --------------------------------------------------------------- search ---
// Node budget shared across the whole run; per cube it is the remaining
// pool divided by the cubes left, so easy cubes leave budget for hard ones.
let pool = 200000000;
let nodes = 0;
let cubeLimit = 0;
let aborted = false;

const path1 = new Int8Array(26); // current phase-1 path (move numbers)
const path2 = new Int8Array(26); // current phase-2 path (P2 move indexes)

function h1(tw, fl, sl) {
  const a = flipSlicePrun[fl * 495 + sl];
  const b = twistSlicePrun[tw * 495 + sl];
  return a > b ? a : b;
}
function h2(cp, eu, ee) {
  const a = cpEPrun[cp * 24 + ee];
  const b = epUDEPrun[eu * 24 + ee];
  return a > b ? a : b;
}

// Phase-1 IDA* DFS. Records up to `limit` solutions of length <= maxDepth
// into out (each a move-number array). With exactDepth >= 0, only solutions
// of exactly that length are recorded. Returns true if aborted by budget.
function dfs1(tw, fl, sl, depth, maxDepth, lastFace, out, limit, exactDepth) {
  if (aborted) return;
  const h = h1(tw, fl, sl);
  if (h === 0) {
    if ((exactDepth < 0 || depth === exactDepth) && out.length < limit) {
      out.push(Array.from(path1.subarray(0, depth)));
    }
    return;
  }
  if (depth + h > maxDepth) return;
  for (let f = 0; f < 6; f++) {
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    const base = f * 3;
    for (let p = 0; p < 3; p++) {
      const m = base + p;
      nodes++;
      if (nodes > cubeLimit) { aborted = true; return; }
      path1[depth] = m;
      dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m],
        depth + 1, maxDepth, f, out, limit, exactDepth);
      if (aborted || out.length >= limit) return;
    }
  }
}

// Phase-2 IDA* DFS for one G1 state. Returns the move-number array of the
// shortest solution of length <= maxDepth, or null.
function dfs2(cp, eu, ee, depth, maxDepth, lastFace) {
  if (aborted) return null;
  const h = h2(cp, eu, ee);
  if (h === 0) return [];
  if (depth + h > maxDepth) return null;
  for (let mi = 0; mi < 10; mi++) {
    const f = P2FACE[mi];
    if (f === lastFace) continue;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
    const m = P2MOVES[mi];
    nodes++;
    if (nodes > cubeLimit) { aborted = true; return null; }
    path2[depth] = m;
    const r = dfs2(cpMove[cp * 10 + mi], epUDMove[eu * 10 + mi], epEMove[ee * 10 + mi],
      depth + 1, maxDepth, f);
    if (r !== null) return [m].concat(r);
    if (aborted) return null;
  }
  return null;
}
function solvePhase2(cp, eu, ee, maxDepth) {
  const lb = h2(cp, eu, ee);
  for (let d = lb; d <= maxDepth; d++) {
    const r = dfs2(cp, eu, ee, 0, d, -1);
    if (r !== null) return r;
    if (aborted) return null;
  }
  return null;
}

function solveCube(cube) {
  const tw0 = twistOf(cube.co);
  const fl0 = flipOf(cube.eo);
  const sl0 = sliceOf(cube.ep);
  let best = null;
  let bestLen = 99;
  aborted = false;
  nodes = 0;
  const h0 = h1(tw0, fl0, sl0);
  // Pass 1: minimal phase-1 depth; up to 12 solutions there.
  let d1min = -1;
  let solsMin = [];
  for (let d = h0; d <= 12 && !aborted; d++) {
    const sols = [];
    dfs1(tw0, fl0, sl0, 0, d, -1, sols, 2000, -1);
    if (sols.length > 0) { d1min = d; solsMin = sols; break; }
  }
  if (d1min < 0) return best; // no phase-1 solution within budget
  // Try phase 2 for the minimal-depth phase-1 solutions first. While no
  // solution exists yet, allow the full phase-2 depth (18); once one is
  // found, only search for strictly shorter totals.
  const tryPhase1 = (sols) => {
    for (const s1 of sols) {
      if (aborted) break;
      if (best !== null && s1.length >= bestLen) continue;
      const c = cloneCube(cube);
      applyMoves(c, s1);
      const maxD2 = best === null ? 18 : Math.min(18, bestLen - 1 - s1.length);
      if (maxD2 < h2(cpOf(c.cp), epUDOf(c.ep), epEOf(c.ep))) continue;
      const s2 = solvePhase2(cpOf(c.cp), epUDOf(c.ep), epEOf(c.ep), maxD2);
      if (s2 !== null && s1.length + s2.length < bestLen) {
        best = s1.concat(s2);
        bestLen = best.length;
      }
    }
  };
  tryPhase1(solsMin);
  // Pass 2/3: deeper phase-1 states can give shorter totals; only chase
  // them while the budget lasts and the best is still improvable.
  for (let extra = 1; extra <= 5 && !aborted && bestLen > 18; extra++) {
    const sols = [];
    dfs1(tw0, fl0, sl0, 0, d1min + extra, -1, sols, 2000, d1min + extra);
    tryPhase1(sols);
  }
  return best;
}

// ------------------------------------------------------------------ main ---
buildMoveTables();
buildPruneTables();

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const remaining = { n: ids.length };
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = cubeFromFacelets(text);
  let moves = null;
  if (cube !== null) {
    cubeLimit = Math.floor(pool / remaining.n);
    nodes = 0;
    moves = solveCube(cube);
    pool -= nodes;
    if (moves !== null) {
      const check = cloneCube(cube);
      applyMoves(check, moves);
      if (!isSolved(check)) moves = null; // never emit a wrong answer
    }
  }
  remaining.n--;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves === null ? '\n' : moves.map(moveName).join(' ') + '\n');
}
