import { describe, expect, it, vi } from 'vitest';
import { LineSplitter } from '../src/core/protocol/lineSplitter';

const enc = new TextEncoder();

function splitter(max?: number) {
  const lines: string[] = [];
  const s = new LineSplitter((l) => lines.push(l), max);
  const push = (...chunks: string[]) => chunks.forEach((c) => s.push(enc.encode(c)));
  return { s, lines, push };
}

describe('lineSplitter', () => {
  it('emits one complete line', () => {
    const { lines, push } = splitter();
    push('E READY\n');
    expect(lines).toEqual(['E READY']);
  });

  it('joins a line split across chunks', () => {
    const { lines, push } = splitter();
    push('T t=1', '0 m=MA', 'N\n');
    expect(lines).toEqual(['T t=10 m=MAN']);
  });

  it('splits several lines in one chunk and keeps the tail', () => {
    const { lines, push } = splitter();
    push('K hz=10\nE ZEROED\nT t=');
    expect(lines).toEqual(['K hz=10', 'E ZEROED']);
    push('5\n');
    expect(lines).toEqual(['K hz=10', 'E ZEROED', 'T t=5']);
  });

  it('strips CR (CRLF and a CR split from its LF) and skips empty lines', () => {
    const { lines, push } = splitter();
    push('I proto=1\r\n', '\r\n', 'E READY\r', '\n\n');
    expect(lines).toEqual(['I proto=1', 'E READY']);
  });

  it('a newline at a chunk boundary', () => {
    const { lines, push } = splitter();
    push('E A', '\n', 'E B\n');
    expect(lines).toEqual(['E A', 'E B']);
  });

  it('drops an overlong tail with a warning, then resyncs at the next newline', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { lines, push } = splitter(16);
    push('x'.repeat(17));
    expect(warn).toHaveBeenCalledOnce();
    push('yyy\nE OK\n');
    expect(lines).toEqual(['E OK']);
    warn.mockRestore();
  });

  it('caps the tail at 4 KB by default', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { lines, push } = splitter();
    push('x'.repeat(4096));
    expect(warn).not.toHaveBeenCalled();
    push('x');
    expect(warn).toHaveBeenCalledOnce();
    push('\nE OK\n');
    expect(lines).toEqual(['E OK']);
    warn.mockRestore();
  });

  it('reset() forgets a partial line', () => {
    const { s, lines, push } = splitter();
    push('T t=1');
    s.reset();
    push('E READY\n');
    expect(lines).toEqual(['E READY']);
  });
});
