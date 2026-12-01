/**
 * maplibrex/map-manager - the registry of the maps on the page, without the hooks
 *
 * `MapManager`, `followMap`, `useMap` and `requireMap`, with the types of
 * their callbacks: the same public JavaScript API as the `maplibrex` entry
 * (guides/javascript-api.md), and nothing else. It imports no maplibre-gl
 * (only its types), so it loads where maplibre-gl cannot: in Node, with no
 * DOM and no WebGL, for the tests of application code (#115).
 *
 * It is built into a file of its own, priv/static/assets/js/map-manager.js,
 * which package.json exports as `maplibrex/map-manager`. Its registry is the
 * `maplibrex` bundle's: both keep their maps in the same registry (see
 * maplibrex/core/map-manager.ts), so `followMap` from here follows the maps
 * the hooks register.
 *
 * @example
 * ```javascript
 * import { MapManager, followMap } from "maplibrex/map-manager"
 * ```
 */

export { MapManager, followMap, useMap, requireMap } from './maplibrex/core/map-manager';
export type { MapReadyCallback, MapAttach, MapDetach } from './maplibrex/core/map-manager';
