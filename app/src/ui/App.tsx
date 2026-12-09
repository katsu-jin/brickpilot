import { useEffect } from 'preact/hooks';
import { BottomNav } from './BottomNav';
import { ctl, profile, sheetOpen, tab } from './runtime';
import { ConnectSheet } from './ConnectSheet';
import { Banners } from './EStop';
import { Auto } from './screens/Auto';
import { Drive } from './screens/Drive';
import { Generic } from './screens/Generic';
import { MapScreen } from './screens/Map';
import { Console } from './screens/Console';
import { Sensors } from './screens/Sensors';
import { Settings } from './screens/Settings';
import { Toasts } from './Toasts';
import { TopBar } from './TopBar';

export function App() {
  // Desktop shortcut: Space / Esc = E-STOP (04-APP §5.1). Esc inside the sheet only closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (sheetOpen.value) {
        if (e.key === 'Escape') sheetOpen.value = false;
        return;
      }
      if (e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        ctl.estop();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div class="app">
      <h1 class="sr-only">Brickpilot</h1>
      <TopBar />
      <Banners />
      <Screen />
      <BottomNav />
      <Toasts />
      <ConnectSheet />
    </div>
  );
}

function Screen() {
  switch (tab.value) {
    case 'sensors':
      return <Sensors />;
    case 'map':
      return <MapScreen />;
    case 'auto':
      return <Auto />;
    case 'console':
      return <Console />;
    case 'settings':
      return <Settings />;
    default:
      return profile.value.control === 'generic' ? <Generic /> : <Drive />;
  }
}
