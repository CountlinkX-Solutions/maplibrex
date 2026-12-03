/**
 * Layer pointer - which of a layer's features the pointer reaches, and a
 * wider pointer target than what the layer draws (#173)
 *
 * `featuresUnderPointer` is the one place the library asks which of a
 * layer's features the pointer reaches: the hover (core/layer-hover.ts)
 * asks it on each move, and, for a layer with a hit width, the click, the
 * mouseenter and mouseleave and the cursor too (`PointerTarget`), so that
 * all of them agree on the same area.
 *
 * What MapLibre answers, read in maplibre-gl 6.5.0 (`src/`) and 5.15.0,
 * which agree:
 *
 * - `queryRenderedFeatures` takes a point, `[x, y]` or a `Point`, or a box,
 *   two points, which it makes a closed polygon (6.5.0 `src/ui/map.ts`
 *   2552-2570; 5.15.0 1848). A first argument that is neither an array nor
 *   a `Point` is taken for the options, and the whole canvas queried: the
 *   library always gives an array.
 * - Each layer tests the query against what it draws, on the screen as the
 *   tiles are drawn, pitch included (`TileManager.tilesIn`): a line against
 *   its stroke, `line-width` with `line-gap-width`, `line-offset` and
 *   `line-translate` (`LineStyleLayer.queryIntersectsFeature`); a circle
 *   against `circle-radius` plus `circle-stroke-width`, translated, in the
 *   plane its `circle-pitch-alignment` gives; a fill against its polygons,
 *   holes left out (`polygonIntersectsMultiPolygon`); a fill extrusion
 *   against its walls and roof in 3D, with their depth; a symbol against
 *   the boxes of the symbols placed on the screen (`CollisionIndex.queryRenderedSymbols`).
 * - No opacity is looked at: a fill with `fill-opacity` 0, or a transparent
 *   colour, and a line with `line-opacity` 0 answer as drawn ones do. A
 *   layer answers nothing where MapLibre builds no bucket for it: with
 *   `visibility: "none"`, or outside its zoom range (`StyleLayer.isHidden`,
 *   6.5.0 `src/style/style_layer.ts` 323-327, `src/source/worker_tile.ts`
 *   109), and a feature its `filter` leaves out.
 * - The features come topmost first: layer by layer from the top, fill
 *   extrusions by depth (`Style._flattenAndSortRenderedFeatures`), in one
 *   layer last drawn first, the reverse of their order in the tile
 *   (`topDownFeatureComparator`, `src/data/feature_index.ts`), symbols in
 *   the order they were placed. Nothing in the order tells how near a
 *   feature is to the pointer.
 *
 * With a hit width, the feature the pointer reaches is the one exactly
 * under it, if any (a query at the point, as without one); otherwise the
 * nearest within the width, found with boxes around the pointer that widen
 * to a third of the width, two thirds, then the whole, the topmost first
 * among those in the first box that finds any. MapLibre's queries give no
 * distance, and computing one from each feature's geometry, in tile
 * coordinates, would take what MapLibre keeps to itself; three boxes find
 * the nearest to within a third of the width. A box is a square: the reach
 * is `hitWidth` pixels across and up and down, a little more on the
 * diagonals. The box of the whole width goes first, so that a pointer with
 * nothing within reach, the usual case, costs one query.
 *
 * A layer with a hit width answers the pointer through a `PointerTarget`,
 * not MapLibre's layer listeners, with what those give an application: the
 * same events with the same payloads, the feature the one reached. It
 * listens to the map's `click`, `mousemove` and `mouseout`:
 *
 * - `click`: the listener of `click` gets the features reached, the event
 *   as MapLibre's layer `click` has it. MapLibre fires the map's `click`
 *   after a tap too, so a tap near a thin line reaches it.
 * - `mousemove`: when features come within reach, and none were, the
 *   listener of `mouseenter` gets them, and the cursor shows; when none are
 *   within reach any more, the listener of `mouseleave` is called, and the
 *   cursor goes. Not again between two features within reach, as
 *   MapLibre's layer events. MapLibre fires no `mousemove` during a drag:
 *   neither does the target change then. While the map hook changes the
 *   style it asks nothing: the next move after it does.
 * - `mouseout`: the pointer leaving the map ends what it reached, unless it
 *   goes to an element inside the canvas container, a marker or one of its
 *   elements, from which the map keeps getting its moves.
 *
 * Its listeners go with the map, and are put on the map rendered again
 * under the same id, starting with nothing reached, as MapLibre's layer
 * listeners do.
 */

