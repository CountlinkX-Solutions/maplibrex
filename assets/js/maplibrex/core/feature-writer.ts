/**
 * FeatureWriter - gives a GeoJSON source its data, sending only what changed
 * when the features have ids (#137)
 *
 * GeoJSONLayerHook keeps its source with a ManagedSource, which adds it,
 * replaces it, puts it back after a style change, and applies a change of
 * data in place. This class makes that last write (`write`, the in-place
 * update of `data`), and hears of the others (`added`): it keeps what the
 * source object holds, by id, as it last gave it, and sends the next data
 * as the difference from that (core/feature-diff.ts) with `updateData`, or
 * whole with `setData`:
 *
 * - a difference when the data the source holds and the new data are both
 *   FeatureCollections whose features have ids of their own, under the same
 *   `promoteId`, without `generateId` (MapLibre then numbers the features
 *   itself, and the data's ids do not address them), on a source that
 *   ManagedSource added (one taken over, #46, may hold anything), and when
 *   the difference touches no more than REPLACE_SHARE of the features;
 * - otherwise all of it, as before 0.6.0.
 *
 * Waiting for MapLibre. While its worker works on data it was given, the
 * source is not `loaded()`, and MapLibre merges the differences it gets
 * meanwhile (`mergeSourceDiffs`, `src/source/geojson_source_diff.ts`). In
 * maplibre-gl 5.24.1 and 6.5.0 that merge goes wrong: it keys the features
 * added by their `id` even under `promoteId`, so that features added
 * without one collapse into one, and one added then removed stays; it
 * keeps an update made before an addition of the same id, which then
 * applies over the added feature; and it throws for an update that removes
 * properties after one that changed none (6.20.0 merges right). So a write
 * by id never goes to a busy source: it waits until the source says it is
 * done (its `sourcedata`, `sourceData`), and the writes made meanwhile go
 * as one difference. Data without ids goes at once, as before 0.6.0:
 * MapLibre keeps the last one given.
 *
 * Not during `metadata`. Once its worker is done with a write, the source
 * fires `metadata`, then `content`, on which the tile manager marks the
 * write's tiles to reload (`GeoJSONSource._dispatchWorkerUpdate`,
 * maplibre-gl 5.15.0 and 6.5.0; `_onWorkerUpdateResult`, 6.20.0), and
 * reports itself done during both. A write sent during `metadata` reaches
 * the worker before those tiles are marked: maplibre-gl 6.20.0 then kept
 * drawing the write before it, until the next one. What waits goes on
 * `content`, or any later event of the source (`sourceData`).
 *
 * Writes of others. The JavaScript API guide lets an application's code give
 * a component's source data of its own, which then lasts until the next
 * render that changes the data. A difference from what this class gave would
 * then be wrong. A write of this class starts its load at once (it only
 * writes by id to a source that is done), so a load of the source that does
 * not come from one (`loading`, for its `sourcedataloading`) is someone
 * else's: what the source holds is no longer known, and the next write goes
 * whole.
 *
 * maplibre-gl 5.0.0 keeps only the data last given whole, and its
 * `setClusterOptions` gives the worker that again, without the differences
 * sent since: new cluster options go after all of the data
 * (`clusterOptions`). Later versions keep their data up to date, and that
 * write is one replacement on a rare change.
 *
 * For later features (#138, #140), internal: `onMoves` tells which features
 * of the data moved, came or went, before the source gets the new data
 * (with the properties a listener watches, a feature whose value of one of
 * them changed counts as moved; and data whose features have no ids of
 * their own has no features by id, so they all went), and `draw` draws
 * features at other geometries than their data's (a point on its way to
 * the position the data gives it), and with other values of some of their
 * properties, with a difference of those features only; the data stays as
 * it is, and a style change keeps them drawn as they were drawn.
 *
 * And for a trail of the layer's points (#140): `onDrawn` tells which
 * features may be drawn somewhere else, those of new data that moved, came
 * or went (after the move listeners drew theirs) and those `draw` drew, and
 * `drawnGeometry` gives the geometry a feature is drawn with now. Nothing
 * works that out while nothing listens.
 *
 * Paced writes (#181). While a layer moves its points, `pace` gives the
 * writer the pacing of core/render-pacing.ts: then a write also waits, after
 * the last one, for a render of the map that saw the source settled, and
 * what waits goes as one write when the pacing lets it go. Without one, as
 * for a layer without `transition`, a write waits only for the source to be
 * done.
 *
 * What MapLibre shows (#172). A write reaches the screen once MapLibre's
 * worker is done with it and the source's tiles have loaded again: until
 * then the map shows what the source held before. While something listens
 * (`onShown`), this class keeps, for the writes MapLibre may not show yet,
 * how the source held the features they changed before them, and
 * `shownGeometry` gives the geometry MapLibre shows; `shownIf` hears that
 * the source settled, its writes then shown, and tells the listeners which
 * features MapLibre may show somewhere else. A source put on the map anew
 * shows the features where they were last shown until it settles, and
 * shows none before its first data.
 */

