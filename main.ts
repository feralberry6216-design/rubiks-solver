// Rubik's Cube solver — from-scratch Kociemba two-phase algorithm.
// Single file, Node 22, standard library only. No clock, no environment
// reads as a source of variation: every search is budgeted by node count,
// so two runs on the same set answer byte for byte the same.
//
// Overview: cubie model (cp/co/ep/eo) with facelet parsing in Kociemba
// order U,R,F,D,L,B; coordinates twist (2187), flip (2048), slice (495),
// FRtoBR (11880), URFtoDLF (20160), URtoDF (20160); move tables and
// pruning tables built at startup by BFS; iterative phase-1 search with
// optimal phase-2 completion. Every cube is solved from six viewpoints
// (three phase-2 axes UD/RL/FB x the cube and its inverse, whole-cube
// rotations derived from 3D sticker geometry) inside fixed node budgets,
// and the shortest verified solution wins.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// Facelet indices of each corner / edge cubie, Kociemba order.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations and orientation changes
// (the competition's own subject definition: generator/subject/cube.mjs).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose two moves: apply A, then B. (State x move: new cubie at position
// i is the old cubie at move.cp[i], orientation shifted by move.co[i].)
function composeMove(A: { cp: number[]; co: number[]; ep: number[]; eo: number[] }, B: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = A.cp[B.cp[i]]; co[i] = (A.co[B.cp[i]] + B.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = A.ep[B.ep[i]]; eo[i] = (A.eo[B.ep[i]] + B.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves: move m = face * 3 + power (0 quarter, 1 half, 2 inverse).
const MOVES: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [];
for (let f = 0; f < 6; f++) {
  let m = BASIC[f];
  MOVES.push(m);
  for (let p = 1; p < 3; p++) { m = composeMove(m, BASIC[f]); MOVES.push(m); }
}
function moveName(m: number): string {
  const f = (m / 3) | 0; const p = m % 3;
  return FACES[f] + (p === 0 ? '' : p === 1 ? '2' : "'");
}

// ---- combinatorics ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n) ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}

// Colex rank of a k-subset: sum over its elements p_i (i-th smallest,
// 1-based) of C(p_i, i). Inverse (unranking) walks from the largest
// element down, which is the greedy that works for this order.
function combUnrank(rank: number, k: number, n: number): number[] {
  const pos = new Array(k).fill(0);
  let rem = rank; let bound = n;
  for (let i = k; i >= 1; i--) {
    let j = bound - 1;
    while (j >= 0 && CNK[j][i] > rem) j--;
    pos[i - 1] = j; rem -= CNK[j][i]; bound = j;
  }
  return pos;
}
// Lehmer rank / unrank of a permutation of 0..n-1.
function permRank(p: number[]): number {
  let b = 0;
  for (let i = 0; i < p.length; i++) {
    let s = 0;
    for (let k = i + 1; k < p.length; k++) if (p[k] < p[i]) s++;
    b = b * (p.length - i) + s;
  }
  return b;
}
function permUnrank(rank: number, n: number): number[] {
  const vals: number[] = [];
  for (let i = 0; i < n; i++) vals.push(i);
  const out: number[] = [];
  let r = rank;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (r / f) | 0;
    out.push(vals.splice(idx, 1)[0]);
    r -= idx * f;
  }
  return out;
}

// ---- coordinates (each get/set pair is inverse to the other) ----
// twist: corner orientations co[0..6] as a base-3 number, co[0] most
// significant; co[7] follows from the orientation sum.
function getTwist(co: number[]): number {
  let r = 0;
  for (let i = 0; i < 7; i++) r = 3 * r + co[i];
  return r;
}
function setTwist(t: number, co: number[]): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
}
// flip: edge orientations eo[0..10] as a base-2 number, eo[0] most
// significant; eo[11] follows from the orientation sum.
function getFlip(eo: number[]): number {
  let r = 0;
  for (let i = 0; i < 11; i++) r = 2 * r + eo[i];
  return r;
}
function setFlip(f: number, eo: number[]): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; }
  eo[11] = (2 - (s % 2)) % 2;
}
// slice: colex rank of the positions of the four slice edges (8..11).
// Solved cube: positions {8,9,10,11} -> 494.
const SLICE_HOME = 494;
function getSlice(ep: number[]): number {
  let a = 0; let x = 0;
  for (let j = 0; j < 12; j++) if (ep[j] >= 8) { a += CNK[j][x + 1]; x++; }
  return a;
}
function setSlice(s: number, ep: number[]): void {
  const pos = combUnrank(s, 4, 12);
  const sliceE = [8, 9, 10, 11]; const otherE = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0; let oi = 0;
  for (let j = 0; j < 12; j++) ep[j] = (si < 4 && pos[si] === j) ? sliceE[si++] : otherE[oi++];
}
// FRtoBR: 24 * slice + Lehmer rank of the four slice edges in position
// order. In phase 2 the slice is home, so this is the slice permutation.
const FR_HOME = 24 * SLICE_HOME;
function getFRtoBR(ep: number[]): number {
  const a = getSlice(ep);
  const e4 = [0, 0, 0, 0]; let x = 0;
  for (let j = 0; j < 12; j++) if (ep[j] >= 8) e4[x++] = ep[j];
  return 24 * a + permRank(e4);
}
function setFRtoBR(v: number, ep: number[]): void {
  const a = (v / 24) | 0; const b = v % 24;
  const pos = combUnrank(a, 4, 12);
  const perm = permUnrank(b, 4).map((x) => x + 8);
  const otherE = [0, 1, 2, 3, 4, 5, 6, 7];
  let pi = 0; let oi = 0;
  for (let j = 0; j < 12; j++) ep[j] = (pi < 4 && pos[pi] === j) ? perm[pi++] : otherE[oi++];
}
// URFtoDLF: 720 * colex rank of the positions of corners 0..5 + Lehmer
// rank of those corners in position order.
function getURFtoDLF(cp: number[]): number {
  let a = 0; let x = 0;
  const c6 = [0, 0, 0, 0, 0, 0];
  for (let j = 0; j < 8; j++) if (cp[j] <= 5) { a += CNK[j][x + 1]; c6[x] = cp[j]; x++; }
  return 720 * a + permRank(c6);
}
function setURFtoDLF(v: number, cp: number[]): void {
  const a = (v / 720) | 0; const b = v % 720;
  const pos = combUnrank(a, 6, 8);
  const perm = permUnrank(b, 6);
  const otherC = [6, 7];
  let pi = 0; let oi = 0;
  for (let j = 0; j < 8; j++) cp[j] = (pi < 6 && pos[pi] === j) ? perm[pi++] : otherC[oi++];
}
// URtoDF: 720 * colex rank of the positions (among the eight UD edge
// positions 0..7) of edges 0..5 + Lehmer rank of those edges.
function getURtoDF(ep: number[]): number {
  let a = 0; let x = 0;
  const e6 = [0, 0, 0, 0, 0, 0];
  for (let j = 0; j < 8; j++) if (ep[j] <= 5) { a += CNK[j][x + 1]; e6[x] = ep[j]; x++; }
  return 720 * a + permRank(e6);
}
function setURtoDF(v: number, ep: number[]): void {
  const a = (v / 720) | 0; const b = v % 720;
  const pos = combUnrank(a, 6, 8);
  const perm = permUnrank(b, 6);
  const otherE = [6, 7, 8, 9, 10, 11];
  let pi = 0; let oi = 0;
  for (let j = 0; j < 12; j++) {
    if (j < 8 && pi < 6 && pos[pi] === j) ep[j] = perm[pi++];
    else ep[j] = otherE[oi++];
  }
}

