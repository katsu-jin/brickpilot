import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  clock,
  FILTERS,
  formatLog,
  kindOf,
  linkPanel,
  MAX_RAW,
  visible,
  type Filter,
} from '../../core/app/console';
import type { ConsoleLine } from '../../core/state/store';
import { IconCopy, MarkEvent, MarkIn, MarkNote, MarkOut, MarkVoid, IconTrace } from '../icons';
import { ctl, store } from '../runtime';

/** Stable keys by object identity: the ring drops old lines, so indices shift. */
const keys = new WeakMap<ConsoleLine, number>();
let nextKey = 0;
const keyOf = (l: ConsoleLine) => {
  let k = keys.get(l);
  if (k === undefined) keys.set(l, (k = nextKey++));
  return k;
};

const EMPTY: Record<Filter, string> = {
  all: 'Nothing logged yet. Connect to MULE or try Demo, and every line in and out lands here.',
  events: 'No events yet. Events such as E READY or E GUARD appear here in red.',
  telemetry: 'No telemetry yet. T lines arrive at the telemetry rate once the link is ready.',
  log: 'No log lines yet. The hub program writes them with a leading #.',
  sent: 'Nothing sent yet. Type a line below, like ?',
};

/** Console (04-APP §5.5): the robot's logbook. Newest line sits at the thumb, above the input. */
export function Console() {
  const [filter, setFilter] = useState<Filter>('all');
  const lines = store.consoleLines.value;
  const tel = filter === 'telemetry' ? store.telemetryLines.value : null;
  const rows = useMemo(() => visible(lines, tel ?? [], filter), [lines, tel, filter]);

  return (
    <main class="console" aria-label="Console" data-testid="console">
      <Filters filter={filter} setFilter={setFilter} rows={rows} />
      <Log rows={rows} filter={filter} />
      {filter !== 'telemetry' && <LiveRow />}
      <SendLine />
      <LinkBand />
    </main>
  );
}

