// Build profiles (04-APP §12). Register a new build's profile here (T8.4's template shows how).
import { GENERIC } from './generic';
import { MULE } from './mule';
import type { Profile } from './types';

export type { Profile, Tab } from './types';

const BY_BUILD: Record<string, Profile> = { MULE };

/**
 * The profile for the hub's `build`. Before the first `I` line there is no build: MULE, so the
 * start screen and Demo stay as they are. An unknown or empty build gets Generic.
 */
export function profileFor(build: string | undefined): Profile {
  if (build === undefined) return MULE;
  return BY_BUILD[build] ?? GENERIC;
}
