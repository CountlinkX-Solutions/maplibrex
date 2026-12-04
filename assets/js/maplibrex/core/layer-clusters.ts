/**
 * Layer clusters - acting on a cluster of a `<.geojson_layer cluster>` (#178)
 *
 * What MapLibre gives, read in maplibre-gl 6.5.0 and 5.15.0 (`src/`), which
 * agree unless said otherwise:
 *
 * - A cluster under the pointer is a Point feature whose properties are
 *   `cluster: true`, `cluster_id`, `point_count` and
 *   `point_count_abbreviated` (a number below 1,000, a string such as
 *   `"1.2k"` above), with the results of `clusterProperties` beside them
 *   (`getClusterProperties`: @maplibre/geojson-vt 6.1.1
 *   `src/cluster-tile-index.ts` on 6, supercluster 8.0.1 on 5). Its id is
 *   its `cluster_id`, with `promoteId` too: the feature index falls back
 *   to it when the cluster has no such property (`FeatureIndex.getId`,
 *   `src/data/feature_index.ts` 323-334).
 * - `GeoJSONSource.getClusterExpansionZoom(clusterId)`,
 *   `getClusterChildren(clusterId)` and `getClusterLeaves(clusterId,
 *   limit, offset)` return promises, answered by the source's worker
 *   (`src/source/geojson_source.ts`: 6.5.0 371-418, 5.15.0 329-376).
 * - A cluster id names a cluster of the data and cluster options the
 *   worker had when the cluster was drawn: the index keeps every zoom, so
 *   it still answers after a zoom, but new data and new cluster options
 *   cluster the points again. For an id with no cluster, maplibre-gl 5
 *   refuses all three (`No cluster with the specified id.`); 6 refuses the
 *   children and the leaves (`No cluster with the specified id: <id>`) and
 *   answers the expansion zoom with a number worked out from the id,
 *   `(clusterId - points) % 32` (`getOriginZoom`). On a source that does
 *   not cluster, 6 answers `null`, and 5 refuses with a `TypeError` (its
 *   index has no cluster methods). A source removed asks the worker
 *   source of its id: none, a `TypeError`, or the one of a new source
 *   added under that id.
 * - 6 gives the expansion zoom as the zoom the cluster came from; 5 goes on
 *   down while a cluster has a single child, so it can answer a deeper one.
 *
 * Expansion. A layer with `clusterExpandOnClick` moves the camera, on a
 * click on a cluster, to the cluster's position at its expansion zoom, as
 * MapLibre's own example does, with `easeTo`, which MapLibre makes a jump
 * under `prefers-reduced-motion: reduce` as it is not `essential`. It asks
 * for the cluster's children too, which maplibre-gl 6 refuses for a
 * cluster it no longer has, so that such a click moves nothing on 6 as on
 * 5. The answer is dropped when, before it comes, the layer is gone, its
 * expansion turned off, or its source no longer the one asked: replaced,
 * or a style change in progress or done.
 */

import type { Map } from 'maplibre-gl';
import { logger } from './logger';

/** The cluster methods of MapLibre's `GeoJSONSource`, on maplibre-gl 5 and 6. */
export interface ClusterSource {
  getClusterExpansionZoom(clusterId: number): Promise<unknown>;
  getClusterChildren(clusterId: number): Promise<unknown>;
  getClusterLeaves(clusterId: number, limit: number, offset: number): Promise<unknown>;
}

/** A cluster a feature under the pointer is: its id and how many points it holds. */
export interface ClusterOf {
  clusterId: number;
  pointCount: number;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The cluster `feature` is, when it is one: `cluster: true`, with an integer `cluster_id` and a numeric `point_count`. */
export function clusterOf(feature: unknown): ClusterOf | undefined {
  const properties = isObject(feature) ? feature.properties : undefined;
  if (!isObject(properties) || properties.cluster !== true) return undefined;
  const { cluster_id: clusterId, point_count: pointCount } = properties;
  if (!Number.isInteger(clusterId) || typeof pointCount !== 'number') return undefined;
  return { clusterId: clusterId as number, pointCount };
}

/** The keys a click on `feature` adds to `layer:feature_clicked`: `cluster_id` and `point_count` for a cluster, none otherwise. */
export function clusterKeys(feature: unknown): { cluster_id?: number; point_count?: number } {
  const cluster = clusterOf(feature);
  return cluster ? { cluster_id: cluster.clusterId, point_count: cluster.pointCount } : {};
}

/** The position of the Point `feature`, if it is one. */
function pointOf(feature: unknown): [number, number] | undefined {
  const geometry = isObject(feature) ? feature.geometry : undefined;
  if (!isObject(geometry) || geometry.type !== 'Point' || !Array.isArray(geometry.coordinates)) return undefined;
  const [lng, lat] = geometry.coordinates;
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : undefined;
}

/**
 * Move the camera of `map` to the cluster `feature` of `source` at its
 * expansion zoom, once MapLibre answers, if `current()` says then that the
 * answer still applies (see the module comment). Nothing for a feature
 * that is not a cluster. Nothing throws: a refusal is logged for debugging.
 */
export function expandCluster(map: Map, source: ClusterSource, feature: unknown, current: () => boolean): void {
  const cluster = clusterOf(feature);
  const center = pointOf(feature);
  if (!cluster || !center) return;
  const { clusterId } = cluster;
  Promise.resolve()
    .then(() => Promise.all([source.getClusterExpansionZoom(clusterId), source.getClusterChildren(clusterId)]))
    .then(([zoom, children]) => {
      if (!current() || typeof zoom !== 'number' || !Number.isFinite(zoom) || !Array.isArray(children)) return;
      map.easeTo({ center, zoom });
    })
    .catch((error: unknown) => logger.debug(`[MaplibreX] Cluster ${clusterId} not expanded:`, error));
}
