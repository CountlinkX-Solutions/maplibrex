/**
 * Debug output (#21) is on while `window.__MAPLIBREX_DEBUG__` was true when
 * the bundle loaded, or while a map on the page asks for it with its
 * `debug` attribute; `setDebug()` (also `MapManager.setDebug()`) overrides
 * both. Warnings and errors are always logged.
 *
 * The window flag is read when the module loads, so these tests load a
 * fresh copy of it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

type Logger = typeof import('../js/maplibrex/core/logger');

async function loadLogger(flag?: boolean): Promise<Logger> {
  vi.resetModules();
  if (flag === undefined) delete window.__MAPLIBREX_DEBUG__;
  else window.__MAPLIBREX_DEBUG__ = flag;
  return import('../js/maplibrex/core/logger');
}

afterEach(() => {
  delete window.__MAPLIBREX_DEBUG__;
  vi.restoreAllMocks();
});

describe('debug output (#21)', () => {
  it('is off unless something asks for it, and logger.debug is then silent', async () => {
    const { isDebug, logger } = await loadLogger();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    logger.debug('[MaplibreX] hidden');

    expect(isDebug()).toBe(false);
    expect(log).not.toHaveBeenCalled();
  });

  it('is on while a map asks for it, and off once no map does', async () => {
    const { isDebug, logger, requestDebug } = await loadLogger();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const a = {};
    const b = {};

    requestDebug(a, true);
    requestDebug(b, true);
    logger.debug('[MaplibreX] shown');
    requestDebug(a, false);
    expect(isDebug()).toBe(true);
    requestDebug(b, false);

    expect(isDebug()).toBe(false);
    expect(log).toHaveBeenCalledWith('[MaplibreX] shown');
  });

  it('stays on with window.__MAPLIBREX_DEBUG__, whatever the maps ask', async () => {
    const { isDebug, requestDebug } = await loadLogger(true);
    const map = {};

    requestDebug(map, true);
    requestDebug(map, false);

    expect(isDebug()).toBe(true);
  });

  it('follows setDebug() over the window flag and the maps', async () => {
    const { isDebug, requestDebug, setDebug } = await loadLogger(true);
    const map = {};
    requestDebug(map, true);

    setDebug(false);
    expect(isDebug()).toBe(false);

    setDebug(true);
    requestDebug(map, false);
    expect(isDebug()).toBe(true);
  });
});