// ---- cubie <-> facelet ----
type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function faceletsToCubie(s: string): Cubie {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const f0 = s[CORNER_FACELET[i][0]]; const f1 = s[CORNER_FACELET[i][1]]; const f2 = s[CORNER_FACELET[i][2]];
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc.indexOf(f0) >= 0 && cc.indexOf(f1) >= 0 && cc.indexOf(f2) >= 0) { cp[i] = k; break; }
    }
    co[i] = (f0 === 'U' || f0 === 'D') ? 0 : (f1 === 'U' || f1 === 'D') ? 1 : 2;
  }
  for (let j = 0; j < 12; j++) {
    const f0 = s[EDGE_FACELET[j][0]]; const f1 = s[EDGE_FACELET[j][1]];
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if ((ec[0] === f0 && ec[1] === f1) || (ec[0] === f1 && ec[1] === f0)) { ep[j] = k; break; }
    }
    eo[j] = (f0 === EDGE_COLOR[ep[j]][0]) ? 0 : 1;
  }
  return { cp, co, ep, eo };
}
function cubieToFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
// Apply move m to cubie c in place (module-level scratch, no allocation).
const _tcp = new Array(8); const _tco = new Array(8);
const _tep = new Array(12); const _teo = new Array(12);
function applyMoveInPlace(c: Cubie, m: number): void {
  const M = MOVES[m];
  for (let i = 0; i < 8; i++) { _tcp[i] = c.cp[M.cp[i]]; _tco[i] = (c.co[M.cp[i]] + M.co[i]) % 3; }
  for (let i = 0; i < 8; i++) { c.cp[i] = _tcp[i]; c.co[i] = _tco[i]; }
  for (let i = 0; i < 12; i++) { _tep[i] = c.ep[M.ep[i]]; _teo[i] = (c.eo[M.ep[i]] + M.eo[i]) % 2; }
  for (let i = 0; i < 12; i++) { c.ep[i] = _tep[i]; c.eo[i] = _teo[i]; }
}
function cornerParity(cp: number[]): number {
  let inv = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cp[i] > cp[j]) inv++;
  return inv % 2;
}
// Inverse cube: if M solves the inverse cube, M inverted solves this one.
function invertCubie(c: Cubie): Cubie {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let j = 0; j < 12; j++) { ep[c.ep[j]] = j; eo[c.ep[j]] = c.eo[j]; }
  return { cp, co, ep, eo };
}

