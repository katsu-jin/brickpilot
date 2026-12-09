import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Golden rule 5: src/core/ stays framework-free. @preact/signals-core is allowed: it has no
// framework code (the store's signals, 04-APP §4.6).
const CORE = join(import.meta.dirname, '..', 'src', 'core');
const FORBIDDEN =
  /from\s+['"](preact|react|@preact\/(?!signals-core['"])[^'"]+|[^'"]*\/ui\/[^'"]*)['"]/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe('src/core purity', () => {
  it('has no framework or UI imports', () => {
    const offenders = sourceFiles(CORE).filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('the guard regex catches framework imports', () => {
    expect(FORBIDDEN.test(`import { h } from 'preact';`)).toBe(true);
    expect(FORBIDDEN.test(`import { signal } from '@preact/signals';`)).toBe(true);
    expect(FORBIDDEN.test(`import { App } from '../ui/App';`)).toBe(true);
    expect(FORBIDDEN.test(`import { x } from './codec';`)).toBe(false);
    expect(FORBIDDEN.test(`import { signal } from '@preact/signals-core';`)).toBe(false);
  });
});