import type { Map, MapGeoJSONFeature, PointLike } from 'maplibre-gl';
import { claimCursor, releaseCursor } from './canvas-cursor';
import type { LayerListener, ManagedLayer } from './managed-layer';
import { type MapDetach, followMap } from './map-manager';
import { isStyleChanging } from './style-change';

/** The boxes nearer the pointer that `featuresUnderPointer` asks, as shares of the width, the nearest first. */
const NEARER = [1 / 3, 2 / 3];

/** `value` as a hit width: a positive number of pixels, or none. */
export function hitWidthOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * The features of the layer `layerId` that the pointer at `point` on
 * `map` reaches, the topmost first: those drawn exactly under it, as
 * MapLibre's layer listeners find them; with `hitWidth`, those exactly
 * under it, or else the nearest within that many pixels (see the module
 * comment). None while the layer is not on the map, which MapLibre would
 * answer with an error event.
 */
export function featuresUnderPointer(map: Map, layerId: string, point: PointLike, hitWidth?: number): MapGeoJSONFeature[] {
  if (!map.getLayer(layerId)) return [];
  const [x, y] = Array.isArray(point) ? point : [point.x, point.y];
  const options = { layers: [layerId] };
  const at = (): MapGeoJSONFeature[] => map.queryRenderedFeatures([x, y], options);
  if (hitWidth === undefined) return at();
  const around = (half: number): MapGeoJSONFeature[] =>
    map.queryRenderedFeatures(
      [
        [x - half, y - half],
        [x + half, y + half]
      ],
      options
    );
  const within = around(hitWidth);
  if (within.length === 0) return within;
  const under = at();
  if (under.length > 0) return under;
  for (const share of NEARER) {
    const nearer = around(hitWidth * share);
    if (nearer.length > 0) return nearer;
  }
  return within;
}

/** The listeners and the cursor a layer's component wants for its pointer events. */
export interface PointerWants {
  /** The listeners of the layer events its component asks for, by MapLibre's type: `click`, `mouseenter`, `mouseleave`. */
  listeners: Record<string, LayerListener>;
  /** The cursor to show over the features the pointer reaches; none when undefined. */
  cursor?: string;
}

/** A layer event as MapLibre's layer listeners get it, from the map's event `event`. */
function layerEvent(type: string, map: Map, event: any, features?: MapGeoJSONFeature[]): Record<string, unknown> {
  const layered: Record<string, unknown> = {
    type,
    target: map,
    originalEvent: event?.originalEvent,
    point: event?.point,
    lngLat: event?.lngLat
  };
  if (features) layered.features = features;
  return layered;
}

/**
 * The pointer events of one layer, within `hitWidth` pixels of what it
 * draws (see the module comment). With no width it only settles, at the
 * next pointer event, an enter it told, for a layer that goes back to
 * MapLibre's own listeners (see `LayerPointer`).
 */
export class PointerTarget {
  private map?: Map;
  /** Takes the listeners off the map, while they are on it. */
  private detach?: () => void;
  private readonly stopFollowing: () => void;

  /**
   * @param within whether the application was told that the pointer reaches the layer's features: an enter, with no leave since
   * @param settled with no width, called once the next pointer event has settled it: whether the pointer reaches a feature exactly, and that event
   */
  constructor(
    mapId: string,
    private readonly layerId: string,
    private hitWidth: number | undefined,
    private wants: PointerWants,
    private within: boolean,
    private readonly settled?: (reaching: boolean, originalEvent: unknown) => void
  ) {
    this.stopFollowing = followMap(mapId, (map) => this.follow(map));
  }