// ---- whole-cube rotations (from 3D sticker geometry) ----
// A rotation is applied as a conjugation: rotate the sticker positions by
// R and relabel the colours by R's face map, so the centres come back to
// standard and the result stays a valid cube-group element. (Rotating the
// positions alone moves the centres and leaves the cube group, which this
// solver cannot solve — the rotated cube then has mismatched corner/edge
// parity and no face-turn sequence solves it.)
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletPos(face: number, r: number, c: number): number[] {
  if (face === 0) return [c - 1, 1, r - 1];
  if (face === 1) return [1, 1 - r, 1 - c];
  if (face === 2) return [c - 1, 1 - r, 1];
  if (face === 3) return [c - 1, -1, 1 - r];
  if (face === 4) return [-1, 1 - r, c - 1];
  return [1 - c, 1 - r, -1];
}
function buildRotation(R: (x: number, y: number, z: number) => number[]) {
  const keyToIdx = new Map<string, number>();
  for (let i = 0; i < 54; i++) {
    const face = (i / 9) | 0; const k = i % 9;
    const n = FACE_NORMAL[face]; const p = faceletPos(face, (k / 3) | 0, k % 3);
    keyToIdx.set(n.join(',') + '|' + p.join(','), i);
  }
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const face = (i / 9) | 0; const k = i % 9;
    const n = FACE_NORMAL[face]; const p = faceletPos(face, (k / 3) | 0, k % 3);
    const rn = R(n[0], n[1], n[2]); const rp = R(p[0], p[1], p[2]);
    perm[i] = keyToIdx.get(rn.join(',') + '|' + rp.join(',')) as number;
  }
  // fwd[F] = the face F moves to; back is its inverse (for mapping a
  // solution of the rotated cube back to the original cube).
  const centers = [4, 13, 22, 31, 40, 49];
  const fwd = new Array(6);
  for (let f = 0; f < 6; f++) fwd[f] = (perm[centers[f]] / 9) | 0;
  const back = new Array(6);
  for (let f = 0; f < 6; f++) back[fwd[f]] = f;
  return { perm, fwd, back };
}
// rotX: U -> F, so the faces at U/D become the old F/B faces (FB axis).
// rotZ: R -> U, so the faces at U/D become the old R/L faces (RL axis).
const ROT_X = buildRotation((x, y, z) => [x, -z, y]);
const ROT_Z = buildRotation((x, y, z) => [-y, x, z]);
function rotateRelabel(s: string, rot: { perm: number[]; fwd: number[] }): string {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.perm[i]] = FACES[rot.fwd[FACES.indexOf(s[i])]];
  return out.join('');
}

