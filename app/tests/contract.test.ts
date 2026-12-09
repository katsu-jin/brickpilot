// Contract scenarios (08-TESTING §4) against VirtualMule, plus tests/contract/builds/ (T8.4). tests/hub/test_contract.py runs the same files
// against the real hub program; see its docstring for the step format. Scenario time 0 = program ready.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VirtualMule } from '../src/core/sim/virtualMule';
import { World } from '../src/core/sim/world';

const DIR = join(__dirname, '../../tests/contract');
const KEYS = new Set([
  'world',
  'pending',
  'at',
  'host',
  'tilt',
  'send',
  'every',
  'until',
  'expect',
  'absent',
  'within',
]);

interface Step {
  world?: {
    walls?: string;
    crates?: [number, number][];
    segments?: [number, number, number, number][];
    lines?: { points: [number, number][]; width?: number }[];
    patches?: { box: [number, number, number, number]; color: string; r?: number }[];
  };
  /** The hub program can't pass this file yet (the Python runner xfails it); VirtualMule runs it. */
  pending?: string;
  at?: number;
  host?: boolean;
  tilt?: [number, number];
  send?: string;
  every?: number;
  until?: number;
  expect?: string;
  absent?: string;
  within?: number;
}

function makeWorld(spec: Step['world'] = { walls: 'arena3m' }): World {
  const w = new World();
  if (spec.walls === 'arena3m') w.addArena(1500);
  for (const [x1, y1, x2, y2] of spec.segments ?? []) w.addWall([x1, y1], [x2, y2]);
  for (const [x, y] of spec.crates ?? []) w.addCrate(x, y);
  for (const ln of spec.lines ?? []) w.floor.addLine(ln.points, ln.width ?? 20);
  for (const p of spec.patches ?? []) w.floor.addPatch(...p.box, p.color, p.r ?? 40);
  return w;
}

export function check(steps: Step[], lines: [number, string][]): string | null {
  let ref = 0;
  let idx = 0;
  for (const [n, step] of steps.entries()) {
    if (step.at !== undefined) ref = Math.max(ref, step.at);
    else if (step.expect !== undefined || step.absent !== undefined) {
      const rx = new RegExp((step.expect ?? step.absent) as string);
      const hi = ref + (step.within ?? 0);
      let hit = -1;
      for (let i = idx; i < lines.length; i++) {
        const [t, text] = lines[i] as [number, string];
        if (t >= ref && t <= hi && rx.test(text)) {
          hit = i;
          break;
        }
      }
      if (step.expect !== undefined) {
        if (hit < 0) return `step ${n}: no ${rx.source} in [${ref}, ${hi}]`;
        idx = hit + 1;
        ref = (lines[hit] as [number, string])[0];
      } else if (hit >= 0) return `step ${n}: unexpected ${String(lines[hit])}`;
    }
  }
  return null;
}

function run(steps: Step[]): [number, string][] {
  const vm = new VirtualMule({ world: makeWorld(steps.find((s) => s.world)?.world), noise: 0 });
  const lines: [number, string][] = [];
  let tail = '';
  const dec = new TextDecoder();
  vm.onOutput((b) => {
    tail += dec.decode(b);
    const parts = tail.split('\n');
    tail = parts.pop() as string;
    for (const p of parts) lines.push([vm.t, p]);
  });
  const sched: [number, (vm: VirtualMule) => void][] = [];
  const enc = new TextEncoder();
  for (const s of steps) {
    if (s.at === undefined) continue;
    const at = s.at;
    if (s.host !== undefined) sched.push([at, (v) => v.hostConnected(s.host as boolean)]);
    if (s.tilt) sched.push([at, (v) => v.setTilt(...(s.tilt as [number, number]))]);
    if (s.send !== undefined) {
      const bytes = enc.encode(s.send + '\n');
      const times = s.every ? range(at, s.until as number, s.every) : [at];
      for (const t of times) sched.push([t, (v) => v.input(bytes)]);
    }
  }
  sched.sort((a, b) => a[0] - b[0]);
  const lastAt = Math.max(
    0,
    ...steps.filter((s) => s.at !== undefined).map((s) => s.until ?? (s.at as number)),
  );
  const end = lastAt + steps.reduce((sum, s) => sum + (s.within ?? 0), 0) + 100;
  let k = 0;
  while (vm.t <= end) {
    for (let next = sched[k]; next && next[0] <= vm.t; next = sched[++k]) next[1](vm);
    vm.tick();
  }
  return lines;
}

function range(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  for (let t = from; t < to; t += step) out.push(t);
  return out;
}

/** Every scenario file in `dir`, checked and run against VirtualMule. */
function scenarios(dir: string) {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .sort();
  it('has scenarios', () => expect(files.length).toBeGreaterThan(0));
  for (const f of files) {
    it(f.replace('.jsonl', ''), () => {
      const steps = readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .filter((s) => s.trim())
        .map((s) => JSON.parse(s) as Step);
      // An unknown key (a typo such as "expct") fails instead of silently passing.
      for (const [n, s] of steps.entries()) {
        const bad = Object.keys(s).filter((k) => !KEYS.has(k));
        expect(bad, `step ${n}: unknown key(s)`).toEqual([]);
        if (s.expect !== undefined || s.absent !== undefined)
          expect(s.within, `step ${n}: needs within`).toBeDefined();
      }
      const lines = run(steps);
      const msg = check(steps, lines);
      expect(msg, msg + '\n' + lines.map(([t, s]) => `${t} ${s}`).join('\n')).toBeNull();
    });
  }
}

describe('contract scenarios (VirtualMule)', () => scenarios(DIR));

// T8.4: the SP1 baseline every build passes (hub/dist/*.py in pytest); VirtualMule is a build too.
describe('build baseline scenarios (VirtualMule)', () => scenarios(join(DIR, 'builds')));
