import { useEffect, useRef, useState } from 'preact/hooks';
import { ctl, store } from '../runtime';
import { guardBands } from './TelemetryStrip';
import type { SceneHandle } from './scene/mule3d';

type Load = 'loading' | 'ready' | 'failed';

/**
 * Drive's camera monitor (Demo only): the stand-in MULE on its floor, drawn by three.js, which is
 * loaded here on demand so it never enters the main bundle. Drag orbits; Chase returns behind.
 * The scene reads the simulator directly (ctl.scene), so it shows the truth, not the telemetry.
 */
export function MuleScene() {
  const gl = useRef<HTMLDivElement>(null);
  const handle = useRef<SceneHandle | null>(null);
  const [load, setLoad] = useState<Load>('loading');
  const [mode, setMode] = useState<'chase' | 'orbit'>('chase');

  useEffect(() => {
    let gone = false;
    const fail = () => !gone && setLoad('failed');
    import('./scene/mule3d').then(({ mountScene }) => {
      if (gone || !gl.current) return;
      const h = mountScene(gl.current, {
        source: () => ctl.scene.value,
        guard: () => guardBands(store.config.value),
        base: import.meta.env.BASE_URL,
        onMode: (m) => !gone && setMode(m),
      });
      handle.current = h;
      h.model.then(() => !gone && setLoad('ready'), fail);
    }, fail);
    return () => {
      gone = true;
      handle.current?.dispose();
      handle.current = null;
    };
  }, []);

  return (
    <section
      class="scene"
      aria-label="Robot view: the stand-in model, live from the simulator"
      data-testid="mule-scene"
      data-load={load}
    >
      <div class="scene-gl" ref={gl} data-testid="scene-gl" />
      <button
        type="button"
        class="scene-chase"
        aria-pressed={mode === 'chase'}
        onClick={() => handle.current?.chase()}
        data-testid="scene-chase"
      >
        Chase
      </button>
      <p class={`scene-note ${load === 'failed' ? 'is-error' : ''}`} role="status">
        {load === 'failed'
          ? 'The model did not load. Lanes still work.'
          : load === 'loading'
            ? 'Loading the model'
            : 'stand-in model'}
      </p>
    </section>
  );
}