import type { SourceSpec } from './managed-source';
import type { PacedWrites } from './render-pacing';
import {
  type Drawing,
  type Feature,
  type FeatureId,
  type FeatureMove,
  type Geometry,
  diffFeatures,
  drawnAt,
  featureMoves,
  indexFeatures
} from './feature-diff';

/**
 * The share of the features past which a difference costs MapLibre more
 * than all of the data. Measured in headless Chromium 1255 with SwiftShader
 * (software WebGL), maplibre-gl 6.20.0, on a source of 10,000 points all in
 * view, a share of them moved, from the call to the source loaded again,
 * tiles included (median of 5): `updateData` against `setData`, 77 against
 * 100 ms at 1%, 99 against 101 ms at 40%, 108 against 107 ms at 50%, 168
 * against 124 ms at 60%, 167 against 136 ms at 100%. With 1,000 points the
 * two were within each other's noise (6 to 17 ms) at every share.
 */
export const REPLACE_SHARE = 0.5;

/** Called with what moved, came or went, by id. */
export type MoveListener = (moves: readonly FeatureMove[]) => void;

/** Called with the ids of the features that may be drawn somewhere else; `undefined`: any of them may be (the ids changed meaning). */
export type DrawnListener = (ids: readonly FeatureId[] | undefined) => void;

/** Called with the ids of the features MapLibre may show somewhere else now; `undefined`: any of them (#172). */
export type ShownListener = (ids: readonly FeatureId[] | undefined) => void;

/** A listener, and the properties whose change it hears of as a move. */
interface Listening {
  listener: MoveListener;
  properties: readonly string[];
}

const NO_FEATURES: ReadonlyMap<FeatureId, Feature> = new Map();

/** What a source object holds, by id, as this class last gave it. */
interface Held {
  source: object;
  promoteId?: string;
  /** The data's index itself, until features drawn otherwise make it a copy of its own (`own`). */
  features: ReadonlyMap<FeatureId, Feature>;
  own: boolean;
  /** Differences went to it since its data was last given whole. */
  diffed: boolean;
}

/**
 * The writes MapLibre may not show yet (#172), and how it shows the
 * features meanwhile: as the source held them before those writes.
 */
interface Unshown {
  /** The geometry of each feature written by id, as the source held it before. */
  ids: Map<FeatureId, Geometry | null | undefined>;
  /** Every feature as the source held it before a write of all of them; those of `ids` excepted. */
  base?: ReadonlyMap<FeatureId, Feature>;
}

const promoteIdOf = (spec: SourceSpec) => (typeof spec.promoteId === 'string' ? spec.promoteId : undefined);

/** The features of the data of `spec` by id, when MapLibre finds its features by those ids. */
const indexOf = (spec: SourceSpec) => (spec.generateId ? undefined : indexFeatures(spec.data, promoteIdOf(spec)));

const isBusy = (source: any) => typeof source.loaded === 'function' && source.loaded() === false;

export class FeatureWriter {
  /** The source specification last given: its data is the layer's. */
  private spec?: SourceSpec;
  private held?: Held;
  /** New data waits for the source to be done. */
  private dataWaits = false;
  /** Features drawn otherwise than their data, by id. */
  private readonly drawn = new Map<FeatureId, Drawing>();
  /** The ids of those whose drawing waits. */
  private readonly drawnWaits = new Set<FeatureId>();
  private readonly moveListeners = new Set<Listening>();
  private readonly drawnListeners = new Set<DrawnListener>();
  /** One of this class's writes is in progress. */
  private writing = false;
  /** The move listeners are being told; what they draw goes with the write that follows. */
  private telling = false;
  /** The pacing of the writes by the map's renders, while the layer moves its points (#181). */
  private paced?: PacedWrites;
  private readonly shownListeners = new Set<ShownListener>();
  /** While something listens for what MapLibre shows, the writes it may not show yet (#172). */
  private unshown?: Unshown;

  /**
   * @param ownSource the source object to write to apart from ManagedSource's
   *   updates, while there is one (`ManagedSource.ownSource`)
   */
  constructor(private readonly ownSource: () => unknown) {}

