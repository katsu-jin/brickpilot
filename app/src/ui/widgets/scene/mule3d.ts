// Drive's 3D view (Demo only), drawn with three.js. Loaded on demand (MuleScene's import()), so
// three stays out of the main bundle and the precache. The numbers come from core/scene; this file
// only draws them: the logbook's paper floor and rule grid, paper-tint walls with an ink top edge,
// the guard's stop band (Margin Red tint, red inner edge) and slow band (faint ink), the dashed
// ink distance ray, and the stand-in MULE (LDraw, real colours, ink edges) with its wheels and
// castor ball rolling, its body rocking on hard stops, and a soft ink contact shadow under it.
import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NoToneMapping,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  Scene,
  Shape,
  ShapeGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { LDrawLoader } from 'three/addons/loaders/LDrawLoader.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { bakeRigid } from './bake';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LDrawConditionalLineMaterial } from 'three/addons/materials/LDrawConditionalLineMaterial.js';
import {
  arenaPlan,
  CRATE_SIZE_MM,
  distanceRay,
  pairs,
  type ArenaPlan,
  type Guard,
  type XZ,
} from '../../../core/scene/arena';
import { camSettled, CHASE, chaseView, easeFocus, easeYaw } from '../../../core/scene/chase';
import { CASTOR_RADIUS_MM, pointRoll, RollState } from '../../../core/scene/motion';
import {
  ahead,
  JAW_OPEN_DEG,
  scenePose,
  type SceneSource,
  type ScenePose,
} from '../../../core/scene/pose';
import type { World } from '../../../core/sim/world';
import { FLOOR } from '../TelemetryStrip';

// Logbook tokens (tokens.css), pre-mixed where the floor carries a tint: opaque, so overlapping
// bands at a corner never double up.
const PAPER = 0xe9ece3;
const PAPER_TINT = 0xdde2d6;
const RULE = 0xc6ccbf;
const INK = 0x1d2333;
const RED = 0xc22f26;
const STOP_TINT = 0xe1c6bd; // red 20 % on paper
const SLOW_TINT = 0xe1e4dc; // ink 4 % on paper: lighter than the paper-tint walls
const EDGE_PX = 1.5; // ink edges on walls, crates and floor patches (CSS px at any distance)
const ORBIT_INSET_MM = 80; // the orbiting camera stays this far inside the walls

const LDU_MM = 0.4;
const FLOOR_LDU = 110; // MULE's floor plane (design/mule/mule.py: the 88 mm wheels' radius)
const WALL_H = 110;
const WALL_T = 18;
const GRID_MM = 200;
/** Contact shadow under the chassis (mm): the ADB runs from ~112 ahead of the axle to ~60 behind. */
const SHADOW = { length: 210, width: 180, back: -30, alpha: 0.12 };
/**
 * Held crate in the arm frame (LDU): between claw A's jaws (mule.py CLAW_IN_ARM (0, 108, −416) +
 * the pocket): x 25 between the jaw axles; its back (60 mm crate = 150 LDU) against the gear cage
 * at claw z −30; its bottom on the floor (arm y 210) with the arm at its low stop.
 */
const HELD_AT = new Vector3(25, 135, -521);

export interface MountOptions {
  source: () => SceneSource | null;
  guard: () => Guard;
  /** App base URL (import.meta.env.BASE_URL). */
  base: string;
  onMode?: (mode: 'chase' | 'orbit') => void;
}

export interface SceneHandle {
  /** Back to the chase view (behind and above). */
  chase(): void;
  dispose(): void;
  /** Resolves when the model is in (rejects when it fails; the floor keeps drawing). */
  model: Promise<void>;
}

