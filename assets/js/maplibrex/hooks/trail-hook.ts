/**
 * TrailHook - Hook for the Trail component (#140)
 *
 * Draws the last positions of a `<.marker>` as a line. The trail is kept
 * here, in the browser (core/trail.ts): the server sends the marker's new
 * positions only, and no history. The hook hears where the marker is drawn
 * (core/marker-positions.ts), on every frame of a move with `transition`
 * (#136), on a jump and as the user drags it, so the line grows under the
 * marker; it starts from where the marker is when the trail mounts, or
 * when the marker comes on the map, whichever is later. When the marker
 * leaves its map (it is removed, or its map is), its trail is forgotten.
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
import type { FeatureCollection } from '../core/feature-diff';
import { FeatureWriter } from '../core/feature-writer';
import { markerPosition, onMarkerMove } from '../core/marker-positions';
import { DEFAULT_MAX_POINTS, type TrailOptions, Trails } from '../core/trail';
import { isEqual } from '../core/managed-item';
import { logger } from '../core/logger';

interface TrailConfig {
  id: string;
  mapId: string;
  /** The id of the `<.marker>` whose positions the trail keeps. */
  marker?: string;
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
  trails: Trails<string>;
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
function followMarker(trails: Trails<string>, mapId: string, markerId: string): () => void {
  const drawn = markerPosition(mapId, markerId);
  if (drawn) trails.update([[markerId, drawn.lngLat]]);
  return onMarkerMove(mapId, markerId, (now) => trails.update([[markerId, now?.lngLat]]));
}

function follow(trails: Trails<string>, config: TrailConfig): () => void {
  const mapId = config.mapId || 'default';
  return typeof config.marker === 'string' && config.marker !== '' ? followMarker(trails, mapId, config.marker) : () => {};
}

/** Whether the trail follows something else under `next` than under `previous`. */
const followsOther = (previous: TrailConfig, next: TrailConfig) => previous.marker !== next.marker;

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
      const trails = new Trails<string>(trailOptionsOf(config), () => managed?.update(sourceSpec(trails.data())));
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