  /** ManagedSource put `source` on the map with `spec`: it holds all of that data. */
  added(source: unknown, spec: SourceSpec): void {
    this.take(spec);
    // The new source shows nothing until it settles: the features stay where they were last shown.
    this.unshownAll(this.heldBefore(spec));
    const features = indexOf(spec);
    this.held =
      features && typeof source === 'object' && source !== null
        ? { source, promoteId: promoteIdOf(spec), features, own: false, diffed: false }
        : undefined;
    this.dataWaits = false;
    // It has the data as it is: those drawn otherwise are drawn again.
    for (const id of this.drawn.keys()) this.drawnWaits.add(id);
    this.flush();
  }

  /** The in-place update of `data`: give `source` the data of `spec`. */
  write(source: any, spec: SourceSpec): void {
    this.take(spec);
    if (source !== this.ownSource() || !indexOf(spec)) {
      this.unshownAll(this.heldBefore(spec));
      this.held = undefined;
      this.dataWaits = false;
      this.send(() => source.setData(spec.data));
      return;
    }
    this.dataWaits = true;
    this.flush();
  }

  /** The in-place update of the cluster options: all of the data first, if differences went to `source`. */
  clusterOptions(source: any, options: unknown): void {
    const spec = this.spec;
    if (spec && this.held?.diffed && this.held.source === source) this.replace(source, spec);
    this.send(() => source.setClusterOptions(options));
  }

  /** The source started a load (`sourcedataloading`): if no write of this class started it, forget what it holds. */
  loading(event: { tile?: unknown } | undefined): void {
    // A tile load is not new data.
    if (this.writing || event?.tile) return;
    this.held = undefined;
  }

  /**
   * Draw the features of `drawings` as those say instead of as their data
   * has them, or, for `null`, as their data has them again. An id the data
   * does not have is kept for when it does.
   */
  draw(drawings: ReadonlyMap<FeatureId, Drawing | null>): void {
    for (const [id, drawing] of drawings) {
      if (drawing === null) {
        if (!this.drawn.delete(id)) continue;
      } else {
        this.drawn.set(id, drawing);
      }
      this.drawnWaits.add(id);
    }
    this.flush();
    // Drawn by a move listener: told with the moves of the data that follow.
    if (!this.telling && this.drawnListeners.size > 0) this.tellDrawn([...drawings.keys()]);
  }

  /**
   * Call `listener` each time features of the data move, come or go, or
   * change their value of one of `properties`, until the returned function
   * is called.
   */
  onMoves(listener: MoveListener, properties: readonly string[] = []): () => void {
    const own: Listening = { listener, properties: [...properties] };
    this.moveListeners.add(own);
    return () => {
      this.moveListeners.delete(own);
    };
  }

  /**
   * Call `listener` each time features may be drawn somewhere else: with
   * their ids, or `undefined` when the ids changed meaning (a new
   * `promoteId`), until the returned function is called.
   */
  onDrawn(listener: DrawnListener): () => void {
    const own: DrawnListener = (ids) => listener(ids);
    this.drawnListeners.add(own);
    return () => {
      this.drawnListeners.delete(own);
    };
  }

  /**
   * Call `listener` each time MapLibre may show features somewhere else, a
   * write that changed them drawn (see `shownIf`), until the returned
   * function is called (#172). While none listens, nothing keeps track of
   * what MapLibre shows; from the first, the source is taken to show what
   * it holds.
   */
  onShown(listener: ShownListener): () => void {
    const own: ShownListener = (ids) => listener(ids);
    if (this.shownListeners.size === 0) this.unshown = undefined;
    this.shownListeners.add(own);
    return () => {
      if (this.shownListeners.delete(own) && this.shownListeners.size === 0) this.unshown = undefined;
    };
  }

  /**
   * The source is settled, if `settled()` says so: its worker done with
   * what it was given and its tiles loaded, so that MapLibre draws, from its
   * next render, what this class last gave it (#172). Asked only while a
   * write may not be shown yet, before anything else goes to the source.
   */
  shownIf(settled: () => boolean): void {
    const unshown = this.unshown;
    if (!unshown || !settled()) return;
    this.unshown = undefined;
    const ids = unshown.base ? undefined : [...unshown.ids.keys()];
    for (const listener of [...this.shownListeners]) {
      try {
        listener(ids);
      } catch (error) {
        console.error('[MaplibreX] Error in a listener of shown features:', error);
      }
    }
  }

