/**
 * Terra Draw draws the shapes of `<.draw>` (#121). It is an optional peer
 * dependency, with its MapLibre adapter: only an application that uses
 * `<.draw>` installs them, and MaplibreX imports them the first time a
 * `<.draw>` mounts, as it imports deck.gl for `<.deckgl_layer>`.
 *
 * An application that has not installed them gets an error that names the
 * packages to install.
 *
 * Terra Draw itself is not loaded: each package is a stand-in module, set
 * up before the loader is imported afresh for each test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class TerraDraw {}
class TerraDrawMapLibreGLAdapter {}

interface Installed {
  /** Whether terra-draw can be imported. */
  terraDraw?: boolean;
  /** Whether terra-draw-maplibre-gl-adapter can be imported. */
  adapter?: boolean;
}

/** How many times each package was imported (evaluated). */
let imports: Record<string, number>;

/** Stand in for the packages an application has installed, then import the loader afresh. */
async function install({ terraDraw = true, adapter = true }: Installed = {}) {
  vi.resetModules();
  vi.doMock('terra-draw', () => {
    imports['terra-draw'] += 1;
    if (!terraDraw) throw new Error('Failed to resolve module specifier "terra-draw"');
    return { TerraDraw };
  });
  vi.doMock('terra-draw-maplibre-gl-adapter', () => {
    imports['terra-draw-maplibre-gl-adapter'] += 1;
    if (!adapter) throw new Error('Failed to resolve module specifier "terra-draw-maplibre-gl-adapter"');
    return { TerraDrawMapLibreGLAdapter };
  });
  return import('../js/maplibrex/utils/terra-draw-lazy-loader');
}

/** What the error tells an application to install. */
const INSTALL = 'npm install terra-draw@^1.40.0 terra-draw-maplibre-gl-adapter@^1.5.0';

let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  imports = { 'terra-draw': 0, 'terra-draw-maplibre-gl-adapter': 0 };
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.doUnmock('terra-draw');
  vi.doUnmock('terra-draw-maplibre-gl-adapter');
  vi.restoreAllMocks();
});

describe('loadTerraDraw', () => {
  it('imports Terra Draw and its MapLibre adapter', async () => {
    const { loadTerraDraw } = await install();

    const modules = await loadTerraDraw();

    expect(modules.terraDraw.TerraDraw).toBe(TerraDraw);
    expect(modules.adapter.TerraDrawMapLibreGLAdapter).toBe(TerraDrawMapLibreGLAdapter);
    expect(error).not.toHaveBeenCalled();
  });

  it('imports them once, however many drawings load them, also at the same time', async () => {
    const { loadTerraDraw } = await install();

    const [first, second] = await Promise.all([loadTerraDraw(), loadTerraDraw()]);
    const third = await loadTerraDraw();

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(imports).toEqual({ 'terra-draw': 1, 'terra-draw-maplibre-gl-adapter': 1 });
  });

  it.each([
    ['terra-draw is not installed', { terraDraw: false }],
    ['the adapter is not installed', { adapter: false }]
  ])('rejects with an error that says what to install when %s, and logs it', async (_case, installed) => {
    const { loadTerraDraw } = await install(installed);

    await expect(loadTerraDraw()).rejects.toThrow(INSTALL);
    expect(error).toHaveBeenCalledWith('[MaplibreX] Failed to load Terra Draw:', expect.any(Error));
    expect(String(error.mock.calls[0][1])).toContain('<.draw> needs Terra Draw');
  });

  it('tries again after a failure: a package installed since then loads', async () => {
    const { loadTerraDraw } = await install({ terraDraw: false });
    await expect(loadTerraDraw()).rejects.toThrow(INSTALL);

    vi.doMock('terra-draw', () => ({ TerraDraw }));

    await expect(loadTerraDraw()).resolves.toMatchObject({ terraDraw: { TerraDraw } });
  });
});
