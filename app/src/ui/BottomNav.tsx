import type { JSX } from 'preact';
import { IconAuto, IconLog, IconMap, IconStick, IconTrace } from './icons';
import { profile, tab, type Tab } from './runtime';

const TABS: { id: Tab; label: string; icon: () => JSX.Element }[] = [
  { id: 'drive', label: 'Drive', icon: () => <IconStick size={22} /> },
  { id: 'sensors', label: 'Sensors', icon: () => <IconTrace size={22} /> },
  { id: 'map', label: 'Map', icon: () => <IconMap size={22} /> },
  { id: 'auto', label: 'Auto', icon: () => <IconAuto size={22} /> },
  { id: 'console', label: 'Console', icon: () => <IconLog size={22} /> },
];

/** Bottom bar in portrait, left rail in short landscape. */
export function BottomNav() {
  const cur = tab.value;
  const p = profile.value;
  return (
    <nav class="tabs" aria-label="Screens">
      {TABS.filter((t) => p.tabs.includes(t.id)).map((t) => (
        <button
          key={t.id}
          type="button"
          class="tab"
          aria-current={cur === t.id ? 'page' : undefined}
          onClick={() => (tab.value = t.id)}
          data-testid={`tab-${t.id}`}
        >
          {t.icon()}
          <span>{p.labels?.[t.id] ?? t.label}</span>
        </button>
      ))}
    </nav>
  );
}