function Filters(p: { filter: Filter; setFilter: (f: Filter) => void; rows: ConsoleLine[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatLog(p.rows));
      setCopied(`Copied ${p.rows.length}`);
    } catch {
      setCopied('Copy blocked');
    }
  };

  return (
    <div class="con-filters">
      <div class="con-filter-words" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            class="con-filter"
            aria-pressed={p.filter === f.id}
            onClick={() => p.setFilter(f.id)}
            data-testid={`filter-${f.id}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        class="con-copy"
        onClick={copy}
        disabled={p.rows.length === 0}
        data-testid="copy-log"
      >
        <IconCopy size={18} />
        <span aria-live="polite">{copied ?? 'Copy log'}</span>
      </button>
    </div>
  );
}

function Mark({ line }: { line: ConsoleLine }) {
  if (line.void) return <MarkVoid size={14} />;
  switch (kindOf(line)) {
    case 'sent':
      return <MarkOut size={14} />;
    case 'event':
      return <MarkEvent size={12} />;
    case 'log':
      return <MarkNote size={14} />;
    case 'telemetry':
      return <IconTrace size={14} />;
    default:
      return <MarkIn size={14} />;
  }
}

const SR_DIR: Record<string, string> = {
  sent: 'sent',
  event: 'event',
  log: 'log',
  telemetry: 'telemetry',
  reply: 'received',
};

function Row({ line }: { line: ConsoleLine }) {
  const kind = line.void ? 'void' : kindOf(line);
  return (
    <li class={`con-row k-${kind}`}>
      <time class="con-time">{clock(line.at)}</time>
      <span class="con-mark">
        <Mark line={line} />
        <span class="sr-only">{line.void ? 'not sent' : SR_DIR[kindOf(line)]}</span>
      </span>
      <span class="con-text">
        <span class="con-line">{line.text}</span>
        {line.n && line.n > 1 ? <span class="con-count"> ×{line.n}</span> : null}
        {line.void && <span class="con-why">Not sent: {line.void}</span>}
      </span>
    </li>
  );
}

function Log({ rows, filter }: { rows: ConsoleLine[]; filter: Filter }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  // column-reverse: scrollTop 0 is the newest line; scrolling up goes negative.
  const onScroll = () => setAway((ref.current?.scrollTop ?? 0) < -32);
  const latest = () => ref.current?.scrollTo({ top: 0, behavior: 'smooth' });
  const newestFirst = useMemo(() => rows.slice().reverse(), [rows]);

  return (
    <div class="con-log-wrap">
      <div
        class="con-log"
        ref={ref}
        onScroll={onScroll}
        tabIndex={0}
        role="log"
        aria-label="Lines to and from the hub"
        data-testid="console-log"
      >
        {rows.length === 0 ? (
          <p class="con-empty">{EMPTY[filter]}</p>
        ) : (
          <ol class="con-list" reversed>
            {newestFirst.map((l) => (
              <Row key={keyOf(l)} line={l} />
            ))}
          </ol>
        )}
      </div>
      {away && (
        <button type="button" class="con-latest" onClick={latest}>
          Jump to latest
        </button>
      )}
    </div>
  );
}

/** The newest T line, pinned under the log. Own component: it re-renders at the telemetry rate. */
function LiveRow() {
  const tel = store.telemetryLines.value;
  const last = tel[tel.length - 1];
  return (
    <div class="con-live" data-testid="console-live">
      <span class="con-time">Live</span>
      <span class="con-mark">
        <IconTrace size={14} />
      </span>
      <span class="con-text">
        {last ? (
          <span class="con-line">{last.text}</span>
        ) : (
          <span class="con-quiet">No telemetry yet</span>
        )}
      </span>
    </div>
  );
}

function SendLine() {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const over = text.trim().length > MAX_RAW;

  const submit = (e: Event) => {
    e.preventDefault();
    if (!text.trim()) return;
    const r = ctl.sendRaw(text);
    if (r.ok) {
      setText('');
      setError(null);
    } else setError(r.reason);
  };

  return (
    <form class="con-send" onSubmit={submit}>
      <label class="sr-only" for="con-input">
        SP1 line to send
      </label>
      <input
        id="con-input"
        class="con-input"
        value={text}
        onInput={(e) => {
          setText(e.currentTarget.value);
          setError(null);
        }}
        placeholder="SP1 line, like ?"
        autocomplete="off"
        autocapitalize="characters"
        spellcheck={false}
        enterkeyhint="send"
        aria-invalid={error || over ? true : undefined}
        aria-describedby="con-hint"
        data-testid="console-input"
      />
      <button type="submit" class="con-send-btn" disabled={!text.trim()}>
        Send
      </button>
      <p id="con-hint" class={`con-hint${error || over ? ' con-hint-bad' : ''}`} aria-live="polite">
        {error
          ? `Not sent: ${error}`
          : over
            ? `${text.trim().length} of ${MAX_RAW} characters: too long`
            : text
              ? `${text.trim().length} of ${MAX_RAW}`
              : ''}
      </p>
    </form>
  );
}

function LinkBand() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  void store.link.value; // re-render when the link changes state
  const s = ctl.session;
  const live = s && s.state !== 'idle';
  const v = linkPanel({
    stats: live ? s.queue.stats : null,
    maxPayload: live ? s.transport.maxPayload : null,
    identity: store.identity.value,
    firmware: (s?.transport as { firmware?: string } | undefined)?.firmware,
  });
  return (
    <section class="con-band" aria-label="Link" data-testid="link-panel">
      <dl class="con-stats">
        <Stat k="Writes/s" v={v.writesPerSec} />
        <Stat k="Latency" v={v.latency} />
        <Stat k="Drive drops" v={v.dropped} />
        <Stat k="Max payload" v={v.payload} />
      </dl>
      <dl class="con-about">
        <Stat k="Pybricks" v={v.firmware} />
        <Stat k="Program" v={v.program} />
        <Stat k="Protocol" v={v.proto} />
      </dl>
    </section>
  );
}

const Stat = ({ k, v }: { k: string; v: string }) => (
  <div>
    <dt>{k}</dt>
    <dd>{v}</dd>
  </div>
);