  /**
   * The geometry MapLibre shows the feature `id` with now: as this class
   * gave it in the last write MapLibre has drawn, while something listens
   * (`onShown`), or as the source holds it otherwise; undefined for one the
   * source does not show, or holds data this class does not know (#172).
   */
  shownGeometry(id: FeatureId): Geometry | null | undefined {
    const unshown = this.unshown;
    if (unshown?.ids.has(id)) return unshown.ids.get(id);
    if (unshown?.base) return unshown.base.get(id)?.geometry;
    return this.held?.features.get(id)?.geometry;
  }

  /** The ids of the features of the data, when they have ids of their own. */
  ids(): Iterable<FeatureId> {
    return (this.spec && indexOf(this.spec)?.keys()) ?? [];
  }

  /** The geometry the feature `id` is drawn with now, drawn otherwise or as the data has it; undefined for one the data does not have. */
  drawnGeometry(id: FeatureId): Geometry | null | undefined {
    const feature = this.spec && indexOf(this.spec)?.get(id);
    if (!feature) return undefined;
    return this.drawn.get(id)?.geometry ?? feature.geometry;
  }

  /**
   * Pace the writes with `paced` (#181), or, with none, no longer: what
   * waited for the pacing then goes, if the source is done.
   */
  pace(paced: PacedWrites | undefined): void {
    if (paced === this.paced) return;
    this.paced = paced;
    if (!paced) this.flush();
  }

  /**
   * Whether a write would reach the source now: it is there, done with the
   * last one, and its pacing, if any, lets it go.
   */
  ready(): boolean {
    const source = this.ownSource();
    return source != null && this.spec !== undefined && !isBusy(source) && this.mayWrite();
  }

  /**
   * The source fired `event`, a `sourcedata` of its own: what waits for it
   * to be done goes now (`flush`), unless `event` is a write's `metadata`,
   * which comes before the write's tiles are marked to reload (see the
   * module comment).
   */
  sourceData(event: { sourceDataType?: unknown } | undefined): void {
    if (event?.sourceDataType === 'metadata') return;
    this.flush();
  }

  /**
   * Send what waits, if the source is there and done, and its pacing, if
   * any, lets it go; for `sourceData`, after each change, and when the
   * pacing lets it go.
   */
  flush(): void {
    if (this.telling || (!this.dataWaits && this.drawnWaits.size === 0)) return;
    const source = this.ownSource() as any;
    const spec = this.spec;
    if (!source || !spec || isBusy(source) || !this.mayWrite()) return;

    const to = indexOf(spec);
    const held = this.held;
    if (!to) {
      // Data not by id went at once; nothing can be drawn otherwise in it.
      this.drawnWaits.clear();
      return;
    }
    if (!held || held.source !== source || held.promoteId !== promoteIdOf(spec) || typeof source.updateData !== 'function') {
      this.replace(source, spec);
      return;
    }

    const whole = this.dataWaits;
    const ids = whole ? undefined : [...this.drawnWaits];
    const { diff, touched } = diffFeatures(held.features, to, this.drawn, ids);
    this.dataWaits = false;
    this.drawnWaits.clear();
    if (touched === 0) return;
    if (touched > REPLACE_SHARE * Math.max(held.features.size, to.size)) {
      this.replace(source, spec);
      return;
    }

    if (ids) {
      // Before the features held change, in place for a copy of the class's own.
      this.unshownIds(ids, held.features);
      const features = held.own ? (held.features as Map<FeatureId, Feature>) : new Map(held.features);
      for (const id of ids) {
        const feature = to.get(id);
        if (feature) {
          features.set(id, drawnAt(feature, this.drawn.get(id)));
        } else {
          features.delete(id);
        }
      }
      held.features = features;
      held.own = true;
    } else {
      this.unshownAll(held.features);
      held.own = this.drawn.size > 0;
      held.features = held.own ? this.drawnFeatures(to) : to;
    }
    held.diffed = true;
    this.send(() => source.updateData(diff));
  }

  /** Give `source` all of the data of `spec`, its features drawn as they are drawn. */
  private replace(source: any, spec: SourceSpec): void {
    this.unshownAll(this.heldBefore(spec));
    this.dataWaits = false;
    this.drawnWaits.clear();
    const index = indexOf(spec);
    let data = spec.data;
    if (index && this.drawn.size > 0) {
      const features = this.drawnFeatures(index);
      data = { ...(spec.data as object), features: [...features.values()] };
      this.held = { source, promoteId: promoteIdOf(spec), features, own: true, diffed: false };
    } else {
      this.held = index ? { source, promoteId: promoteIdOf(spec), features: index, own: false, diffed: false } : undefined;
    }
    this.send(() => source.setData(data));
  }

