import { useRef, useState } from 'preact/hooks';
import { clockText } from '../../core/app/auto';
import { macroMs, MAX_NAME, shareFileName, type Macro } from '../../core/app/macro';
import { IconRecord, MarkMacro } from '../icons';
import { ctl, ready, store, tab } from '../runtime';
import { shareFile } from '../shareFile';

/**
 * 04-APP §5.4 Macros, under the behaviours on the same spine: Record (then drive as usual; the
 * banner's Save ends it), Import, and one ruled row per saved macro with Play under the thumb,
 * its length and step counts, Precise, Share, Rename and Delete.
 */
export function Macros() {
  const run = store.macroRun.value;
  const list = store.macros.value;
  const idle = run.mode === 'idle';
  const canStart = ready.value && !store.behaviour.value.name && idle;
  const [importing, setImporting] = useState(false);

  const record = () => {
    if (ctl.startRecording()) tab.value = 'drive';
  };

  return (
    <section class="macros" aria-labelledby="macros-title" data-testid="macros">
      <div class="macros-head">
        <span class="auto-mark" aria-hidden="true">
          <MarkMacro size={32} />
        </span>
        <h2 id="macros-title" class="auto-name">
          Macros
        </h2>
        <button
          type="button"
          class="auto-start macro-record"
          disabled={!canStart}
          onClick={record}
          data-testid="macro-record"
        >
          <IconRecord size={18} />
          {run.mode === 'recording' ? 'Recording' : 'Record'}
        </button>
        <div class="auto-body">
          <p class="auto-explain">
            Record what you drive, lift and grab. Play it back as you did it, or as precise moves.
          </p>
          <button
            type="button"
            class="macro-link"
            aria-expanded={importing}
            aria-controls="macro-import"
            onClick={() => setImporting(!importing)}
            data-testid="macro-import-open"
          >
            {importing ? 'Close import' : 'Import a shared macro'}
          </button>
          {importing && <ImportPanel onDone={() => setImporting(false)} />}
        </div>
      </div>
      {list.length === 0 ? (
        <p class="macros-empty" data-testid="macros-empty">
          No macros yet. Tap Record, drive on the Drive screen, then Save on the banner.
        </p>
      ) : (
        <ul class="auto-rows">
          {list.map((m) => (
            <MacroRow key={m.id} m={m} canStart={canStart} />
          ))}
        </ul>
      )}
    </section>
  );
}

function MacroRow({ m, canStart }: { m: Macro; canStart: boolean }) {
  const run = store.macroRun.value;
  const playing = run.mode === 'playing' && run.id === m.id;
  const [renaming, setRenaming] = useState(false);
  const id = `macro-${m.id}`;
  const moves = m.precise.length;

  return (
    <li class={`auto-row macro-row${playing ? ' is-running' : ''}`} data-testid="macro-row">
      <span class="auto-mark macro-tick" aria-hidden="true" />
      {renaming ? (
        <RenameForm m={m} onDone={() => setRenaming(false)} />
      ) : (
        <h3 id={`${id}-name`} class="auto-name macro-name">
          {m.name}
        </h3>
      )}
      <button
        type="button"
        class="auto-start"
        disabled={!canStart || !m.steps.length}
        aria-describedby={`${id}-name ${id}-meta`}
        onClick={() => ctl.playMacro(m.id)}
        data-testid="macro-play"
      >
        {playing && !(run.mode === 'playing' && run.precise) ? 'Playing' : 'Play'}
      </button>
      <div class="auto-body">
        <p class="auto-last macro-meta" id={`${id}-meta`}>
          {playing ? (
            <span class="auto-res is-run">
              {run.mode === 'playing' && run.precise
                ? `playing precisely, step ${run.step + 1} of ${run.of}`
                : 'playing as recorded'}
            </span>
          ) : (
            <>
              <span class="num">{clockText(macroMs(m))}</span> ·{' '}
              <span class="num">{m.steps.length}</span> {m.steps.length === 1 ? 'step' : 'steps'} ·{' '}
              {moves ? (
                <>
                  <span class="num">{moves}</span> precise {moves === 1 ? 'move' : 'moves'}
                </>
              ) : (
                'no precise form'
              )}
            </>
          )}
        </p>
        <div class="macro-tools">
          <button
            type="button"
            class="macro-link"
            disabled={!canStart || !moves}
            aria-describedby={`${id}-name`}
            onClick={() => ctl.playMacro(m.id, true)}
            data-testid="macro-precise"
          >
            Play precisely
          </button>
          <button
            type="button"
            class="macro-link"
            aria-describedby={`${id}-name`}
            onClick={() => void share(m)}
            data-testid="macro-share"
          >
            Share
          </button>
          <button
            type="button"
            class="macro-link"
            disabled={playing}
            aria-describedby={`${id}-name`}
            onClick={() => setRenaming(true)}
            data-testid="macro-rename"
          >
            Rename
          </button>
          <button
            type="button"
            class="macro-link"
            disabled={playing}
            aria-describedby={`${id}-name`}
            onClick={() => ctl.deleteMacro(m.id)}
            data-testid="macro-delete"
          >
            Delete
          </button>
        </div>
      </div>
    </li>
  );
}

