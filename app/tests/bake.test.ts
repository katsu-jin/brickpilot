// The 3D model's bake (ui/widgets/scene/bake.ts): one draw per material per rigid group, every
// vertex where it was, and the moving parts still move on their own pivots.
import {
  BoxGeometry,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type BufferGeometry,
  type Object3D,
} from 'three';
import { describe, expect, it } from 'vitest';
import { bakeRigid } from '../src/ui/widgets/scene/bake';

const red = new MeshBasicMaterial({ color: 0xff0000 });
const ink = new LineBasicMaterial({ color: 0x111111 });

/** One LDraw-like part: a group holding a box (non-indexed, as LDrawLoader makes) and its edges. */
function part(name: string, x: number, y = 0): Group {
  const g = new Group();
  g.name = name;
  g.position.set(x, y, 0);
  g.add(new Mesh(new BoxGeometry(2, 2, 2).toNonIndexed(), red));
  g.add(new LineSegments(new EdgesGeometry(new BoxGeometry(2, 2, 2)), ink));
  return g;
}

function draws(o: Object3D): number {
  let n = 0;
  o.traverse((c) => {
    if ((c as Mesh).isMesh || (c as LineSegments).isLineSegments) n++;
  });
  return n;
}

/** World-space positions of every drawn vertex, sorted, so two drawings of one shape compare. */
function worldVerts(o: Object3D): string[] {
  o.updateMatrixWorld(true);
  const out: string[] = [];
  const v = new Vector3();
  o.traverse((c) => {
    if (!(c as Mesh).isMesh && !(c as LineSegments).isLineSegments) return;
    const pos = ((c as Mesh).geometry as BufferGeometry).getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(c.matrixWorld);
      out.push(
        `${(c as Mesh).isMesh ? 'm' : 'l'}${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`,
      );
    }
  });
  return out.sort();
}

/** body (3 parts) > sub > arm.ldr (2 parts) > jaw.ldr (1 part); the arm sits raised and turned. */
function model() {
  const root = new Group();
  root.add(part('a.dat', 0), part('b.dat', 4), part('c.dat', 8));
  const sub = new Group();
  sub.position.set(1, 2, 3);
  sub.rotation.y = 0.5;
  root.add(sub);
  const arm = new Group();
  arm.name = 'arm.ldr';
  arm.position.set(0, 5, 0);
  arm.rotation.z = 0.3;
  arm.add(part('d.dat', 0), part('e.dat', 3));
  sub.add(arm);
  const jaw = part('jaw.ldr', 6, 1);
  jaw.rotation.x = -0.2;
  arm.add(jaw);
  return { root, arm, jaw };
}

describe('bakeRigid', () => {
  it('draws one batch per material per rigid group and leaves every vertex in place', () => {
    const { root, arm, jaw } = model();
    const before = worldVerts(root);
    expect(draws(root)).toBe(12);
    bakeRigid(root, [arm, jaw]);
    // body, arm, jaw: one mesh + one line batch each
    expect(draws(root)).toBe(6);
    expect(worldVerts(root)).toEqual(before);
  });

  it('keeps the movers as the same nodes, so turning one moves only its own parts', () => {
    const { root, arm, jaw } = model();
    bakeRigid(root, [arm, jaw]);
    expect(arm.parent).not.toBeNull();
    // the jaw hangs off the arm through a holder at its old parent's frame
    expect(jaw.parent?.parent).toBe(arm);
    let n = 0;
    root.traverse((o) => {
      if (o.name === 'arm.ldr') n++;
    });
    expect(n).toBe(1);

    const still = worldVerts(root);
    const turned = model();
    bakeRigid(turned.root, [turned.arm, turned.jaw]);
    turned.arm.rotation.z += 1;
    const moved = worldVerts(turned.root);
    // only the body's 3 parts stay put: 3 boxes × (36 mesh + 24 edge) vertices
    const same = moved.filter((v) => still.includes(v)).length;
    expect(same).toBe(3 * (36 + 24));
  });

  it('a mover nested in another keeps its own pivot after the outer one is baked', () => {
    const { root, arm, jaw } = model();
    root.updateMatrixWorld(true);
    const jawAt = jaw.getWorldPosition(new Vector3());
    bakeRigid(root, [jaw, arm]); // order given does not matter
    root.updateMatrixWorld(true);
    const after = jaw.getWorldPosition(new Vector3());
    expect(after.distanceTo(jawAt)).toBeLessThan(1e-9);
  });
});
