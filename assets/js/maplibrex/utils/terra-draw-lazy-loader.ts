/**
 * Lazy loader for Terra Draw, which draws the shapes of `<.draw>` (#121).
 *
 * Terra Draw and its MapLibre adapter are optional peer dependencies: only an
 * application that uses `<.draw>` installs them. They are imported the first
 * time a `<.draw>` mounts, as deck.gl is for `<.deckgl_layer>`
 * (deckgl-lazy-loader.ts). MaplibreX's build marks both packages external,
 * so they never end up in its bundle: the application's bundler resolves
 * them. Nothing in the library may import them statically; `import type`
 * declarations are erased at compile time and are safe.
 */

import { logger } from '../core/logger';

export type TerraDrawModule = typeof import('terra-draw');
export type TerraDrawAdapterModule = typeof import('terra-draw-maplibre-gl-adapter');

export interface TerraDrawModules {
  terraDraw: TerraDrawModule;
  adapter: TerraDrawAdapterModule;
}

const INSTALL_TERRA_DRAW =
  '<.draw> needs Terra Draw and its MapLibre adapter. Install them with: ' +
  'npm install terra-draw@^1.40.0 terra-draw-maplibre-gl-adapter@^1.5.0';

let loaded: TerraDrawModules | null = null;
let loading: Promise<TerraDrawModules> | null = null;

/**
 * Load Terra Draw and its MapLibre adapter, importing them on first call and
 * returning the cached modules afterwards.
 *
 * Rejects, with an error that says what to install, when either cannot be
 * imported or lacks the class `<.draw>` uses; the error is logged too. A
 * later call tries again.
 */
export async function loadTerraDraw(): Promise<TerraDrawModules> {
  if (loaded) return loaded;
  if (loading) return loading;

  logger.debug('[MaplibreX] Lazy loading Terra Draw...');

  loading = Promise.all([import('terra-draw'), import('terra-draw-maplibre-gl-adapter')])
    .catch((error: unknown) => {
      throw new Error(`Terra Draw could not be loaded. ${INSTALL_TERRA_DRAW}`, { cause: error });
    })
    .then(([terraDraw, adapter]) => {
      if (typeof terraDraw.TerraDraw !== 'function' || typeof adapter.TerraDrawMapLibreGLAdapter !== 'function') {
        throw new Error(`The installed Terra Draw is not one MaplibreX can draw with. ${INSTALL_TERRA_DRAW}`);
      }

      loaded = { terraDraw, adapter };
      loading = null;
      logger.debug('[MaplibreX] Terra Draw loaded');
      return loaded;
    })
    .catch((error: unknown) => {
      loading = null;
      console.error('[MaplibreX] Failed to load Terra Draw:', error);
      throw error;
    });

  return loading;
}