// ---- move tables (built by applying each move to a decoded coordinate) ----
const twistMove = new Int16Array(2187 * 18);
const flipMove = new Int16Array(2048 * 18);
const sliceMove = new Int16Array(495 * 18);
const frMove = new Int16Array(11880 * 18);
const urfMove = new Int16Array(20160 * 18);
const urdMove = new Int16Array(20160 * 18);
function buildMoveTables(): void {
  const co = new Array(8).fill(0);
  for (let t = 0; t < 2187; t++) {
    setTwist(t, co);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      let r = 0;
      for (let i = 0; i < 7; i++) r = 3 * r + ((co[M.cp[i]] + M.co[i]) % 3);
      twistMove[t * 18 + m] = r;
    }
  }
  const eo = new Array(12).fill(0);
  for (let f = 0; f < 2048; f++) {
    setFlip(f, eo);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      let r = 0;
      for (let i = 0; i < 11; i++) r = 2 * r + ((eo[M.ep[i]] + M.eo[i]) % 2);
      flipMove[f * 18 + m] = r;
    }
  }
  const ep = new Array(12).fill(0);
  for (let s = 0; s < 495; s++) {
    setSlice(s, ep);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      let a = 0; let x = 0;
      for (let j = 0; j < 12; j++) if (ep[M.ep[j]] >= 8) { a += CNK[j][x + 1]; x++; }
      sliceMove[s * 18 + m] = a;
    }
  }
  for (let v = 0; v < 11880; v++) {
    setFRtoBR(v, ep);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[M.ep[i]];
      frMove[v * 18 + m] = getFRtoBR(nep);
    }
  }
  const cp = new Array(8).fill(0);
  for (let v = 0; v < 20160; v++) {
    setURFtoDLF(v, cp);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      const ncp = new Array(8);
      for (let i = 0; i < 8; i++) ncp[i] = cp[M.cp[i]];
      urfMove[v * 18 + m] = getURFtoDLF(ncp);
    }
  }
  for (let v = 0; v < 20160; v++) {
    setURtoDF(v, ep);
    for (let m = 0; m < 18; m++) {
      const M = MOVES[m];
      const nep = new Array(12);
      for (let i = 0; i < 12; i++) nep[i] = ep[M.ep[i]];
      urdMove[v * 18 + m] = getURtoDF(nep);
    }
  }
}