  /** Whether the application was told the pointer reaches the layer's features. */
  get reaching(): boolean {
    return this.within;
  }

  /** A new width, none to settle, or new wants: what was reached stays reached, and the next move settles it. */
  update(hitWidth: number | undefined, wants: PointerWants): void {
    const cursor = this.wants.cursor;
    this.hitWidth = hitWidth;
    this.wants = { ...wants, listeners: { ...wants.listeners } };
    if (this.within && wants.cursor !== cursor) this.showCursor();
    this.detach?.();
    this.detach = undefined;
    this.putOn();
  }

  /** Stop: the listeners and the cursor come off. */
  destroy(): void {
    this.stopFollowing();
    this.takeOff();
  }

  private follow(map: Map): MapDetach {
    this.map = map;
    this.putOn();
    return () => {
      this.takeOff();
      this.map = undefined;
    };
  }

  /** Put on the map's listeners the wants need, if the map is there and they are not on it. */
  private putOn(): void {
    const map = this.map;
    if (!map || this.detach) return;
    const { listeners, cursor } = this.wants;
    const settling = this.hitWidth === undefined;
    const entries: [string, (event: any) => void][] = [];
    if (listeners.click && !settling) entries.push(['click', (event) => this.clicked(map, event)]);
    if (settling || cursor !== undefined || listeners.mouseenter || listeners.mouseleave) {
      entries.push(['mousemove', (event) => this.moved(map, event)], ['mouseout', (event) => this.out(map, event)]);
    }
    for (const [type, listener] of entries) map.on(type as never, listener);
    this.detach = () => {
      for (const [type, listener] of entries) map.off(type as never, listener);
    };
  }

  /**
   * Take the listeners off the map, and the cursor off the canvas: nothing
   * is reached. On the map rendered again under the same id, the target
   * starts with nothing reached, as MapLibre's layer listeners do.
   */
  private takeOff(): void {
    this.detach?.();
    this.detach = undefined;
    this.within = false;
    releaseCursor(this);
  }

  /** Show the cursor of the wants, or none, over what is reached. */
  private showCursor(): void {
    const { cursor } = this.wants;
    if (cursor === undefined || !this.map) {
      releaseCursor(this);
    } else {
      claimCursor(this.map.getCanvas(), this, cursor);
    }
  }

  private clicked(map: Map, event: any): void {
    const features = featuresUnderPointer(map, this.layerId, event.point, this.hitWidth);
    if (features.length > 0) this.wants.listeners.click?.(layerEvent('click', map, event, features), map);
  }

  private moved(map: Map, event: any): void {
    // The layer may be off the map while the style changes: the next move after it asks.
    if (isStyleChanging(map)) return;
    const features = featuresUnderPointer(map, this.layerId, event.point, this.hitWidth);
    if (this.hitWidth === undefined) {
      this.settle(map, event, features.length > 0);
    } else if (features.length === 0) {
      this.leave(map, event);
    } else if (!this.within) {
      this.within = true;
      this.showCursor();
      this.wants.listeners.mouseenter?.(layerEvent('mouseenter', map, event, features), map);
    }
  }

  private out(map: Map, event: any): void {
    // Onto a marker, or from one of its elements to another: the map still gets the pointer's moves.
    const to = event?.originalEvent?.relatedTarget;
    if (to instanceof Node && map.getCanvasContainer().contains(to)) return;
    if (this.hitWidth === undefined) {
      this.settle(map, event, false);
    } else {
      this.leave(map, event);
    }
  }

  /** With no width: the pointer reaches a feature exactly, and MapLibre's listeners take over, or it leaves. */
  private settle(map: Map, event: any, reaching: boolean): void {
    if (reaching) {
      releaseCursor(this);
    } else {
      this.leave(map, event);
    }
    this.settled?.(reaching, event?.originalEvent);
  }

  private leave(map: Map, event: any): void {
    if (!this.within) return;
    this.within = false;
    releaseCursor(this);
    this.wants.listeners.mouseleave?.(layerEvent('mouseleave', map, event), map);
  }
}

