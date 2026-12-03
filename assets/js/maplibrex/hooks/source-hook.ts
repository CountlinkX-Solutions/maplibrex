/**
 * createSourceHook - the LiveView hook shared by the source components
 *
 * The vector tile, raster tile, raster DEM, image and video source components
 * render the same kind of `data-config`: the source id, the map id and the
 * source's own fields. This hook turns it into a source specification and
 * hands it to a `ManagedSource` (core/managed-source.ts), which keeps the
 * source on the map: it is added once the map and its style are ready,
 * follows `updated()` (in place where MapLibre allows it, otherwise by
 * replacing the source under its layers), comes back after a style change,
 * and is removed by `destroyed()`, or once the last layer using it is gone. A
 * source with its id that was already on the map is taken over and left
 * there (#46).
 *
 * Each component's hook only declares what is its own: the source type, the
 * config keys that go into the specification, the changes MapLibre applies in
 * place, and whether it reports the source's map events.
 *
 * Events pushed to the server, all with `source_id`
 * (through `push`, core/push.ts: only those the component's `events` list
 * names, or all with `"all"`):
 * - `source:added`, once, the first time the source is on the map (not again
 *   when a style change or an update puts it back);
 * - `source:removed`, once the source is really gone after `destroyed()`, if
 *   `source:added` was pushed: right away, or, while layers still use the
 *   source, when the last of them leaves the map;
 * - `source:data` and `source:error`, for the source's map events, from the
 *   sources that report them; `source:error` says where the error came from
 *   as `map:error` does (core/error-origin.ts), the tile as its coordinates;
 * - `source:error`, when MapLibre throws while adding or replacing the source.
 *
 * The map listeners behind `source:data` (`sourcedata` and
 * `sourcedataloading`, which MapLibre fires for every tile of every source)
 * are on the map only while the component asks for `source:data`, and the
 * `error` listener only while it asks for `source:error`. They follow
 * `updated()`.
 */

import type { HookContext, LiveViewHook } from '../types';
import { errorOrigin } from '../core/error-origin';
import { type InPlaceUpdates, ManagedSource, type SourceListener, type SourceSpec } from '../core/managed-source';
import { type EventPusher, push, wantsEvent } from '../core/push';

/** The `data-config` of a source component; keys whose assign is nil are left out. */
export interface SourceConfig {
  id: string;
  mapId: string;
  [key: string]: unknown;
}

export interface SourceHookDefinition {
  /** The MapLibre source type. */
  type: string;
  /** Names the source in console messages, e.g. "vector tile source". */
  name: string;
  /** The config keys copied, when set, into the source specification. */
  keys: string[];
  /** The changes MapLibre applies in place; any other change replaces the source. */
  inPlace?: InPlaceUpdates;
  /** Whether it pushes `source:data` and `source:error` for the source's map events. */
  reportsEvents?: boolean;
}

/** New tile URLs or a new TileJSON URL, which tiled sources take in place. */
export const TILE_UPDATES: InPlaceUpdates = {
  url: { method: 'setUrl', args: (spec) => [spec.url] },
  tiles: { method: 'setTiles', args: (spec) => [spec.tiles] }
};

/** The event each of the source's map listeners pushes. */
const LISTENER_EVENTS: Record<string, string> = {
  sourcedata: 'source:data',
  sourcedataloading: 'source:data',
  error: 'source:error'
};

/** The listeners of `all` whose event the component on `hook.el` asks for. */
function listenersFor(hook: EventPusher, all: Record<string, SourceListener>): Record<string, SourceListener> {
  return Object.fromEntries(Object.entries(all).filter(([type]) => wantsEvent(hook, LISTENER_EVENTS[type])));
}

interface SourceHookContext extends HookContext {
  _maplibrex_source?: ManagedSource;
  /** Every map listener of the source, made once; those it asks for are on the map. */
  _maplibrex_source_listeners?: Record<string, SourceListener>;
}

export function createSourceHook(definition: SourceHookDefinition): LiveViewHook {
  function sourceSpec(config: SourceConfig): SourceSpec {
    const spec: SourceSpec = { type: definition.type };
    for (const key of definition.keys) {
      if (config[key] != null) spec[key] = config[key];
    }
    return spec;
  }

  function readConfig(el: HTMLElement): SourceConfig | undefined {
    const config = el.dataset.config;
    return config ? JSON.parse(config) : undefined;
  }

  function eventListeners(hook: HookContext, id: string): Record<string, SourceListener> | undefined {
    if (!definition.reportsEvents) return undefined;

    const data: SourceListener = (e) =>
      push(hook, 'source:data', {
        source_id: id,
        data_type: e.dataType,
        source_data_type: e.sourceDataType,
        tile: e.tile ? { coord: e.tile.tileID.canonical, isSourceLoaded: e.isSourceLoaded } : undefined
      });

    return {
      sourcedata: data,
      sourcedataloading: data,
      error: (e) => {
        // Where it came from as map:error says it (#180), but for the
        // source's id: the event is about this source, which `source_id` names.
        const { sourceId: _sourceId, ...origin } = errorOrigin(e);
        push(hook, 'source:error', {
          source_id: id,
          error: e.error ? e.error.message : 'Unknown error',
          ...origin
        });
      }
    };
  }

  return {
    mounted(this: SourceHookContext) {
      try {
        const config = readConfig(this.el);
        if (!config) {
          console.error(`[MaplibreX] No config found on ${definition.name} element`);
          return;
        }

        const id = config.id;
        const listeners = eventListeners(this, id) ?? {};
        this._maplibrex_source_listeners = listeners;
        this._maplibrex_source = new ManagedSource(config.mapId, id, sourceSpec(config), {
          label: `${definition.name} "${id}"`,
          inPlace: definition.inPlace,
          listeners: listenersFor(this, listeners),
          onFirstAdd: () => push(this, 'source:added', { source_id: id }),
          onRemoved: () => push(this, 'source:removed', { source_id: id }),
          onError: (error) =>
            push(this, 'source:error', {
              source_id: id,
              error: error instanceof Error ? error.message : 'Unknown error'
            })
        });
      } catch (error) {
        console.error(`[MaplibreX] Error mounting ${definition.name}:`, error);
      }
    },

    updated(this: SourceHookContext) {
      const source = this._maplibrex_source;
      if (!source) return;

      try {
        const config = readConfig(this.el);
        if (config) source.update(sourceSpec(config));
        source.setListeners(listenersFor(this, this._maplibrex_source_listeners ?? {}));
      } catch (error) {
        console.error(`[MaplibreX] Error updating ${definition.name}:`, error);
      }
    },

    destroyed(this: SourceHookContext) {
      const source = this._maplibrex_source;
      if (!source) return;
      this._maplibrex_source = undefined;

      try {
        source.destroy();
      } catch (error) {
        console.error(`[MaplibreX] Error destroying ${definition.name}:`, error);
      }
    }
  };
}