// ---- pruning tables (BFS from solved over the projected coordinates) ----
// Phase 1: (slice, twist) and (flip, slice). Phase 2: (URFtoDLF, slice
// permutation) and (URtoDF, slice permutation), over the ten phase-2
// moves. Depths fit in a signed byte; -1 means unreached (never queried
// for a state the search can actually be in).
let sliceTwistPrun: Int8Array;
let flipSlicePrun: Int8Array;
let twistFlipPrun: Int8Array;
let p2urfPrun: Int8Array;
let p2urdPrun: Int8Array;
function bfsFill(prun: Int8Array, start: number, next: (idx: number, d: number, q: Int32Array, tail: number) => number): void {
  const q = new Int32Array(prun.length);
  let head = 0; let tail = 0;
  prun[start] = 0; q[tail++] = start;
  while (head < tail) {
    const idx = q[head++];
    const d = prun[idx];
    tail = next(idx, d, q, tail);
  }
}
function buildPruningTables(): void {
  sliceTwistPrun = new Int8Array(495 * 2187).fill(-1);
  bfsFill(sliceTwistPrun, SLICE_HOME * 2187, (idx, d, q, tail) => {
    const slice = (idx / 2187) | 0; const twist = idx % 2187;
    for (let m = 0; m < 18; m++) {
      const n = sliceMove[slice * 18 + m] * 2187 + twistMove[twist * 18 + m];
      if (sliceTwistPrun[n] < 0) { sliceTwistPrun[n] = d + 1; q[tail++] = n; }
    }
    return tail;
  });
  flipSlicePrun = new Int8Array(2048 * 495).fill(-1);
  bfsFill(flipSlicePrun, SLICE_HOME, (idx, d, q, tail) => {
    const flip = (idx / 495) | 0; const slice = idx % 495;
    for (let m = 0; m < 18; m++) {
      const n = flipMove[flip * 18 + m] * 495 + sliceMove[slice * 18 + m];
      if (flipSlicePrun[n] < 0) { flipSlicePrun[n] = d + 1; q[tail++] = n; }
    }
    return tail;
  });
  twistFlipPrun = new Int8Array(2187 * 2048).fill(-1);
  bfsFill(twistFlipPrun, 0, (idx, d, q, tail) => {
    const twist = (idx / 2048) | 0; const flip = idx % 2048;
    for (let m = 0; m < 18; m++) {
      const n = twistMove[twist * 18 + m] * 2048 + flipMove[flip * 18 + m];
      if (twistFlipPrun[n] < 0) { twistFlipPrun[n] = d + 1; q[tail++] = n; }
    }
    return tail;
  });
  // Phase-2 moves in the UD-axis frame: U, U2, U', D, D2, D', R2, L2, F2, B2.
  const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  p2urfPrun = new Int8Array(20160 * 24).fill(-1);
  bfsFill(p2urfPrun, 0, (idx, d, q, tail) => {
    const urf = (idx / 24) | 0; const perm = idx % 24;
    const fr = FR_HOME + perm;
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      const n = urfMove[urf * 18 + m] * 24 + (frMove[fr * 18 + m] % 24);
      if (p2urfPrun[n] < 0) { p2urfPrun[n] = d + 1; q[tail++] = n; }
    }
    return tail;
  });
  p2urdPrun = new Int8Array(20160 * 24).fill(-1);
  bfsFill(p2urdPrun, 0, (idx, d, q, tail) => {
    const urd = (idx / 24) | 0; const perm = idx % 24;
    const fr = FR_HOME + perm;
    for (let k = 0; k < 10; k++) {
      const m = P2[k];
      const n = urdMove[urd * 18 + m] * 24 + (frMove[fr * 18 + m] % 24);
      if (p2urdPrun[n] < 0) { p2urdPrun[n] = d + 1; q[tail++] = n; }
    }
    return tail;
  });
}
function clampPrun(v: number): number { return v < 0 ? 0 : v; }

// ---- search ----
// Phase-2 moves in the UD-axis frame, and which of them flip the corner
// permutation parity (quarter turns of U/D; half turns and R2/L2/F2/B2 do
// not). The phase-2 coordinates (URFtoDLF, FRtoBR, URtoDF) describe a
// phase-1 state only up to a simultaneous swap of the last two corners
// and the last two edges, and that swap flips the corner parity — so the
// phase-2 goal also requires parity 0, which pins the solved state.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FLIPS_PARITY = [true, false, true, true, false, true, false, false, false, false];

// Per-viewpoint run state.
let nodeCount = 0;
let nodeBudget = 0;
let budgetExceeded = false;
let stopAll = false;
let bestLen = Infinity;
let bestMoves: number[] | null = null;
let firstOnly = false;
let vpStart: Cubie = solvedCubie();
const replayCubie: Cubie = solvedCubie();
const p1Stack = new Int8Array(24);
const p2Stack = new Int8Array(24);
let p2FoundDepth = 0;

function oppositeFace(a: number, b: number): boolean { return (a + 3) % 6 === b; }

