/**
 * maplibrex/draw - the hook of `<.draw>`, apart from the other hooks (#121)
 *
 * `<.draw>` draws with Terra Draw (`terra-draw` and
 * `terra-draw-maplibre-gl-adapter`), which only an application that draws
 * installs. So its hook is not in `MapHooks`, and the `maplibrex` bundle
 * never names Terra Draw: an application that does not draw needs neither
 * the packages nor a build flag. An application that draws installs them,
 * and adds `DrawHooks` next to `MapHooks`:
 *
 * @example
 * ```javascript
 * import { MapHooks } from "maplibrex"
 * import { DrawHooks } from "maplibrex/draw"
 *
 * const liveSocket = new LiveSocket("/live", Socket, {
 *   hooks: {...colocatedHooks, ...MapHooks, ...DrawHooks},
 *   // ...
 * })
 * ```
 *
 * It is built into a file of its own, priv/static/assets/js/draw.js, which
 * package.json exports as `maplibrex/draw`. Terra Draw stays out of that
 * file too: the hook imports it by name the first time a `<.draw>` mounts
 * (utils/terra-draw-lazy-loader.ts), and the application's bundler resolves
 * it. The file holds its own copy of the modules it shares with the bundle,
 * which keep their state for the page on `globalThis`
 * (maplibrex/core/shared-state.ts): the drawing follows the maps the
 * bundle's map hook registers, waits for the style changes it makes, and
 * shares the canvas cursor with its layers.
 */

import { DrawHook } from './maplibrex/hooks/draw-hook';

/**
 * The hooks `<.draw>` needs, under the names it renders in `phx-hook`: add
 * them to the LiveSocket's `hooks`, with `MapHooks`.
 */
export const DrawHooks = { DrawHook };
