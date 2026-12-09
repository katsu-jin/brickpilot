import type { Profile } from './types';

/**
 * The add-a-build kit's app profile (04-APP §12, docs/builds/TEMPLATE.md). Copied by
 * `python tools/new_build.py <name> --profile`, with TEMPLATE replaced by the build's name.
 *
 * You don't need one on day one: a build with no profile gets Generic (Control · Sensors ·
 * Console, buttons from its `caps`). Add a profile when the build wants its own screens:
 *   1. Pick the tabs (MULE's screens need odometry and behaviours; most builds start with
 *      'drive' · 'sensors' · 'console').
 *   2. Register it in `index.ts`: `const BY_BUILD = { MULE, TEMPLATE };` keyed by the `build`
 *      the hub sends in its `I` line.
 *   3. Add a test in `app/tests/profiles.test.ts` and an e2e spec for any new screen.
 */
export const TEMPLATE: Profile = {
  id: 'TEMPLATE',
  tabs: ['drive', 'sensors', 'console'],
  labels: { drive: 'Control' },
  control: 'generic',
};