  /** The features of `index`, those drawn otherwise as they are drawn. */
  private drawnFeatures(index: ReadonlyMap<FeatureId, Feature>): Map<FeatureId, Feature> {
    const features = new Map(index);
    for (const [id, drawing] of this.drawn) {
      const feature = index.get(id);
      if (feature) features.set(id, drawnAt(feature, drawing));
    }
    return features;
  }

  /** What the source held before a write of all of `spec`'s data: the features under the same ids, or none. */
  private heldBefore(spec: SourceSpec): ReadonlyMap<FeatureId, Feature> {
    const held = this.held;
    return held && held.promoteId === promoteIdOf(spec) ? held.features : NO_FEATURES;
  }

  /**
   * A write of the features `ids` goes to the source, which held them as
   * `before`: MapLibre shows them so until it draws the write, or as it
   * showed them before an earlier write it has not drawn either (#172).
   */
  private unshownIds(ids: readonly FeatureId[], before: ReadonlyMap<FeatureId, Feature>): void {
    if (this.shownListeners.size === 0) return;
    const unshown: Unshown = (this.unshown ??= { ids: new Map() });
    if (unshown.base) return;
    for (const id of ids) {
      if (!unshown.ids.has(id)) unshown.ids.set(id, before.get(id)?.geometry);
    }
  }

  /** A write of all of the data goes to the source, which held `before`: MapLibre shows that until it draws the write (#172). */
  private unshownAll(before: ReadonlyMap<FeatureId, Feature>): void {
    if (this.shownListeners.size === 0) return;
    const unshown: Unshown = (this.unshown ??= { ids: new Map() });
    unshown.base ??= before;
  }

  private mayWrite(): boolean {
    return this.paced?.mayWrite() ?? true;
  }

  private send(write: () => unknown): void {
    this.writing = true;
    try {
      write();
    } finally {
      this.writing = false;
    }
    this.paced?.wrote();
  }

  /**
   * `spec` is the source's specification now: tell the move listeners what
   * moved in its data, then the drawn listeners which features they may
   * have drawn somewhere else.
   */
  private take(spec: SourceSpec): void {
    const previous = this.spec;
    this.spec = spec;
    if (this.moveListeners.size === 0 && this.drawnListeners.size === 0) return;
    const moved = this.tellMoves(previous, spec);
    if (this.drawnListeners.size === 0) return;
    // The ids find other features, or none, whatever the data: any feature may be drawn somewhere else.
    if (previous && (promoteIdOf(previous) !== promoteIdOf(spec) || !previous.generateId !== !spec.generateId)) {
      this.tellDrawn(undefined);
    } else if (moved.length > 0) {
      this.tellDrawn(moved);
    }
  }

  /**
   * Tell the move listeners what moved in the data from `previous` to
   * `spec`. Returns the ids of the features that moved, came or went, for
   * the drawn listeners, if any.
   */
  private tellMoves(previous: SourceSpec | undefined, spec: SourceSpec): FeatureId[] {
    if (previous?.data === spec.data) return [];
    if (previous && promoteIdOf(previous) !== promoteIdOf(spec)) return [];

    // Data without ids of their own has no features by id.
    const from = (previous && indexOf(previous)) || NO_FEATURES;
    const to = indexOf(spec) ?? NO_FEATURES;
    if (from.size === 0 && to.size === 0) return [];
    // The moves, once per set of properties watched.
    const found = new Map<string, FeatureMove[]>();
    const movesOf = (properties: readonly string[]) => {
      const key = JSON.stringify(properties);
      let moves = found.get(key);
      if (!moves) {
        moves = featureMoves(from, to, properties);
        found.set(key, moves);
      }
      return moves;
    };

    this.telling = true;
    try {
      for (const { listener, properties } of [...this.moveListeners]) {
        const moves = movesOf(properties);
        if (moves.length === 0) continue;
        try {
          listener(moves);
        } catch (error) {
          console.error('[MaplibreX] Error in a listener of feature moves:', error);
        }
      }
    } finally {
      this.telling = false;
    }
    return this.drawnListeners.size > 0 ? movesOf([]).map(({ id }) => id) : [];
  }

  private tellDrawn(ids: readonly FeatureId[] | undefined): void {
    for (const listener of [...this.drawnListeners]) {
      try {
        listener(ids);
      } catch (error) {
        console.error('[MaplibreX] Error in a listener of drawn features:', error);
      }
    }
  }
}
