/**
 * Every event a hook sends to the server goes through `push` (core/push.ts),
 * which sends only the events the component's `events` list asks for (#45).
 * These checks read the sources, so that a new push site cannot bypass that
 * list by calling LiveView itself:
 *
 * - only core/push.ts calls `pushEvent` or `pushEventTo`;
 * - `request`, its unfiltered sibling for the pushes an application asks for
 *   through the exported `EventDispatcher`, is used by that dispatcher only,
 *   and nothing in the library calls those dispatcher methods;
 * - `pushAnswer`, which pushes an answer the application asked for whatever
 *   the events list says, is used for the leaves of a cluster only (#178).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../js');

/** Every TypeScript source under assets/js, as [path relative to it, code without comments]. */
function sources(dir = ROOT): [string, string][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): [string, string][] => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    if (!entry.name.endsWith('.ts')) return [];
    const code = readFileSync(path, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    return [[relative(ROOT, path), code]];
  });
}

/** The files whose code matches `pattern`. */
function filesMatching(pattern: RegExp): string[] {
  return sources()
    .filter(([, code]) => pattern.test(code))
    .map(([path]) => path)
    .sort();
}

describe('every push goes through the events list of its component (#45)', () => {
  it('finds the sources', () => {
    expect(sources().length).toBeGreaterThan(40);
  });

  it('only core/push.ts calls pushEvent or pushEventTo', () => {
    expect(filesMatching(/\.pushEvent(To)?\s*\(/)).toEqual(['maplibrex/core/push.ts']);
  });

  it('only the exported EventDispatcher sends unfiltered requests', () => {
    expect(filesMatching(/\brequest\s*\(/)).toEqual(['maplibrex/core/event-dispatcher.ts', 'maplibrex/core/push.ts']);
  });

  it('only the leaves of a cluster, which the application asks for, are pushed whatever the events list says (#178)', () => {
    expect(filesMatching(/\bpushAnswer\s*\(/)).toEqual(['maplibrex/core/layer-clusters.ts', 'maplibrex/core/push.ts']);
  });

  it('nothing in the library sends an application push through the dispatcher', () => {
    expect(filesMatching(/\.pushToLiveViewTarget\s*\(/)).toEqual([]);
    // A reply callback makes `pushToLiveView` a request; the map's own pushes have none.
    expect(filesMatching(/\.pushToLiveView\s*\([^)]*,[^)]*,/)).toEqual([]);
  });
});
