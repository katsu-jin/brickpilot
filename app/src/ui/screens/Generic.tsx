import { encode } from '../../core/protocol/codec';
import { capGroups, knownCap, type CapGroup } from '../profiles/generic';
import { ctl, ready, store } from '../runtime';
import { DriveControl } from '../widgets/DriveControl';
import { Row } from './Sensors';

/**
 * The Generic profile's Control tab (04-APP §12): any build without a profile of its own. One
 * ruled line per cap with the commands it allows (each button prints the SP1 line it sends), the
 * caps the hub announced, every telemetry key live, and the stick in the thumb zone if it drives.
 */
export function Generic() {
  const id = store.identity.value;
  const caps = id?.caps ?? [];
  const drives = caps.includes('drive');
  return (
    <main class={`generic ${drives ? 'has-stick' : ''}`} aria-label="Control">
      <div class="generic-sheet" tabIndex={0} aria-label="Commands and telemetry">
        <p class="status-line" data-testid="generic-build">
          <span class="status-mode">{id?.build || 'Unnamed build'}</span>
          {id?.ver && <span class="num">{id.ver}</span>}
          <span>Generic profile</span>
        </p>
        <div class="sheet-rows">
          {capGroups(caps).map((g) => (
            <Commands key={g.cap} group={g} />
          ))}
          <Row label="Caps">
            {caps.length ? (
              <ul class="cap-list" data-testid="generic-caps">
                {caps.map((c) => (
                  <li key={c}>
                    {c}
                    {!knownCap(c) && <small> (no controls)</small>}
                  </li>
                ))}
              </ul>
            ) : (
              <p class="absent">The hub announced no caps</p>
            )}
          </Row>
          <Raw />
        </div>
      </div>
      {drives && (
        <div class="generic-stick">
          <Live />
          <DriveControl views={false} />
        </div>
      )}
    </main>
  );
}

function Commands({ group }: { group: CapGroup & { present: boolean } }) {
  if (!group.present)
    return (
      <Row label={group.label}>
        <p class="absent">No {group.cap} on this build</p>
      </Row>
    );
  const on = ready.value;
  return (
    <Row label={group.label}>
      <div class="cmd-seg" role="group" aria-label={group.label}>
        {group.buttons.map((b) => {
          const line = encode(b.cmd).trim();
          return (
            <button
              key={b.id}
              type="button"
              disabled={!on}
              onClick={() => ctl.command(b.cmd)}
              data-testid={`cmd-${b.id}`}
            >
              {b.label}
              <small>{line}</small>
            </button>
          );
        })}
      </div>
    </Row>
  );
}

/** The latest `T` line over the stick, so its keys stay in sight while driving. */
function Live() {
  const t = store.telemetry.value;
  return (
    <p class="generic-live" data-testid="generic-live" aria-hidden="true">
      {t ? t.raw.replace(/^T /, '') : <span class="absent">Waiting for the first T line</span>}
    </p>
  );
}

function Raw() {
  const t = store.telemetry.value;
  return (
    <Row label="Raw">
      {t ? (
        <dl class="raw" data-testid="generic-raw">
          {Object.entries(t.kv).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p class="absent">Waiting for the first T line</p>
      )}
    </Row>
  );
}
