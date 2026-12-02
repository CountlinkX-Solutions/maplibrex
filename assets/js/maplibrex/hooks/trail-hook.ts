/**
 * TrailHook - Hook for the Trail component (#140)
 *
 * Draws the last positions of a `<.marker>`, or of each point feature of a
 * `<.geojson_layer>`, as a line. The trails are kept here, in the browser
 * (core/trail.ts): the server sends the new positions only, and no
 * history.
 *
 * A marker. The hook hears where the marker is drawn
 * (core/marker-positions.ts), on every frame of a move with `transition`
 * (#136), on a jump and as the user drags it, so the line grows under the
 * marker; it starts from where the marker is when the trail mounts, or
 * when the marker comes on the map, whichever is later. When the marker
 * leaves its map (it is removed, or its map is), its trail is forgotten.
 *
 * The points of a layer. The hook hears where the layer draws its Point
 * features with ids (core/point-positions.ts): for new data, for
 * `layer:update_data` pushes, and on every frame of a move with the
 * layer's `transition` (#138). Each point has a trail of its own, which
 * goes when the point goes (removed from the data, or no longer a Point),
 * and all of them go when the layer does, or when its ids change meaning
 * (a new `promote_id` or `generate_id`): the trails then start again from
 * where the points are.
 *
 * The component owns a GeoJSON source `<id>-source`, with `lineMetrics` so
 * that a `line-gradient` can fade the line towards its tail, and a line
 * layer `<id>` drawing it, kept by a ManagedSource and a ManagedLayer, the
 * same machinery as the GeoJSON layer (#17, #12, #3, #4, #18, #46): they
 * wait for the map and its style, follow `updated()` and come back after a
 * style change, the source with the line as it is then, and `destroyed()`
 * removes them. The line goes to the source through a FeatureWriter
 * (core/feature-writer.ts), as a difference of the trails that changed
 * while the source holds several, and never while MapLibre is still busy
 * with the last one: a line that changes on every frame waits for it.
 *
 * Each trail is a feature whose `id` is the id of what it follows, and
 * whose properties are empty: a LineString from the oldest position to the
 * newest, a MultiLineString once a step longer than `maxDistance` breaks
 * it, and no feature while it has fewer than two positions.
 */

import type { HookContext, LiveViewHook } from '../types';
import { type DesiredLayer, type LayerSpec, ManagedLayer } from '../core/managed-layer';
import { ManagedSource, type SourceSpec } from '../core/managed-source';
import type { FeatureCollection, FeatureId } from '../core/feature-diff';
import { FeatureWriter } from '../core/feature-writer';
import { markerPosition, onMarkerMove } from '../core/marker-positions';
import { onPointMoves, type PointMoveListener, pointPositions } from '../core/point-positions';
import { DEFAULT_MAX_POINTS, type TrailOptions, Trails } from '../core/trail';
import { isEqual } from '../core/managed-item';
import { logger } from '../core/logger';

interface TrailConfig {
  id: string;
  mapId: string;
  /** The id of the `<.marker>` whose positions the trail keeps. */
  marker?: string;
  /** The id of the `<.geojson_layer>` whose points' positions the trail keeps, instead of a marker's. */
  layer?: string;
  /** The most positions kept per trail, its head included. */
  maxPoints?: number;
  /** How long ago, in seconds, the line starts. */
  maxAge?: number | null;
  /** The longest step, in metres on the ground: a longer one breaks the line. */
  maxDistance?: number | null;
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  filter?: unknown;
  minZoom?: number;
  maxZoom?: number;
  beforeId?: string | null;
}

interface TrailHookState {
  config: TrailConfig;
  trails: Trails<FeatureId>;
  source: ManagedSource;
  layer: ManagedLayer;
  /** Stops following what the trail follows. */
  unfollow: () => void;
}

interface TrailHookContext extends HookContext {
  _maplibrex_trail?: TrailHookState;
}

const sourceIdOf = (config: TrailConfig) => `${config.id}-source`;

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function trailOptionsOf(config: TrailConfig): TrailOptions {
  return {
    maxPoints: isNumber(config.maxPoints) ? config.maxPoints : DEFAULT_MAX_POINTS,
    maxAge: isNumber(config.maxAge) && config.maxAge > 0 ? config.maxAge : null,
    maxDistance: isNumber(config.maxDistance) && config.maxDistance > 0 ? config.maxDistance : null
  };
}

/** The source: its data is the trails; `lineMetrics` lets a `line-gradient` follow each line. */
const sourceSpec = (data: FeatureCollection): SourceSpec => ({ type: 'geojson', lineMetrics: true, data });

function desiredLayer(config: TrailConfig): DesiredLayer {
  const spec: LayerSpec = {
    type: 'line',
    source: sourceIdOf(config),
    paint: config.paint || {},
    layout: config.layout || {}
  };
  if (config.filter != null) spec.filter = config.filter;
  if (config.minZoom != null) spec.minzoom = config.minZoom;
  if (config.maxZoom != null) spec.maxzoom = config.maxZoom;
  return { spec, beforeId: config.beforeId ?? undefined };
}

