/**
 * SourceStateKeeper - follows a source a layer names but does not own, for
 * the feature state the layer sets on it (#170)
 *
 * The layer components over a source they name (`<.fill_layer>`,
 * `<.circle_layer>`, ...) set feature state on it, though the source is not
 * theirs: it may come after the layer, be replaced, belong to the map's
 * style (a basemap's vector source), or be another component's. MapLibre
 * keeps feature state with the source object it creates when the source is
 * added (core/feature-state-table.ts), and creates a new one whenever the
 * source is added again, by anyone: so a new source object is a source
 * without the layer's state. This item watches the object `map.getSource`
 * gives for the id, and:
 *
 * - for a new one, calls `onNewSource`, which gives it all of the state the
 *   layer holds;
 * - for the same one, calls `onSameSource`, which sends it what the layer
 *   set while it could not write (a style change in progress, which a
 *   source of the style can stay through).
 *
 * It looks after the map events that tell of a source added or changed
 * (`sourcedata` and `sourcedataloading` of its source, `styledata`), after
 * a style change of the map hook has settled, on the map registered in the
 * place of a removed one (core/managed-item.ts), and before each write
 * (`mapForWrites`): a source replaced while the map's items ignore its
 * events, as ManagedSource replaces its own, gets the state before the next
 * write at the latest.
 *
 * What MapLibre does with a source across `setStyle`, read in maplibre-gl
 * 6.5.0 and 5.15.0, which agree: a diff (`Style.setState`,
 * `src/style/style.ts`) compares each source's `serialize()` with the new
 * style's (`diffSources`, @maplibre/maplibre-gl-style-spec `src/diff.ts`).
 * A vector source serializes to the options it was added with
 * (`src/source/vector_tile_source.ts`), so one the new style has unchanged
 * is left alone, its state with it; a changed one is removed and added
 * again; a GeoJSON source whose data alone changed keeps its object
 * (`setGeoJSONSourceData`). A style that cannot be diffed is rebuilt from
 * scratch (`Map._updateDiff`, `src/ui/map.ts`), as with `diff: false`: a new
 * `Style`, every source new.
 */

import type { Map } from 'maplibre-gl';
import { ManagedItem } from './managed-item';
import { isStyleChanging } from './style-change';
import { isStyleReady } from './style-ready';

export interface SourceStateKeeperOptions {
  /** The id of the source, read at each check, so that it may change. */
  sourceId: () => string | undefined;
  /** MapLibre holds a new source object for the id: give it the state. */
  onNewSource: (map: Map) => void;
  /** The source object is the one given the state last: send it what waited. */
  onSameSource: (map: Map) => void;
}

export class SourceStateKeeper extends ManagedItem {
  /** The source object last given the state. */
  private given?: object;

  /**
   * @param layerId the layer's id, for the item's own messages
   */
  constructor(
    mapId: string,
    layerId: string,
    private readonly options: SourceStateKeeperOptions
  ) {
    super(mapId, layerId, ['styledata', 'sourcedata', 'sourcedataloading']);
    this.start();
  }

  /** The source object MapLibre holds for the id now, if any. */
  source(): object | undefined {
    const map = this.map;
    const id = this.options.sourceId();
    if (!map || this.destroyed || id === undefined) return undefined;
    try {
      return (map.getSource(id) as object | undefined) ?? undefined;
    } catch {
      // A map removed by its own hook has no style left to ask.
      return undefined;
    }
  }

  /** The map to write the state to now, if its source can take it; a new source gets the state held first. */
  mapForWrites(): Map | undefined {
    const map = this.map;
    return map && this.check(map) ? map : undefined;
  }

  /** The source id changed: the source it names now gets the state, at once if it is there. */
  retarget(): void {
    this.given = undefined;
    const map = this.map;
    if (map) this.check(map);
  }

  /** Stop following the map. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopWatching();
  }

  protected reactsTo(type: string, event: unknown): boolean {
    return type === 'styledata' || (event as { sourceId?: unknown } | undefined)?.sourceId === this.options.sourceId();
  }

  protected reconcile(): void {
    const map = this.map;
    if (map) this.check(map);
  }

  /** A map rendered again under the id has sources of its own. */
  protected mapRemoved(): void {
    this.given = undefined;
  }

  /** Give the source on `map`, if it can take state now, what it needs; whether it can. */
  private check(map: Map): boolean {
    if (this.destroyed || !this.isRegistered(map) || isStyleChanging(map) || !isStyleReady(map)) return false;
    const source = this.source();
    if (!source) return false;
    if (source !== this.given) {
      this.given = source;
      this.options.onNewSource(map);
    } else {
      this.options.onSameSource(map);
    }
    return true;
  }
}