// Optimal phase-2 completion by IDA* over the two pruning tables.
// Returns the move list, or null if none within maxDepth / the budget.
function phase2(urf: number, fr: number, urd: number, parity: number, maxDepth: number): number[] | null {
  const perm = fr % 24;
  const h0 = Math.max(clampPrun(p2urfPrun[urf * 24 + perm]), clampPrun(p2urdPrun[urd * 24 + perm]));
  if (h0 > maxDepth) return null;
  for (let limit = h0; limit <= maxDepth; limit++) {
    if (dfs2(0, limit, -1, urf, fr, urd, parity)) return Array.from(p2Stack.slice(0, p2FoundDepth));
    if (budgetExceeded || stopAll) return null;
  }
  return null;
}
function dfs2(depth: number, limit: number, lastFace: number, urf: number, fr: number, urd: number, parity: number): boolean {
  if (++nodeCount > nodeBudget) { budgetExceeded = true; return false; }
  if (urf === 0 && fr === FR_HOME && urd === 0 && parity === 0) { p2FoundDepth = depth; return true; }
  const perm = fr % 24;
  const h = Math.max(clampPrun(p2urfPrun[urf * 24 + perm]), clampPrun(p2urdPrun[urd * 24 + perm]));
  if (depth + h > limit) return false;
  if (depth === limit) return false;
  for (let k = 0; k < 10; k++) {
    const m = P2MOVES[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && oppositeFace(face, lastFace) && face < lastFace) continue;
    p2Stack[depth] = m;
    if (dfs2(depth + 1, limit, face, urfMove[urf * 18 + m], frMove[fr * 18 + m], urdMove[urd * 18 + m], parity ^ (P2_FLIPS_PARITY[k] ? 1 : 0))) return true;
    if (budgetExceeded || stopAll) return false;
  }
  return false;
}

// Phase-1 depth-first search to a given depth limit. At every node inside
// the phase-1 subgroup, an optimal phase-2 completion is attempted when it
// could beat the current best total.
function dfs1(depth: number, limit1: number, lastFace: number, twist: number, flip: number, slice: number): void {
  if (++nodeCount > nodeBudget) { budgetExceeded = true; return; }
  if (twist === 0 && flip === 0 && slice === SLICE_HOME) {
    if (depth < bestLen) {
      // Cap the phase-2 depth: a completion search with a loose limit can
      // burn the whole node budget on one failing attempt, and a phase-2
      // longer than 10 only matters for totals no better than 20-21.
      const maxD2 = Math.min(bestLen === Infinity ? 10 : bestLen - 1 - depth, 10);
      if (maxD2 >= 0) {
        replayCubie.cp = vpStart.cp.slice(); replayCubie.co = vpStart.co.slice();
        replayCubie.ep = vpStart.ep.slice(); replayCubie.eo = vpStart.eo.slice();
        for (let i = 0; i < depth; i++) applyMoveInPlace(replayCubie, p1Stack[i]);
        const urf = getURFtoDLF(replayCubie.cp);
        const fr = getFRtoBR(replayCubie.ep);
        const urd = getURtoDF(replayCubie.ep);
        const parity = cornerParity(replayCubie.cp);
        const perm = fr % 24;
        const h2 = Math.max(clampPrun(p2urfPrun[urf * 24 + perm]), clampPrun(p2urdPrun[urd * 24 + perm]));
        if (depth + h2 < bestLen && h2 <= maxD2) {
          const sol2 = phase2(urf, fr, urd, parity, maxD2);
          if (sol2 !== null) {
            const total = depth + sol2.length;
            if (total < bestLen) {
              bestLen = total;
              bestMoves = [...Array.from(p1Stack.slice(0, depth)), ...sol2];
              if (firstOnly) { stopAll = true; return; }
            }
          }
        }
      }
    }
    if (budgetExceeded || stopAll) return;
  }
  const h1 = Math.max(clampPrun(sliceTwistPrun[slice * 2187 + twist]), clampPrun(flipSlicePrun[flip * 495 + slice]), clampPrun(twistFlipPrun[twist * 2048 + flip]));
  if (depth + h1 > limit1) return;
  if (depth + h1 >= bestLen) return;
  if (depth === limit1) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && oppositeFace(face, lastFace) && face < lastFace) continue;
    p1Stack[depth] = m;
    dfs1(depth + 1, limit1, face, twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m]);
    if (budgetExceeded || stopAll) return;
  }
}

