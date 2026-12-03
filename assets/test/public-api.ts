/**
 * The public JavaScript API (#101): the exports guides/javascript-api.md
 * documents as covered by the version number, for the tests that pin them.
 */

/** The documented functions the package entry exports, besides `MapHooks` and the default export. */
export const PUBLIC_FUNCTIONS = ['useMap', 'requireMap', 'followMap'] as const;

/** The documented methods of `MapManager`. */
export const PUBLIC_MAP_MANAGER_METHODS = ['whenReady', 'whenNextRegistered', 'get', 'isRegistered'] as const;

/**
 * The methods of `MapManager` documented for tests of application code
 * only, which stand in for the map hook with them: as stable as the
 * public ones, but application code must not call them at runtime.
 */
export const TEST_MAP_MANAGER_METHODS = ['register', 'unregister', 'clear'] as const;

/** The documented types the package entry exports. */
export const PUBLIC_TYPES = ['MapReadyCallback', 'MapAttach', 'MapDetach', 'FeatureHoveredDetail'] as const;