/** Keep the positions of the marker `markerId` in `trails`, from where it is now: returns the function that stops. */
function followMarker(trails: Trails<FeatureId>, mapId: string, markerId: string): () => void {
  const drawn = markerPosition(mapId, markerId);
  if (drawn) trails.update([[markerId, drawn.lngLat]]);
  return onMarkerMove(mapId, markerId, (now) => trails.update([[markerId, now?.lngLat]]));
}

/** Keep the positions of each point of the layer `layerId` in `trails`, from where they are now: returns the function that stops. */
function followLayer(trails: Trails<FeatureId>, mapId: string, layerId: string): () => void {
  const moved: PointMoveListener = (positions, all) => {
    // With all of them, a trail of any other point goes.
    const gone = all ? [...trails.keys()].filter((key) => !positions.has(key)).map((key) => [key, undefined] as const) : [];
    trails.update([...gone, ...positions]);
  };
  const now = pointPositions(mapId, layerId);
  if (now) moved(now, true);
  return onPointMoves(mapId, layerId, moved);
}

const given = (id: unknown): id is string => typeof id === 'string' && id !== '';

function follow(trails: Trails<FeatureId>, config: TrailConfig): () => void {
  const mapId = config.mapId || 'default';
  if (given(config.marker)) return followMarker(trails, mapId, config.marker);
  if (given(config.layer)) return followLayer(trails, mapId, config.layer);
  return () => {};
}

/** Whether the trail follows something else under `next` than under `previous`. */
const followsOther = (previous: TrailConfig, next: TrailConfig) =>
  previous.marker !== next.marker || previous.layer !== next.layer;

export const TrailHook: LiveViewHook = {
  mounted(this: TrailHookContext) {
    try {
      const configText = this.el.dataset.config;
      if (!configText) {
        console.error('[MaplibreX] No config found on trail element');
        return;
      }
      const config: TrailConfig = JSON.parse(configText);
      const mapId = config.mapId || 'default';
      const sourceId = sourceIdOf(config);

      let managed: ManagedSource | undefined;
      const writer = new FeatureWriter(() => managed?.ownSource());
      const trails = new Trails<FeatureId>(trailOptionsOf(config), () => managed?.update(sourceSpec(trails.data())));
      const source = new ManagedSource(mapId, sourceId, sourceSpec(trails.data()), {
        label: `trail source "${sourceId}"`,
        inPlace: { data: { method: 'setData', args: (spec) => [spec.data], apply: (added, spec) => writer.write(added, spec) } },
        onAdd: (added, spec) => writer.added(added, spec),
        listeners: {
          sourcedata: () => {
            // A line that waited for MapLibre to be done with the last goes now.
            try {
              writer.flush();
            } catch (error) {
              console.error(`[MaplibreX] Error updating trail source "${sourceId}":`, error);
            }
          },
          sourcedataloading: (e) => writer.loading(e)
        }
      });
      managed = source;
      const layer = new ManagedLayer(mapId, config.id, desiredLayer(config), { label: `trail layer "${config.id}"` });

      const state: TrailHookState = { config, trails, source, layer, unfollow: () => {} };
      this._maplibrex_trail = state;
      state.unfollow = follow(trails, config);
      logger.debug(`[MaplibreX] Trail "${config.id}" created`);
    } catch (error) {
      console.error('[MaplibreX] Error mounting trail:', error);
    }
  },

  updated(this: TrailHookContext) {
    const state = this._maplibrex_trail;
    if (!state) return;

    try {
      const configText = this.el.dataset.config;
      if (!configText) return;
      const config: TrailConfig = JSON.parse(configText);
      const previous = state.config;
      state.config = config;

      if (followsOther(previous, config)) {
        state.unfollow();
        state.trails.clear();
        state.trails.configure(trailOptionsOf(config));
        state.unfollow = follow(state.trails, config);
      } else if (!isEqual(trailOptionsOf(previous), trailOptionsOf(config))) {
        state.trails.configure(trailOptionsOf(config));
      }
      state.layer.update(desiredLayer(config));
    } catch (error) {
      console.error('[MaplibreX] Error updating trail:', error);
    }
  },

  destroyed(this: TrailHookContext) {
    const state = this._maplibrex_trail;
    if (!state) return;
    this._maplibrex_trail = undefined;

    try {
      state.unfollow();
      state.trails.destroy();
      // The layer first: its source cannot go while it uses it.
      state.layer.destroy();
      state.source.destroy();
      logger.debug(`[MaplibreX] Trail "${state.config.id}" destroyed`);
    } catch (error) {
      console.error('[MaplibreX] Error destroying trail:', error);
    }
  }
};
