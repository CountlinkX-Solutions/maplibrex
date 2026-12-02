/**
 * The state MaplibreX keeps for a map, shared by every copy of its code on
 * the page (#121). The `maplibrex` bundle and `maplibrex/draw` are two built
 * files, each with its own copy of the modules both use: an application
 * bundle that imports both includes both copies. The map hook, in the
 * bundle, changes the style; the draw hook, in `maplibrex/draw`, waits for
 * those changes and claims the canvas cursor the bundle's layers claim too.
 * So, as the registry of maps does since 0.4.1 (shared-registry.test.ts),
 * these keep their state on `globalThis`, and every copy finds it there:
 *
 * - the style changes in progress, and what runs before and after them
 *   (core/style-change.ts);
 * - the cursor claims on each canvas (core/canvas-cursor.ts);
 * - whether debug output is on (core/logger.ts).
 *
 * Each module is imported twice here, the second time as another instance
 * (a query string makes it one), as a second built file would hold it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as styleChange from '../js/maplibrex/core/style-change';
import * as cursor from '../js/maplibrex/core/canvas-cursor';
import * as logger from '../js/maplibrex/core/logger';
import { FakeMap } from './mocks/maplibre-gl';

type StyleChange = typeof styleChange;
type Cursor = typeof cursor;
type Logger = typeof logger;

/** The second copy of each module. */
const other = {
  styleChange: () => import('../js/maplibrex/core/style-change?copy=draw') as Promise<StyleChange>,
  cursor: () => import('../js/maplibrex/core/canvas-cursor?copy=draw') as Promise<Cursor>,
  logger: () => import('../js/maplibrex/core/logger?copy=draw') as Promise<Logger>
};

const DARK_URL = 'https://tiles.example.com/dark.json';
const DARK = { version: 8, sources: {}, layers: [{ id: 'water', type: 'background' }] };

afterEach(() => {
  logger.resetDebug();
  vi.restoreAllMocks();
});

describe('style changes are one for the page, whichever copy waits for them', () => {
  it('the copies are two instances of the module', async () => {
    expect(await other.styleChange()).not.toBe(styleChange);
  });

  it('what one copy runs before a style change runs before a change the other makes', async () => {
    const copy = await other.styleChange();
    const map = new FakeMap();
    const prepared = vi.fn();
    copy.beforeStyleChanges(map as never, prepared);

    styleChange.changeStyle(map as never, DARK_URL);

    expect(prepared).toHaveBeenCalledTimes(1);
  });

  it('what one copy follows each style change with follows a change the other makes', async () => {
    const copy = await other.styleChange();
    const map = new FakeMap();
    const follower = vi.fn();
    copy.followStyleChanges(map as never, follower);

    styleChange.changeStyle(map as never, DARK_URL);

    expect(follower).toHaveBeenCalledTimes(1);
  });

  it('one copy waits for a change the other has in progress, until it settles', async () => {
    const copy = await other.styleChange();
    const map = new FakeMap();
    styleChange.changeStyle(map as never, DARK_URL);

    const settled = vi.fn();
    expect(copy.afterStyleChange(map as never, settled, false)).toBeTypeOf('function');
    expect(settled).not.toHaveBeenCalled();

    map.respondToStyleRequest(DARK);

    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('one copy waits for a change the map hook of the other announces', async () => {
    const copy = await other.styleChange();
    const map = new FakeMap();
    styleChange.announceStyleChanges(map as never, () => true);

    const settled = vi.fn();
    expect(copy.afterStyleChange(map as never, settled, true)).toBeTypeOf('function');
    styleChange.changeStyle(map as never, DARK_URL);
    map.respondToStyleRequest(DARK);

    expect(settled).toHaveBeenCalledTimes(1);
  });
});

describe('the cursor claims on a canvas are one set, whichever copy claims', () => {
  it('a claim one copy releases leaves the claim the other holds', async () => {
    const copy = await other.cursor();
    const canvas = document.createElement('canvas');
    const layer = {};
    const drawing = {};

    cursor.claimCursor(canvas, layer, 'pointer');
    copy.claimCursor(canvas, drawing, 'crosshair');
    cursor.releaseCursor(layer);

    expect(canvas.style.cursor).toBe('crosshair');

    copy.releaseCursor(drawing);
    expect(canvas.style.cursor).toBe('');
  });

  it('and the other way round', async () => {
    const copy = await other.cursor();
    const canvas = document.createElement('canvas');
    const layer = {};
    const drawing = {};

    copy.claimCursor(canvas, drawing, 'crosshair');
    cursor.claimCursor(canvas, layer, 'pointer');
    copy.releaseCursor(drawing);

    expect(canvas.style.cursor).toBe('pointer');

    cursor.releaseCursor(layer);
    expect(canvas.style.cursor).toBe('');
  });
});

describe('debug output is on or off for the page, whichever copy logs', () => {
  it('a map asking for debug output through one copy turns it on in the other', async () => {
    const copy = await other.logger();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const map = {};

    logger.requestDebug(map, true);
    copy.logger.debug('[MaplibreX] on');
    logger.requestDebug(map, false);
    copy.logger.debug('[MaplibreX] off');

    expect(log.mock.calls).toEqual([['[MaplibreX] on']]);
  });

  it('setDebug through one copy applies to the other', async () => {
    const copy = await other.logger();
    logger.setDebug(true);
    expect(copy.isDebug()).toBe(true);
    copy.setDebug(false);
    expect(logger.isDebug()).toBe(false);
  });
});
