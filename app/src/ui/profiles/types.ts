// A build profile (04-APP §12): which screens and controls the app shows for one `build`.

/** Screens (04-APP §5 bottom nav) plus Settings behind the gear. */
export type Tab = 'drive' | 'sensors' | 'map' | 'auto' | 'console' | 'settings';

export interface Profile {
  /** Profile name, e.g. `MULE` or `GENERIC`. */
  id: string;
  /** Bottom-nav screens, in order. Settings is always reachable from the gear. */
  tabs: readonly Tab[];
  /** Tab labels that differ from the defaults. */
  labels?: Partial<Record<Tab, string>>;
  /** What the first tab shows: MULE's Drive screen, or the Generic control screen. */
  control: 'mule' | 'generic';
}
