/**
 * Lazy loader for the deck.gl packages.
 *
 * deck.gl is roughly 600 KB — larger than the rest of MaplibreX put together —
 * and only matters to applications that use `<.deckgl_layer>`. Nothing in this
 * module may be imported statically anywhere in the library, or the bundler
 * hoists deck.gl into the main chunk and the split is lost. That is why the
 * layer factory and the overlay manager reach for their constructors through
 * `requireDeckGL()` instead of importing them directly.
 *
 * `import type` declarations are erased at compile time and are safe.
 */

import type { Deck } from '@deck.gl/core';

import { logger } from '../core/logger';

// Type-only imports (no runtime cost)
type DeckGLCore = typeof import('@deck.gl/core');
type DeckGLLayers = typeof import('@deck.gl/layers');
type DeckGLAggregation = typeof import('@deck.gl/aggregation-layers');
type DeckGLMapLibre = typeof import('@deck.gl/maplibre');

export interface DeckGLModules {
  core: DeckGLCore;
  layers: DeckGLLayers;
  aggregation: DeckGLAggregation;
  maplibre: DeckGLMapLibre;
  Deck: typeof Deck;
}

// Cache for loaded modules
let deckGLModules: DeckGLModules | null = null;
let loadingPromise: Promise<DeckGLModules> | null = null;

/**
 * The oldest deck.gl MaplibreX draws with, as [major, minor]. deck.gl 9.4
 * added @deck.gl/maplibre, whose MapLibreOverlay works on maplibre-gl 5 and
 * 6; @deck.gl/mapbox reads the internal `map.transform` that v6 removed.
 */
const MIN_DECKGL_VERSION = [9, 4] as const;

const INSTALL_DECKGL =
  '<.deckgl_layer> needs deck.gl 9.4 or later, @deck.gl/maplibre included. Install it with: ' +
  'npm install @deck.gl/core@^9.4.0 @deck.gl/layers@^9.4.0 @deck.gl/aggregation-layers@^9.4.0 @deck.gl/maplibre@^9.4.0 ' +
  '(@deck.gl/maplibre replaces @deck.gl/mapbox, which MaplibreX no longer uses).';

/**
 * Whether `version`, the `VERSION` that @deck.gl/core exports, is older than
 * MIN_DECKGL_VERSION. A value that is no version number, such as the
 * "untranspiled source" deck.gl reports when it runs from its sources, is not.
 */
function isTooOld(version: unknown): boolean {
  const match = /^(\d+)\.(\d+)/.exec(String(version));
  if (!match) return false;

  const [major, minor] = [Number(match[1]), Number(match[2])];
  const [minMajor, minMinor] = MIN_DECKGL_VERSION;
  return major < minMajor || (major === minMajor && minor < minMinor);
}

/**
 * Load the deck.gl modules, importing them on first call and returning the
 * cached set afterwards.
 *
 * Rejects, with an error that says what to install, when they cannot be
 * imported (an application with only @deck.gl/mapbox, from before 0.4, has
 * no @deck.gl/maplibre) or when @deck.gl/core is older than 9.4.
 */
export async function loadDeckGL(): Promise<DeckGLModules> {
  if (deckGLModules) {
    return deckGLModules;
  }

  if (loadingPromise) {
    return loadingPromise;
  }

  logger.debug('[MaplibreX] Lazy loading deck.gl modules...');

  loadingPromise = Promise.all([
    import('@deck.gl/core'),
    import('@deck.gl/layers'),
    import('@deck.gl/aggregation-layers'),
    import('@deck.gl/maplibre')
  ])
    .catch((error: unknown) => {
      throw new Error(`deck.gl could not be loaded. ${INSTALL_DECKGL}`, { cause: error });
    })
    .then(([core, layers, aggregation, maplibre]) => {
      if (isTooOld(core.VERSION)) {
        throw new Error(`deck.gl ${core.VERSION} is installed. ${INSTALL_DECKGL}`);
      }

      const modules: DeckGLModules = {
        core,
        layers,
        aggregation,
        maplibre,
        Deck: core.Deck
      };

      deckGLModules = modules;
      loadingPromise = null;

      logger.debug('[MaplibreX] deck.gl modules loaded successfully');
      return modules;
    })
    .catch((error) => {
      loadingPromise = null;
      console.error('[MaplibreX] Failed to load deck.gl:', error);
      throw error;
    });

  return loadingPromise;
}

/**
 * The already-loaded deck.gl modules.
 *
 * Throws if `loadDeckGL()` has not resolved yet. Call this only from code that
 * runs after the DeckGlLayerHook has awaited the load.
 */
export function requireDeckGL(): DeckGLModules {
  if (!deckGLModules) {
    throw new Error(
      'deck.gl has not been loaded yet. Await loadDeckGL() before using deck.gl layers.'
    );
  }

  return deckGLModules;
}

/**
 * Whether the deck.gl modules are cached in memory.
 */
export function isDeckGLLoaded(): boolean {
  return deckGLModules !== null;
}

/**
 * Start loading deck.gl in the background so the first `<.deckgl_layer>` mount
 * does not have to wait for the network.
 */
export function preloadDeckGL(): void {
  if (!deckGLModules && !loadingPromise) {
    loadDeckGL().catch(() => {
      // Preloading is best-effort; loadDeckGL already reported the failure.
    });
  }
}

/**
 * Clear the module cache. Useful in tests.
 */
export function clearDeckGLCache(): void {
  deckGLModules = null;
  loadingPromise = null;
}
