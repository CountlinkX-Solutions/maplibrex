/**
 * Layer pushes - the server pushes a layer component takes by its id, and
 * the check for those no mounted layer takes (#137, #170)
 *
 * LiveView delivers a push to every hook that handles its event, and
 * dispatches it on the window too (`phx:<event>`), whatever hooks handle it.
 * A layer hook takes a push whose `layer_id` is its own. A push that no
 * mounted layer takes would do nothing, silently: `listenForUnmountedLayerUpdates`
 * refuses it with a log line instead, from the moment the bundle is imported
 * (maplibrex.ts), also before any layer mounts.
 *
 * - `layer:update_data` is for a `<.geojson_layer>` only;
 * - `layer:set_feature_state` and `layer:remove_feature_state` are for any
 *   layer component that takes feature state: `<.geojson_layer>`, and the
 *   layers over a source they name whose paint can read it;
 * - `layer:hover` and `layer:unhover` (#171) are for those of them whose
 *   features MapLibre reports: all but `<.heatmap_layer>`;
 * - `layer:cluster_leaves` (#178) is for a `<.geojson_layer>`, which
 *   answers it, clustered or not.
 *
 * Each layer records its element under its id while it is mounted
 * (`takePushes`). The records are shared by the copies of the bundle on the
 * page (core/shared-state.ts).
 */

import { sharedState } from './shared-state';

/** The server command that changes part of a `<.geojson_layer>`'s data (#137). */
export const UPDATE_DATA = 'layer:update_data';

/** The commands that set and remove feature state (#170), from the server and as DOM events. */
export const SET_FEATURE_STATE = 'layer:set_feature_state';
export const REMOVE_FEATURE_STATE = 'layer:remove_feature_state';

/** Their names among a layer's commands, as their DOM events give them (`maplibrex:layer_<name>`). */
export const FEATURE_STATE_COMMANDS = ['set_feature_state', 'remove_feature_state'];

/** The commands that hover a feature of a layer from outside the map, and end that hover (#171). */
export const HOVER = 'layer:hover';
export const UNHOVER = 'layer:unhover';

/** The command that asks a `<.geojson_layer>` for the leaves of a cluster, and the event that answers it (#178). */
export const CLUSTER_LEAVES = 'layer:cluster_leaves';
export const CLUSTER_LEAVES_LOADED = 'layer:cluster_leaves_loaded';

/** The elements of the mounted `<.geojson_layer>`s, with their ids, and whether the page listens. */
const updates = sharedState('geojsonLayerUpdates', () => ({ listening: false, layers: new Map<Element, string>() }));

/** The elements of the mounted layers that take feature state, with their ids, and whether the page listens. */
const featureStates = sharedState('featureStateLayers', () => ({ listening: false, layers: new Map<Element, string>() }));

/** The elements of the mounted layers that take hover, with their ids, and whether the page listens. */
const hovers = sharedState('hoverLayers', () => ({ listening: false, layers: new Map<Element, string>() }));

/** The elements of the mounted layers that answer `layer:cluster_leaves`, with their ids, and whether the page listens. */
const clusterLeaves = sharedState('clusterLeavesLayers', () => ({ listening: false, layers: new Map<Element, string>() }));

/** Log that `what`, a push or an attribute, for `layerId` is refused, and why. */
export function refuse(what: string, layerId: string | undefined, reason: string): void {
  const layer = layerId === undefined ? '' : ` for layer "${layerId}"`;
  console.error(`[MaplibreX] ${what}${layer} refused: ${reason}.`);
}

/** What a layer's element takes: `layer:update_data`, feature state, hover, the leaves of a cluster, or several. */
export interface TakenPushes {
  updates?: boolean;
  featureState?: boolean;
  hover?: boolean;
  clusterLeaves?: boolean;
}

/**
 * Record that `el`, the element of the layer `layerId`, takes `taken`, until
 * the returned function is called; the check for unmounted layers then
 * leaves those pushes to it.
 */
export function takePushes(el: Element, layerId: string, taken: TakenPushes): () => void {
  const registries = [
    taken.updates && updates,
    taken.featureState && featureStates,
    taken.hover && hovers,
    taken.clusterLeaves && clusterLeaves
  ].filter((registry) => !!registry);
  for (const registry of registries) registry.layers.set(el, layerId);
  return () => {
    for (const registry of registries) registry.layers.delete(el);
  };
}

/** Whether a mounted layer of `registry` has the id `layerId`. */
function isMounted(registry: { layers: Map<Element, string> }, layerId: string): boolean {
  for (const [el, id] of registry.layers) {
    // An element gone from the page without its hook's `destroyed()` holds no layer.
    if (!el.isConnected) registry.layers.delete(el);
    else if (id === layerId) return true;
  }
  return false;
}

/**
 * Refuse each push of `events` on the window whose `layer_id` no layer of
 * `registry` has, once for the page: `layer` names the layer a push is for,
 * and `unknown` says why one with an id no layer has is refused.
 */
function listen(
  registry: { listening: boolean; layers: Map<Element, string> },
  events: readonly string[],
  { layer, unknown }: { layer: string; unknown: string }
): void {
  if (registry.listening) return;
  registry.listening = true;
  for (const pushed of events) {
    window.addEventListener(`phx:${pushed}`, (event) => {
      const layerId = (event as CustomEvent<{ layer_id?: unknown } | null>).detail?.layer_id;
      if (typeof layerId !== 'string') {
        refuse(pushed, undefined, `its payload has no layer_id, the id of the ${layer} to update`);
      } else if (!isMounted(registry, layerId)) {
        refuse(pushed, layerId, unknown);
      }
    });
  }
}

/**
 * Refuse, with a log line, each `layer:update_data` for a layer that no
 * mounted `<.geojson_layer>` has, each `layer:set_feature_state` and
 * `layer:remove_feature_state` for a layer that no mounted layer taking
 * feature state has, each `layer:hover` and `layer:unhover` for a layer
 * that no mounted layer taking hover has, and each `layer:cluster_leaves`
 * for a layer that no mounted `<.geojson_layer>` has. Once for the page.
 */
export function listenForUnmountedLayerUpdates(): void {
  if (typeof window === 'undefined') return;
  listen(updates, [UPDATE_DATA], {
    layer: '<.geojson_layer>',
    unknown: 'no <.geojson_layer> with that id is mounted on the page'
  });
  listen(featureStates, [SET_FEATURE_STATE, REMOVE_FEATURE_STATE], {
    layer: 'layer',
    unknown: 'no layer with that id that takes feature state is mounted on the page'
  });
  listen(hovers, [HOVER, UNHOVER], {
    layer: 'layer',
    unknown: 'no layer with that id that takes hover is mounted on the page'
  });
  listen(clusterLeaves, [CLUSTER_LEAVES], {
    layer: '<.geojson_layer>',
    unknown: 'no <.geojson_layer> with that id is mounted on the page'
  });
}
