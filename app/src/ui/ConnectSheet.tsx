import { useEffect, useRef } from 'preact/hooks';
import type { ComponentChildren, JSX } from 'preact';
import { APP_MAX_PROTO } from '../core/link/session';
import type { Platform } from '../core/platform/capability';
import { ctl, platform, sheetOpen, store } from './runtime';
import { IconBluetooth, IconClose } from './icons';

const GUIDE: Record<Exclude<Platform, 'ok'>, { title: string; body: string }> = {
  android: {
    title: 'Open this page in Chrome',
    body: 'This browser has no Web Bluetooth. Chrome on Android does: copy the link and open it there.',
  },
  ios: {
    title: 'iPhone needs a Bluetooth browser',
    body: 'Safari and Chrome on iOS can’t reach the hub. Open this link in Bluefy (free on the App Store), or turn on the WebBLE extension in Safari.',
  },
  desktop: {
    title: 'Use Chrome or Edge',
    body: 'Firefox and Safari have no Web Bluetooth. Open this page in Chrome or Edge on this computer.',
  },
  iframe: {
    title: 'Open the hosted link',
    body: 'Bluetooth is blocked inside embedded previews. Open the app in its own browser tab to connect.',
  },
};

export function ConnectSheet() {
  const ref = useRef<HTMLDialogElement>(null);
  const open = sheetOpen.value;
  const link = store.link.value;

  // Ready closes the sheet; a dead link opens it again.
  useEffect(() => {
    if (link === 'ready') sheetOpen.value = false;
    if (link === 'gave_up' || link === 'incompatible' || link === 'no_reply')
      sheetOpen.value = true;
  }, [link]);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // Non-modal on purpose: the top bar's E-STOP must stay reachable while the sheet is up.
    if (open && !d.open) {
      d.show();
      d.focus(); // the sheet itself, not its first button
    }
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      class="sheet"
      tabIndex={-1}
      aria-labelledby="sheet-title"
      onClose={() => (sheetOpen.value = false)}
    >
      <div class="sheet-grip" aria-hidden="true" />
      <button
        type="button"
        class="icon-btn sheet-close"
        aria-label="Close"
        onClick={() => (sheetOpen.value = false)}
      >
        <IconClose />
      </button>
      <SheetBody />
    </dialog>
  );
}

function SheetBody(): JSX.Element {
  const link = store.link.value;
  const demo = ctl.kind.value === 'demo';
  const id = store.identity.value;
  const r = store.reconnect.value;
  const err = ctl.session?.lastError?.message;

  if (platform !== 'ok' && !demo && (link === 'idle' || link === 'error')) {
    const g = GUIDE[platform];
    return (
      <Body title={g.title} testid="platform-guide">
        <p>{g.body}</p>
        <DemoButton primary />
      </Body>
    );
  }

  switch (link) {
    case 'idle':
    case 'error':
      return (
        <Body title="Connect to your robot">
          <p>
            Turn the hub on, then pick <strong>MULE</strong> in the Bluetooth list.
          </p>
          {link === 'error' && err && <p class="err">Couldn’t connect: {err}</p>}
          <button type="button" class="btn btn-primary" onClick={() => void ctl.connectBle()}>
            <IconBluetooth />
            Connect MULE
          </button>
          <DemoButton />
        </Body>
      );
    case 'connecting':
    case 'starting':
    case 'handshaking':
      return (
        <Body title={demo ? 'Starting Demo' : 'Connecting'}>
          <Waiting
            text={
              link === 'connecting'
                ? demo
                  ? 'Waking the simulated MULE…'
                  : 'Pick your hub in the list.'
                : link === 'starting'
                  ? 'Starting the hub program…'
                  : 'Talking to MULE…'
            }
          />
        </Body>
      );
    case 'not_running':
      return (
        <Body title="Hub connected, program stopped">
          <p class="hint">
            Upload <code>hub/dist/mule.py</code> with Pybricks Code first.
          </p>
          <button type="button" class="btn btn-primary" onClick={() => void ctl.startProgram()}>
            Start program (slot {store.settings.value.slot})
          </button>
          <Disconnect />
        </Body>
      );
    case 'no_reply':
      return (
        <Body title="No reply">
          <p>The hub is connected but didn’t answer. Is the MULE program running?</p>
          <button type="button" class="btn btn-primary" onClick={() => ctl.session?.refresh()}>
            Ask again
          </button>
          <Disconnect />
        </Body>
      );
    case 'incompatible':
      return (
        <Body title="Update needed">
          <p>
            The hub speaks protocol {id?.proto ?? '?'}; this app supports {APP_MAX_PROTO}. Update
            the app or the hub program so they match.
          </p>
          <Disconnect />
        </Body>
      );
    case 'lost':
      return (
        <Body title="Link lost">
          <Waiting text={`Reconnecting (${r.n}/${r.of}). Motion controls are off.`} />
          <Disconnect />
        </Body>
      );
    case 'gave_up':
      return (
        <Body title="Couldn’t reach MULE">
          <p>Check the hub is on and in range, then reconnect.</p>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => void (demo ? ctl.startDemo() : ctl.connectBle())}
          >
            Reconnect
          </button>
          <Disconnect />
        </Body>
      );
    case 'ready':
      return (
        <Body title={`${id?.name ?? 'MULE'} is ready`}>
          <dl class="facts">
            <dt>Link</dt>
            <dd>{demo ? 'Demo (simulated robot)' : 'Bluetooth'}</dd>
            {id?.ver && (
              <>
                <dt>Program</dt>
                <dd>
                  {id.build} {id.ver}
                </dd>
              </>
            )}
          </dl>
          <Disconnect />
        </Body>
      );
  }
}

function Body(props: { title: string; testid?: string; children: ComponentChildren }) {
  return (
    <div class="sheet-body" data-testid={props.testid}>
      <h2 id="sheet-title">{props.title}</h2>
      {props.children}
    </div>
  );
}

function Waiting({ text }: { text: string }) {
  return (
    <p class="waiting" role="status">
      <span class="spinner" aria-hidden="true" />
      {text}
    </p>
  );
}

function DemoButton({ primary = false }: { primary?: boolean }) {
  return (
    <button
      type="button"
      class={`btn ${primary ? 'btn-primary' : 'btn-quiet'}`}
      onClick={() => void ctl.startDemo()}
    >
      Try Demo mode
    </button>
  );
}

function Disconnect() {
  return (
    <button type="button" class="btn btn-quiet" onClick={() => void ctl.disconnect()}>
      Disconnect
    </button>
  );
}