export function mountScene(host: HTMLElement, opts: MountOptions): SceneHandle {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  renderer.toneMapping = NoToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  host.prepend(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color(PAPER);
  scene.add(new HemisphereLight(0xffffff, 0x8a8580, 2.2));
  const key = new DirectionalLight(0xffffff, 1.8);
  key.position.set(-600, 1400, 500);
  scene.add(key);

  const camera = new PerspectiveCamera(38, 1, 20, 12000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.minDistance = 250;
  controls.maxDistance = 3200;
  controls.maxPolarAngle = (64 * Math.PI) / 180; // always looking down, over the walls
  let mode: 'chase' | 'orbit' = 'chase';
  let cur: ScenePose | null = null;
  let bounds: [number, number, number, number] | null = null;
  controls.addEventListener('start', () => {
    if (mode === 'orbit') return;
    mode = 'orbit';
    // Orbit about the robot's body, not the chase camera's look-ahead point (which can sit past a
    // wall); the camera stays where it is, so the first drag turns about MULE.
    if (cur) {
      const [x, z] = ahead(cur, 60);
      controls.target.set(x, 80, z);
    }
    opts.onMode?.('orbit');
  });

  // ---- the arena (rebuilt when the world or the guard changes)
  const arena = new Group();
  scene.add(arena);
  let arenaKey = '';
  let crateMeshes: Object3D[] = [];
  const disposables: { dispose(): void }[] = [];

  function buildArena(world: World, g: Guard) {
    for (const d of disposables.splice(0)) d.dispose();
    arena.clear();
    const plan = arenaPlan(world, g);
    bounds = plan.bounds;
    drawFloor(arena, plan, disposables);
    crateMeshes = plan.crates.map((c) => {
      const m = crate(disposables);
      m.position.set(c.at[0], CRATE_SIZE_MM / 2, c.at[1]);
      arena.add(m);
      return m;
    });
    syncLines();
  }

  // Draw only when something changed (pose, crates, camera, arena, size, model): an idle robot
  // costs no GPU time, which saves the phone's battery (04-APP §10).
  let dirty = true;
  let drawnKey = '';
  const drawnCam = new Matrix4();

  /** Fat ink lines size in CSS px: they need the drawing buffer's size. */
  function syncLines() {
    dirty = true;
    const w = renderer.domElement.width;
    const h = renderer.domElement.height;
    scene.traverse((o) => {
      if (o instanceof LineSegments2) (o.material as LineMaterial).resolution.set(w, h);
    });
  }

  // ---- the distance ray: a dashed ink ribbon at the sensor's height
  const ray = rayRibbon();
  scene.add(ray.mesh);

  // ---- the robot: LDraw model under a frame that turns LDraw (−Y up, mm × 2.5) into the scene's
  // robot (on the floor, turns) > tilt (pitches about the drive axle) > ldraw (the model)
  const robot = new Group();
  scene.add(robot);
  const tilt = new Group();
  tilt.position.y = FLOOR_LDU * LDU_MM;
  robot.add(tilt);
  const ldraw = new Group();
  ldraw.rotation.set(Math.PI, Math.PI / 2, 0, 'YXZ'); // flip −Y up, then forward (−Z) → +X
  ldraw.scale.setScalar(LDU_MM);
  tilt.add(ldraw);
  const shadow = contactShadow();
  robot.add(shadow.mesh);
  let arm: Object3D | null = null;
  let jawA: Object3D | null = null;
  let jawB: Object3D | null = null;
  let wheelL: Object3D | null = null;
  let wheelR: Object3D | null = null;
  /** Castor balls, each with its floor point in the robot frame (mm, forward and right). */
  const balls: { o: Object3D; fwd: number; right: number }[] = [];
  let held: Mesh | null = null;

  let gone = false;
  const model = modelOnce(opts.base).then((src) => {
    if (gone) return;
    const m = src.clone();
    ldraw.add(m);
    const find = (n: string) => {
      let hit: Object3D | null = null;
      m.traverse((o) => {
        if (!hit && o.name.toLowerCase().endsWith(n)) hit = o;
      });
      return hit as Object3D | null;
    };
    arm = find('arm.ldr');
    jawA = find('jaw-a.ldr');
    jawB = find('jaw-b.ldr');
    wheelL = find('wheel-l.ldr');
    wheelR = find('wheel-r.ldr');
    m.traverse((o) => {
      if (o.name.toLowerCase().endsWith('52629.dat')) balls.push({ o, fwd: 0, right: 0 });
    });
    for (const b of balls) {
      const at = robot.worldToLocal(b.o.getWorldPosition(new Vector3()));
      b.fwd = at.x;
      b.right = at.z;
    }
    if (arm) {
      held = crate(disposables, 1 / LDU_MM);
      held.position.copy(HELD_AT);
      held.visible = false;
      arm.add(held);
      syncLines();
    }
  });
  const jawBase = new Map<Object3D, number>();
  const roll = new RollState();
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const qa = new Quaternion();
  const qb = new Quaternion();
  const axis = new Vector3();

  /** Wheels turn about their axles (LDraw +x is forward roll); each castor ball rolls its own way. */
  function rolling(p: ScenePose, v: number, dt: number) {
    const r = roll.step(p, v, dt);
    for (const [w, a] of [
      [wheelL, r.left],
      [wheelR, r.right],
    ] as const) {
      if (!w) continue;
      if (!jawBase.has(w)) jawBase.set(w, w.rotation.x);
      w.rotation.x = (jawBase.get(w) ?? 0) + a;
    }
    for (const b of balls) {
      const m = pointRoll(r.ds, r.dYaw, b.fwd, b.right);
      const d = Math.hypot(m.fwd, m.right);
      if (!b.o.parent || d < 1e-6) continue;
      // robot frame (forward +X, right +Z): a ball rolling along d turns about up × d
      axis.set(m.right, 0, -m.fwd).normalize();
      b.o.parent.getWorldQuaternion(qa).invert().multiply(robot.getWorldQuaternion(qb));
      axis.applyQuaternion(qa);
      b.o.quaternion.premultiply(qb.setFromAxisAngle(axis, d / CASTOR_RADIUS_MM));
    }
    // + pitch = nose down; the robot faces +X, so that is a turn about −Z
    tilt.rotation.z = still?.matches ? 0 : (-r.pitch * Math.PI) / 180;
    return r;
  }

  function pose(p: ScenePose) {
    robot.position.set(p.x, 0, p.z);
    robot.rotation.y = p.yaw;
    if (arm) arm.rotation.x = (-p.arm * Math.PI) / 180; // LDraw y is down: a raise turns −x
    const turn = ((p.jaw - JAW_OPEN_DEG) * Math.PI) / 180;
    for (const [j, side] of [
      [jawA, 1],
      [jawB, -1],
    ] as const) {
      if (!j) continue;
      if (!jawBase.has(j)) jawBase.set(j, j.rotation.y);
      j.rotation.y = (jawBase.get(j) ?? 0) + side * turn;
    }
  }

  // ---- camera
  let camYaw: number | null = null;
  // claw focus: eases in while the jaws move, holds CHASE.focusHoldMs after (off under reduced motion)
  let focus = 0;
  let jawWas: number | null = null;
  let jawQuietMs = Infinity;
  const eye = new Vector3();
  const look = new Vector3();
  const last = new Vector3();
  function camera3d(p: ScenePose, v: number, dt: number) {
    if (mode === 'chase') {
      camYaw = camYaw === null ? p.yaw : easeYaw(camYaw, p.yaw, dt);
      jawQuietMs = jawWas !== null && Math.abs(p.jaw - jawWas) > 0.05 ? 0 : jawQuietMs + dt;
      jawWas = p.jaw;
      const want = jawQuietMs < CHASE.focusHoldMs && Math.abs(v) < CHASE.focusMaxV;
      focus = still?.matches ? 0 : easeFocus(focus, want, dt);
      const view = chaseView(p, camYaw, focus);
      const k = 1 - Math.exp(-dt / 140);
      eye.set(...view.eye);
      look.set(...view.target);
      if (last.lengthSq() === 0) camera.position.copy(eye);
      else camera.position.lerp(eye, k);
      controls.target.lerp(look, last.lengthSq() === 0 ? 1 : k);
      camera.lookAt(controls.target);
    } else {
      // Orbit: the view keeps its angle and follows the robot across the floor.
      const dx = p.x - last.x;
      const dz = p.z - last.z;
      camera.position.x += dx;
      camera.position.z += dz;
      controls.target.x += dx;
      controls.target.z += dz;
      controls.update();
      // keep the eye inside the walls, so a wall never fills the view
      if (bounds) {
        const [x1, z1, x2, z2] = bounds;
        const i = ORBIT_INSET_MM;
        const cx = Math.min(x2 - i, Math.max(x1 + i, camera.position.x));
        const cz = Math.min(z2 - i, Math.max(z1 + i, camera.position.z));
        if (cx !== camera.position.x || cz !== camera.position.z) {
          camera.position.x = cx;
          camera.position.z = cz;
          camera.lookAt(controls.target);
        }
      }
    }
    last.set(p.x, 0, p.z);
  }

  // ---- size and loop
  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    syncLines();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  let prev = performance.now();
  let poseAt = 0;
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(100, now - prev);
    prev = now;
    if (document.hidden) return;
    const src = opts.source();
    if (!src) return;
    const g = opts.guard();
    const k = `${g.on ? 1 : 0}:${g.stop}:${g.slow}:${src.world.walls.length}`;
    if (k !== arenaKey) {
      arenaKey = k;
      buildArena(src.world, g);
    }
    src.world.crates.forEach((c, i) => {
      const m = crateMeshes[i];
      if (!m) return;
      m.visible = !c.held;
      m.position.set(c.x, CRATE_SIZE_MM / 2, c.y);
    });
    if (held) held.visible = src.world.crates.some((c) => c.held);
    const p = scenePose(src);
    cur = p;
    pose(p);
    const r = rolling(p, src.v, dt);
    ray.set(distanceRay(src.world, p));
    camera3d(p, src.v, dt);
    camera.updateMatrixWorld();
    let key = `${p.x.toFixed(1)},${p.z.toFixed(1)},${p.yaw.toFixed(4)},${p.arm.toFixed(2)},${p.jaw.toFixed(2)},${tilt.rotation.z.toFixed(4)}`;
    for (const c of src.world.crates)
      key += `;${c.x.toFixed(1)},${c.y.toFixed(1)},${c.held ? 1 : 0}`;
    if (dirty || key !== drawnKey || !camSettled(drawnCam.elements, camera.matrixWorld.elements)) {
      renderer.render(scene, camera);
      dirty = false;
      drawnKey = key;
      drawnCam.copy(camera.matrixWorld);
    }
    if (now - poseAt > 200) {
      poseAt = now;
      host.dataset.pose = `${Math.round(p.x)},${Math.round(p.z)},${Math.round(src.pose.h)}`;
      host.dataset.wheels = `${r.left.toFixed(2)},${r.right.toFixed(2)}`;
    }
  });

  return {
    model,
    chase() {
      mode = 'chase';
      opts.onMode?.('chase');
    },
    dispose() {
      gone = true;
      renderer.setAnimationLoop(null);
      robot.remove(ldraw); // the parsed model is shared by every mount (modelOnce)
      ro.disconnect();
      controls.dispose();
      for (const d of disposables.splice(0)) d.dispose();
      ray.dispose();
      shadow.dispose();
      scene.traverse((o) => {
        const m = o as Partial<Mesh>;
        m.geometry?.dispose();
        const mat = m.material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/** The stand-in is parsed once per session (~700 KB of LDraw); each mount shows a clone of it. */
let parsed: Promise<Group> | null = null;
function modelOnce(base: string): Promise<Group> {
  parsed ??= loadModel(base).catch((e: unknown) => {
    parsed = null;
    throw e;
  });
  return parsed;
}

async function loadModel(base: string): Promise<Group> {
  const loader = new LDrawLoader();
  loader.setConditionalLineMaterial(LDrawConditionalLineMaterial);
  loader.setPartsLibraryPath(base + 'models/');
  await loader.preloadMaterials(base + 'models/mule-colours.ldr');
  const m = (await loader.loadAsync(base + 'models/mule.mpd')) as Group;
  // Ink edges: LDraw's dark-grey edge lines become the logbook's ink; black parts keep their grey.
  m.traverse((o) => {
    const mat = (o as Partial<LineSegments>).material as { color?: Color } | undefined;
    if (mat?.color && mat.color.getHex() === 0x333333) mat.color.setHex(INK);
  });
  bakeRigid(m, movers(m));
  return m;
}

/** The parts the scene turns (mountScene finds them by the same names). */
function movers(m: Object3D): Object3D[] {
  const out: Object3D[] = [];
  const firsts = ['arm.ldr', 'jaw-a.ldr', 'jaw-b.ldr', 'wheel-l.ldr', 'wheel-r.ldr'];
  const seen = new Set<string>();
  m.traverse((o) => {
    const n = o.name.toLowerCase();
    const f = firsts.find((x) => n.endsWith(x));
    if (f && !seen.has(f)) {
      seen.add(f);
      out.push(o);
    }
    if (n.endsWith('52629.dat')) out.push(o);
  });
  return out;
}

// ---------------------------------------------------------------- floor plan

function basic(color: number, extra: Partial<MeshBasicMaterial> = {}) {
  return new MeshBasicMaterial({ color, side: DoubleSide, ...extra });
}

function flat(poly: XZ[]): ShapeGeometry {
  // Shape in (x, −z) then laid on the floor: rotating −90° about X maps shape y to −Z.
  const s = new Shape(poly.map(([x, z]) => new Vector2(x, -z)));
  const g = new ShapeGeometry(s);
  g.rotateX(-Math.PI / 2);
  return g;
}

function quad(a: XZ, b: XZ, w: number): XZ[] {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l = Math.hypot(dx, dz) || 1;
  const nx = (-dz / l) * (w / 2);
  const nz = (dx / l) * (w / 2);
  return [
    [a[0] + nx, a[1] + nz],
    [b[0] + nx, b[1] + nz],
    [b[0] - nx, b[1] - nz],
    [a[0] - nx, a[1] - nz],
  ];
}

/** Ink lines a fixed CSS width at any distance (LineSegments2); `pts` is x,y,z pairs. */
function inkLines(pts: number[], keep: { dispose(): void }[], color = INK): LineSegments2 {
  const geo = new LineSegmentsGeometry().setPositions(pts);
  const mat = new LineMaterial({ color, linewidth: EDGE_PX });
  keep.push(geo, mat);
  return new LineSegments2(geo, mat);
}

function drawFloor(g: Group, plan: ArenaPlan, keep: { dispose(): void }[]) {
  const add = (geo: BufferGeometry, mat: MeshBasicMaterial | LineBasicMaterial, y: number) => {
    keep.push(geo, mat);
    const o = mat instanceof LineBasicMaterial ? new LineSegments(geo, mat) : new Mesh(geo, mat);
    o.position.y = y;
    g.add(o);
    return o;
  };
  const [x1, z1, x2, z2] = plan.bounds;
  const floor = new PlaneGeometry(x2 - x1, z2 - z1);
  floor.rotateX(-Math.PI / 2);
  floor.translate((x1 + x2) / 2, 0, (z1 + z2) / 2);
  add(floor, basic(PAPER), 0);

  // rule-grey grid every 20 cm
  const pts: number[] = [];
  for (let x = Math.ceil(x1 / GRID_MM) * GRID_MM; x <= x2; x += GRID_MM)
    pts.push(x, 0, z1, x, 0, z2);
  for (let z = Math.ceil(z1 / GRID_MM) * GRID_MM; z <= z2; z += GRID_MM)
    pts.push(x1, 0, z, x2, 0, z);
  const grid = new BufferGeometry();
  grid.setAttribute('position', new Float32BufferAttribute(pts, 3));
  add(grid, new LineBasicMaterial({ color: RULE }), 0.4);

  // floor marks: colour patches, then the black line in ink
  for (const p of plan.patches) {
    const fill = FLOOR[p.color];
    if (!fill || fill === 'transparent') continue;
    const poly: XZ[] = [
      [p.x1, p.z1],
      [p.x2, p.z1],
      [p.x2, p.z2],
      [p.x1, p.z2],
    ];
    add(flat(poly), basic(new Color(fill).getHex()), 0.8);
    // an ink outline, so a red tape patch reads as tape, not as the stop band
    const y = 0.9;
    const o = inkLines(
      pairs(poly, true).flatMap(([a, b]) => [a[0], y, a[1], b[0], y, b[1]]),
      keep,
    );
    g.add(o);
  }
  const ink = basic(INK);
  for (const l of plan.lines)
    for (const [a, b] of pairs(l.points, false)) add(flat(quad(a, b, l.width)), ink, 1.0);

  // the guard: slow band (faint ink), stop band (red tint), the stop band's inner edge in red
  const slow = basic(SLOW_TINT);
  const stop = basic(STOP_TINT);
  const red = basic(RED);
  for (const p of plan.slow) add(flat(p), slow, 1.4);
  for (const p of plan.stop) add(flat(p), stop, 1.8);
  // red only where the robot halts: the bands' inner edge, never along the walls
  for (const [a, b] of plan.stopEdge) add(flat(quad(a, b, 7)), red, 2.2);

  // walls: paper-tint; ink on the top edge and where the wall meets the floor
  for (const [a, b] of plan.walls) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const geo = new BoxGeometry(len + WALL_T, WALL_H, WALL_T);
    const w = add(geo, basic(PAPER_TINT), WALL_H / 2);
    w.position.x = (a[0] + b[0]) / 2;
    w.position.z = (a[1] + b[1]) / 2;
    w.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    const l = (len + WALL_T) / 2;
    const t = WALL_T / 2;
    const top = WALL_H / 2;
    const foot = -WALL_H / 2 + 2.6; // above the guard bands and their red edge (y ≤ 2.2)
    w.add(
      inkLines(
        [
          ...[-t, t].flatMap((z) => [-l, top, z, l, top, z, -l, foot, z, l, foot, z]),
          ...[-l, l].flatMap((x) => [x, top, -t, x, top, t]),
        ],
        keep,
      ),
    );
  }
}

function crate(keep: { dispose(): void }[], scale = 1): Mesh {
  const s = CRATE_SIZE_MM * scale;
  const geo = new BoxGeometry(s, s, s);
  const mat = basic(PAPER_TINT);
  const m = new Mesh(geo, mat);
  const e = new EdgesGeometry(geo);
  const lg = new LineSegmentsGeometry().fromEdgesGeometry(e);
  const lm = new LineMaterial({ color: INK, linewidth: EDGE_PX });
  m.add(new LineSegments2(lg, lm));
  keep.push(geo, mat, e, lg, lm);
  return m;
}

/** A soft ink ellipse on the floor under the chassis (DESIGN.md: Floor contact). */
function contactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, `rgba(29, 35, 51, ${SHADOW.alpha})`);
    g.addColorStop(0.55, `rgba(29, 35, 51, ${SHADOW.alpha * 0.8})`);
    g.addColorStop(1, 'rgba(29, 35, 51, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  const geo = new PlaneGeometry(SHADOW.length, SHADOW.width);
  geo.rotateX(-Math.PI / 2);
  const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const mesh = new Mesh(geo, mat);
  // over the floor marks and guard bands (y ≤ 2.2), under the robot
  mesh.position.set(-SHADOW.back, 2.6, 0);
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

function rayRibbon() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 4;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1d2333';
    ctx.fillRect(0, 0, 36, 4); // dash 36, gap 28 (of 64): the lanes' dashed series
  }
  const tex = new CanvasTexture(c);
  tex.wrapS = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  const geo = new PlaneGeometry(1, 6);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0.5, 0, 0);
  const mat = new MeshBasicMaterial({
    map: tex,
    transparent: true,
    side: DoubleSide,
    depthWrite: false,
  });
  const mesh = new Mesh(geo, mat);
  return {
    mesh,
    set(r: { from: XZ; to: XZ; h: number; hit: boolean }) {
      const len = Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]);
      mesh.position.x = r.from[0];
      mesh.position.y = r.h;
      mesh.position.z = r.from[1];
      mesh.rotation.y = -Math.atan2(r.to[1] - r.from[1], r.to[0] - r.from[0]);
      mesh.scale.x = Math.max(1, len);
      tex.repeat.x = len / 64;
      mat.opacity = r.hit ? 1 : 0.35;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}
