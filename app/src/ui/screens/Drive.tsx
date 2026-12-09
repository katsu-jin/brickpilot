import { show3d } from '../runtime';
import { DriveControl } from '../widgets/DriveControl';
import { LiftRail } from '../widgets/LiftRail';
import { MuleScene } from '../widgets/MuleScene';
import { TelemetryStrip } from '../widgets/TelemetryStrip';
import { ThumbCluster } from '../widgets/ThumbCluster';

/**
 * Default screen. Portrait: strip, the Top speed row, then the stick (or tilt pad) beside the lift
 * column (lift rail + claw). Landscape gamepad: stick under the left thumb, lanes and the speed +
 * tilt row in the middle, the lift column on the right edge under the right thumb.
 * Demo's 3D view (a camera monitor) swaps the lanes and the Top speed row for one readline and the
 * stand-in robot on its floor; the 3D | Lanes switch in the stick's foot brings them back.
 */
export function Drive() {
  const three = show3d.value;
  return (
    <main class={`drive ${three ? 'is-3d' : ''}`} aria-label="Drive">
      <TelemetryStrip compact={three} />
      {three ? <MuleScene /> : <ThumbCluster />}
      <DriveControl />
      <LiftRail />
    </main>
  );
}