// Solve one viewpoint's cube inside a node budget. bar is the total length
// to beat (Infinity: any solution counts); firstOnly stops at the first
// solution found. Returns the best move list, or null.
//
// The phase-1 depth limit is deepened iteratively from its lower bound to
// 12 (the phase-1 diameter): the cheap shallow passes establish a good
// best total first, and the bar they set prunes the expensive deep pass.
function solveViewpoint(start: Cubie, budget: number, bar: number, first: boolean): number[] | null {
  nodeCount = 0; nodeBudget = budget; budgetExceeded = false; stopAll = false;
  bestLen = bar; bestMoves = null; firstOnly = first;
  vpStart = start;
  const twist = getTwist(start.co); const flip = getFlip(start.eo); const slice = getSlice(start.ep);
  const lb1 = Math.max(clampPrun(sliceTwistPrun[slice * 2187 + twist]), clampPrun(flipSlicePrun[flip * 495 + slice]), clampPrun(twistFlipPrun[twist * 2048 + flip]));
  for (let L1 = lb1; L1 <= 12; L1++) {
    if (budgetExceeded || stopAll) break;
    if (bestLen !== Infinity && L1 >= bestLen) break;
    dfs1(0, L1, -1, twist, flip, slice);
  }
  return bestMoves;
}

// ---- viewpoints ----
// A viewpoint is a whole-cube rotation (identity / rotX / rotZ, giving the
// UD / FB / RL phase-2 axes) crossed with the cube or its inverse.
type Rotation = { perm: number[]; fwd: number[]; back: number[] };
const VIEWPOINTS: { rot: Rotation | null; inv: boolean }[] = [
  { rot: null, inv: false }, { rot: null, inv: true },
  { rot: ROT_X, inv: false }, { rot: ROT_X, inv: true },
  { rot: ROT_Z, inv: false }, { rot: ROT_Z, inv: true },
];
function transformCubie(orig: Cubie, vp: { rot: Rotation | null; inv: boolean }): Cubie {
  const c = vp.inv ? invertCubie(orig) : orig;
  if (!vp.rot) return c;
  return faceletsToCubie(rotateRelabel(cubieToFacelets(c), vp.rot));
}
// Map a solution of the transformed cube back: un-rotate each move's face
// (by the inverse face map), then (for the inverse viewpoint) invert the
// whole sequence.
function mapBack(moves: number[], vp: { rot: Rotation | null; inv: boolean }): number[] {
  let out = moves;
  if (vp.rot) {
    out = moves.map((m) => vp.rot!.back[(m / 3) | 0] * 3 + (m % 3));
  }
  if (vp.inv) {
    const inv: number[] = [];
    for (let i = out.length - 1; i >= 0; i--) {
      const m = out[i]; const p = m % 3;
      inv.push((m / 3 | 0) * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1));
    }
    out = inv;
  }
  return out;
}
function verifySolution(orig: Cubie, moves: number[]): boolean {
  const c = cloneCubie(orig);
  for (const m of moves) applyMoveInPlace(c, m);
  return isSolved(c);
}

// Solve one cube: a 1M-node first-solution pass guarantees an answer,
// then each viewpoint gets a 5M-node improvement pass; the shortest
// solution that replays to solved on the original cube wins.
function solveCube(facelets: string): number[] {
  const orig = faceletsToCubie(facelets);
  let best: number[] | null = null;
  let bestLen = Infinity;
  for (const vp of VIEWPOINTS) {
    const t = transformCubie(orig, vp);
    const r = solveViewpoint(t, 1000000, Infinity, true);
    if (r !== null) {
      const mapped = mapBack(r, vp);
      if (verifySolution(orig, mapped)) { best = mapped; bestLen = mapped.length; break; }
    }
    if (best !== null) break;
  }
  if (best === null) {
    // No quick answer (should not happen): one more try with a big budget.
    for (const vp of VIEWPOINTS) {
      const t = transformCubie(orig, vp);
      const r = solveViewpoint(t, 5000000, Infinity, true);
      if (r !== null) {
        const mapped = mapBack(r, vp);
        if (verifySolution(orig, mapped)) { best = mapped; bestLen = mapped.length; break; }
      }
    }
  }
  for (const vp of VIEWPOINTS) {
    const t = transformCubie(orig, vp);
    const r = solveViewpoint(t, 5000000, bestLen, false);
    if (r !== null && r.length < bestLen) {
      const mapped = mapBack(r, vp);
      if (verifySolution(orig, mapped)) { best = mapped; bestLen = mapped.length; }
    }
  }
  return best ?? [];
}

// ---- entry point ----
function main(): void {
  buildMoveTables();
  buildPruningTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(facelets);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}
main();
