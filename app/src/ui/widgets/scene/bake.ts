// Bake the LDraw stand-in into a few draw calls.
//
// LDrawLoader builds one mesh, one edge-line set and one conditional-line set per part, so MULE's
// ~400 parts cost ~1,300 WebGL draw calls a frame: a budget phone (Honor X5c) spends the frame in
// GL calls and the stick's events wait behind it (measured 11 Dec: 50 ms frames at 6x CPU
// throttle). Baking merges each rigid group's parts by material (LDrawUtils.mergeObject), so the
// robot draws in tens of calls. The moving parts (arm, jaws, wheels, castor balls) stay the same
// nodes with the same local transform, under a holder that keeps their old parent's frame, so
// `arm.rotation.x = …` still turns the arm about its own pivot.
import { Group, Matrix4, type Object3D } from 'three';
import { LDrawUtils } from 'three/addons/utils/LDrawUtils.js';

/** Merge `root` and each mover's own parts by material, in place. Movers may nest. */
export function bakeRigid(root: Object3D, movers: Object3D[]): void {
  const moving = new Set(movers.filter((m) => m !== root));
  root.updateMatrixWorld(true);

  // Each mover goes back under its nearest rigid ancestor, in a holder at its old parent's frame.
  const rigidOf = (o: Object3D): Object3D => {
    let p = o.parent;
    while (p && p !== root && !moving.has(p)) p = p.parent;
    return p ?? root;
  };
  const homes = [...moving].map((o) => {
    const at = rigidOf(o);
    const frame = new Matrix4().copy(at.matrixWorld).invert();
    if (o.parent) frame.multiply(o.parent.matrixWorld);
    return { o, at, frame };
  });
  for (const h of homes) h.o.removeFromParent();

  for (const r of [root, ...moving]) {
    const parent = r.parent;
    const local = r.matrix.clone();
    r.removeFromParent();
    r.position.set(0, 0, 0);
    r.quaternion.identity();
    r.scale.set(1, 1, 1);
    r.updateMatrix();
    const merged = LDrawUtils.mergeObject(r);
    r.clear();
    for (const c of [...merged.children]) r.add(c);
    local.decompose(r.position, r.quaternion, r.scale);
    r.updateMatrix();
    parent?.add(r);
  }

  for (const h of homes) {
    const holder = new Group();
    holder.name = `${h.o.name}#frame`;
    h.frame.decompose(holder.position, holder.quaternion, holder.scale);
    holder.add(h.o);
    h.at.add(holder);
  }
  root.updateMatrixWorld(true);
}