/**
 * Where a layer's pointer events come from: MapLibre's own layer
 * listeners, on its ManagedLayer, as before 0.7.0; or, with a hit width, a
 * `PointerTarget`, the ManagedLayer then keeping none.
 *
 * Enters and leaves pair as the application sees them across a change of
 * the width. The listeners of `mouseenter` and `mouseleave` it gives
 * either side are its own wrappers, made once, that note what the
 * application was told last (`told`) and change nothing else. A new width
 * keeps what the target reached, and the next move settles it. Given a
 * width, the target starts with the enter MapLibre's listeners told, when
 * the application hears both events and so the enter is known. Taken off,
 * a target that told an enter stays until the next pointer event, with no
 * width: a feature exactly under the pointer keeps it, and MapLibre's
 * listener's enter for that same event, which the application has had, is
 * not told again; otherwise it tells the leave.
 */
export class LayerPointer {
  private target?: PointerTarget;
  /** Whether the application was told an enter, with no leave since. */
  private told = false;
  /** The DOM event of the move whose enter, from MapLibre's listener, the application has had already. */
  private enteredBy?: unknown;
  /** The wrapper of each listener of `mouseenter` and `mouseleave`, made once. */
  private readonly wrappers = new globalThis.Map<LayerListener, LayerListener>();

  constructor(
    private readonly mapId: string,
    private readonly layerId: string
  ) {}

  /** What the layer's ManagedLayer keeps for `wants`, with `hitWidth` or without. */
  layerOptions(hitWidth: number | undefined, wants: PointerWants): PointerWants {
    return hitWidth === undefined ? this.wrap(wants) : { listeners: {}, cursor: undefined };
  }

  /** Give the layer's pointer events, on `layer`, `wants`, within `hitWidth` pixels of what it draws, or exactly. */
  set(layer: ManagedLayer, hitWidth: number | undefined, wants: PointerWants): void {
    const wrapped = this.wrap(wants);
    const kept = this.layerOptions(hitWidth, wants);
    layer.setListeners(kept.listeners);
    layer.setCursor(kept.cursor);
    const { mouseenter, mouseleave } = wrapped.listeners;
    if (hitWidth !== undefined) {
      if (this.target) {
        this.target.update(hitWidth, wrapped);
      } else {
        const known = mouseenter !== undefined && mouseleave !== undefined;
        this.target = new PointerTarget(this.mapId, this.layerId, hitWidth, wrapped, known && this.told, (reaching, by) =>
          this.settled(reaching, by)
        );
      }
    } else if (this.target?.reaching && (mouseenter !== undefined || mouseleave !== undefined)) {
      this.target.update(undefined, wrapped);
    } else {
      this.destroy();
    }
  }

  destroy(): void {
    this.target?.destroy();
    this.target = undefined;
  }

  /** A target with no width has settled: MapLibre's listeners have it all. */
  private settled(reaching: boolean, by: unknown): void {
    if (reaching) this.enteredBy = by;
    this.destroy();
  }

  /** `wants`, its listeners of `mouseenter` and `mouseleave` in wrappers that note what the application was told. */
  private wrap(wants: PointerWants): PointerWants {
    const listeners = { ...wants.listeners };
    const { mouseenter, mouseleave } = listeners;
    if (mouseenter) {
      listeners.mouseenter = this.wrapper(mouseenter, (event, map) => {
        if (this.enteredBy !== undefined && event?.originalEvent === this.enteredBy) {
          this.enteredBy = undefined;
          return;
        }
        this.told = true;
        mouseenter(event, map);
      });
    }
    if (mouseleave) {
      listeners.mouseleave = this.wrapper(mouseleave, (event, map) => {
        this.enteredBy = undefined;
        this.told = false;
        mouseleave(event, map);
      });
    }
    return { ...wants, listeners };
  }

  /** The wrapper of `listener`, `made` the first time. */
  private wrapper(listener: LayerListener, made: LayerListener): LayerListener {
    let wrapper = this.wrappers.get(listener);
    if (!wrapper) {
      wrapper = made;
      this.wrappers.set(listener, wrapper);
    }
    return wrapper;
  }
}