function RenameForm({ m, onDone }: { m: Macro; onDone: () => void }) {
  const [name, setName] = useState(m.name);
  const [bad, setBad] = useState(false);
  const save = (e: Event) => {
    e.preventDefault();
    if (ctl.renameMacro(m.id, name)) onDone();
    else setBad(true);
  };
  return (
    <form class="macro-rename" onSubmit={save}>
      <label class="sr-only" for={`rename-${m.id}`}>
        New name for {m.name}
      </label>
      <input
        id={`rename-${m.id}`}
        class="macro-input"
        value={name}
        maxLength={MAX_NAME}
        autoFocus
        aria-invalid={bad}
        onInput={(e) => {
          setName(e.currentTarget.value);
          setBad(false);
        }}
        onKeyDown={(e) => e.key === 'Escape' && onDone()}
        data-testid="macro-rename-input"
      />
      <button type="submit" class="macro-link is-ink" data-testid="macro-rename-save">
        Save
      </button>
      <button type="button" class="macro-link" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}

function ImportPanel({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const add = (json: string) => {
    const r = ctl.importMacro(json);
    if (r.ok) onDone();
    else setWhy(r.reason);
  };
  return (
    <div class="macro-import" id="macro-import">
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        class="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={async (e) => {
          const f = e.currentTarget.files?.[0];
          if (f) add(await f.text());
          e.currentTarget.value = '';
        }}
        data-testid="macro-import-file"
      />
      <button type="button" class="macro-link is-ink" onClick={() => file.current?.click()}>
        Choose a .json file
      </button>
      <label class="macro-paste-label" for="macro-paste">
        or paste it here
      </label>
      <textarea
        id="macro-paste"
        class="macro-input macro-paste"
        rows={3}
        spellcheck={false}
        value={text}
        aria-invalid={!!why}
        aria-describedby="macro-import-why"
        onInput={(e) => {
          setText(e.currentTarget.value);
          setWhy(null);
        }}
        data-testid="macro-paste"
      />
      <div class="macro-import-foot">
        <p class="auto-last" id="macro-import-why" data-testid="macro-import-why">
          {why ? <span class="auto-res is-warn">Not added: {why}.</span> : null}
        </p>
        <button
          type="button"
          class="auto-start"
          disabled={!text.trim()}
          onClick={() => add(text)}
          data-testid="macro-import-add"
        >
          Add
        </button>
      </div>
    </div>
  );
}

/** The phone's share sheet with the .json file where it can; otherwise download it and copy it. */
async function share(m: Macro): Promise<void> {
  const json = ctl.macroJson(m.id);
  if (json)
    await shareFile(shareFileName(m), json, 'application/json', { title: m.name, copy: true });
}
