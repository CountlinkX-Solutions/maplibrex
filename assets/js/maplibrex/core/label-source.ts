/**
 * LabelSource - the label points of `<.geojson_layer label_points>` (#174)
 *
 * Beside its own source, `"<id>-source"`, a layer with `label_points` keeps
 * a second GeoJSON source, `"<id>-labels"`: one Point inside each Polygon or
 * MultiPolygon feature of the data the layer shows, with that feature's id
 * and properties (core/label-points.ts), for a symbol layer to draw the
 * polygons' names from. Both names are a contract: an application's
 * `<.symbol_layer source_id="<id>-labels">` relies on this one.
 *
 * The source is kept by a ManagedSource, as the layer's own is: it waits for
 * the map and its style, comes back after a style change and on a map
 * rendered again, and `destroy()` removes it once no layer uses it. Its data
 * goes through a FeatureWriter of its own (core/feature-writer.ts): with
 * ids on the features, only the labels that changed, with `updateData`;
 * otherwise all of them, with `setData`. The labels source takes the
 * layer's `promoteId`, so that a label is the same feature, for feature
 * state and hover, as its polygon is in the layer's source, and its
 * `generateId`; never its clustering.
 *
 * Data given as a URL, which the browser fetches, gives no label points: the
 * library does not hold its features. The source then has none, and the
 * console says why, once.
 */

import { FeatureWriter } from './feature-writer';
import { LabelPoints } from './label-points';
import { ManagedSource, type SourceSpec } from './managed-source';

/** The id of the labels source of the layer `layerId`: a contract (see the module comment). */
export const labelSourceIdOf = (layerId: string) => `${layerId}-labels`;

/** What the labels source takes of the layer's source: how its features are found. */
export interface LabelIds {
  promoteId?: string;
  generateId?: boolean;
}

export class LabelSource {
  readonly id: string;
  private readonly points = new LabelPoints();
  private readonly source: ManagedSource;
  /** The console said why data given as a URL has no label points. */
  private warned = false;

  /**
   * Keep the labels source of the layer `layerId` on the map `mapId`, with
   * the label points of `data`, the data the layer shows.
   */
  constructor(
    mapId: string,
    private readonly layerId: string,
    data: unknown,
    ids: LabelIds
  ) {
    this.id = labelSourceIdOf(layerId);
    let managed: ManagedSource | undefined;
    const writer = new FeatureWriter(() => managed?.ownSource());
    this.source = new ManagedSource(mapId, this.id, this.specOf(data, ids), {
      label: `GeoJSON source "${this.id}"`,
      inPlace: { data: { method: 'setData', args: (spec) => [spec.data], apply: (source, spec) => writer.write(source, spec) } },
      onAdd: (added, spec) => writer.added(added, spec),
      listeners: {
        sourcedata: (e) => {
          try {
            // Labels that waited for MapLibre to be done with the last write go now; not during
            // `metadata`, before that write's tiles are marked to reload (`FeatureWriter.sourceData`).
            writer.sourceData(e);
          } catch (error) {
            console.error(`[MaplibreX] Error updating GeoJSON source "${this.id}":`, error);
          }
        },
        sourcedataloading: (e) => writer.loading(e)
      }
    });
    managed = this.source;
  }

  /** The layer shows `data`, its features found as `ids` say: the labels follow. */
  update(data: unknown, ids: LabelIds): void {
    this.source.update(this.specOf(data, ids));
  }

  /** Stop keeping the labels source: it goes once no layer uses it. */
  destroy(): void {
    this.source.destroy();
  }

  private specOf(data: unknown, { promoteId, generateId }: LabelIds): SourceSpec {
    const url = typeof data === 'string';
    if (url && !this.warned) {
      this.warned = true;
      console.warn(
        `[MaplibreX] <.geojson_layer id="${this.layerId}"> has label_points, and its data is a URL, which the ` +
          'browser fetches: the library does not hold its features, so it gives no label points. Give the data ' +
          'as a FeatureCollection for label points.'
      );
    }
    const spec: SourceSpec = { type: 'geojson', data: this.points.of(url ? undefined : data, promoteId) };
    if (promoteId) spec.promoteId = promoteId;
    if (generateId) spec.generateId = true;
    return spec;
  }
}
