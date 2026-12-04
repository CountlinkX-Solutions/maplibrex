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
 *
 * Leaves. A LiveView asks for the points of a cluster with
 * `layer:cluster_leaves` (`layer_id`, `cluster_id`, and optionally `limit`,
 * 10, `offset`, 0, and `ref`, any JSON value, echoed back), or the DOM
 * event of the same command; the layer answers with
 * `layer:cluster_leaves_loaded`, pushed whatever its `events` list says,
 * as the application asked for it (`pushAnswer`, core/push.ts). The answer
 * carries the request's `cluster_id`, `limit`, `offset` and `ref`, and
 * `features`, or, when MapLibre cannot answer, `error`, a short text. Each
 * leaf goes as a GeoJSON Feature of `type`, `geometry`, `properties` and,
 * when it has one, `id`, the same on both majors: 5 gives the feature as
 * the data has it, 6 remakes it from its index (its Point through its
 * projection and back, without an altitude) with the id it took for it,
 * the `promoteId` property or its place in the data with `generateId`. So
 * the layer gives the id MapLibre addresses the feature by: the
 * `promoteId` property, the feature's own `id` without it, and none with
 * `generateId`, whose ids follow the order of the data. Nothing caps the
 * number of leaves. An answer for a layer removed meanwhile is dropped;
 * one for a source that is no longer the one asked is an error.
 */

import type { Map } from 'maplibre-gl';
import { otherKeys, shown } from './feature-state-table';
import { CLUSTER_LEAVES, CLUSTER_LEAVES_LOADED, refuse } from './layer-pushes';
import { logger } from './logger';
import { type EventPusher, pushAnswer } from './push';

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

/** The keys `layer:cluster_leaves` takes. */
const LEAVES_KEYS = ['layer_id', 'cluster_id', 'limit', 'offset', 'ref'] as const;

/** A request for the leaves of a cluster, read from a `layer:cluster_leaves` payload. */
export interface LeavesRequest {
  clusterId: number;
  limit: number;
  offset: number;
  /** The `ref` to echo back, when the payload has one, whatever its value. */
  ref?: { value: unknown };
}

const isCount = (value: unknown, least: number): value is number => Number.isInteger(value) && (value as number) >= least;

/** The request a `layer:cluster_leaves` payload makes, or why it makes none. */
export function readLeavesRequest(payload: unknown): LeavesRequest | string {
  const other = otherKeys(payload, LEAVES_KEYS);
  if (other) return other;
  const given = payload as Record<string, unknown>;
  const { cluster_id: clusterId, limit = 10, offset = 0 } = given;
  if (!isCount(clusterId, 0)) return `cluster_id must be the id of a cluster, a non-negative integer, got ${shown(clusterId)}`;
  if (!isCount(limit, 1)) return `limit must be a positive integer, got ${shown(given.limit)}`;
  if (!isCount(offset, 0)) return `offset must be a non-negative integer, got ${shown(given.offset)}`;
  return { clusterId, limit, offset, ...('ref' in given ? { ref: { value: given.ref } } : {}) };
}

/** How the features of a layer get their ids: from a property, numbered in order, or their own. */
export interface LeafIds {
  promoteId?: string;
  generateId?: boolean;
}

/** `feature`, a leaf as MapLibre gives it, as the layer answers it (see the module comment). */
export function leafOf(feature: unknown, ids: LeafIds): Record<string, unknown> {
  const given = isObject(feature) ? feature : {};
  const properties = isObject(given.properties) ? given.properties : null;
  const leaf: Record<string, unknown> = { type: 'Feature', geometry: given.geometry ?? null, properties };
  if (ids.generateId) return leaf;
  const id = ids.promoteId ? properties?.[ids.promoteId] : given.id;
  if (typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id))) leaf.id = id;
  return leaf;
}

/** What the leaves of a cluster need of its layer. */
export interface LeavesLayer {
  layerId: string;
  /** Whether the layer's source clusters its points, now. */
  clustered(): boolean;
  /** The layer's own source object on the map, while it has one there and no style change is in progress. */
  source(): ClusterSource | undefined;
  /** Whether the layer is still mounted, the one that was asked. */
  mounted(): boolean;
  /** How its features get their ids, now. */
  ids(): LeafIds;
  /** The layer's hook, which pushes the answer. */
  hook: EventPusher;
}

/** The short texts of the answers MapLibre could not give. */
export const LEAVES_ERRORS = {
  notClustered: 'the layer is not clustered',
  notOnMap: 'the layer is not on the map',
  noCluster: 'no cluster with that id',
  sourceChanged: "the layer's source changed before MapLibre answered"
} as const;

/** The message of `error`, as MapLibre's errors carry one. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error';

/**
 * Answer the `layer:cluster_leaves` payload `payload` for `layer` (see the
 * module comment): refused with a log line when it is not one the command
 * takes; otherwise answered with `layer:cluster_leaves_loaded`, once
 * MapLibre answers, or at once when the layer cannot ask it.
 */
export function askLeaves(layer: LeavesLayer, payload: unknown): void {
  const request = readLeavesRequest(payload);
  if (typeof request === 'string') {
    refuse(CLUSTER_LEAVES, layer.layerId, request);
    return;
  }
  const { clusterId, limit, offset, ref } = request;
  const answer = (outcome: { features: unknown[] } | { error: string }): void => {
    pushAnswer(layer.hook, CLUSTER_LEAVES_LOADED, {
      layer_id: layer.layerId,
      layerId: layer.layerId,
      cluster_id: clusterId,
      limit,
      offset,
      ...(ref ? { ref: ref.value } : {}),
      ...outcome
    });
  };

  if (!layer.clustered()) {
    answer({ error: LEAVES_ERRORS.notClustered });
    return;
  }
  const source = layer.source();
  if (!source) {
    answer({ error: LEAVES_ERRORS.notOnMap });
    return;
  }
  // Whether the answer still applies when it comes: not for a layer gone, nor a source that is not the one asked.
  const applies = (): boolean => {
    if (!layer.mounted()) return false;
    if (layer.source() === source) return true;
    answer({ error: LEAVES_ERRORS.sourceChanged });
    return false;
  };
  Promise.resolve()
    .then(() => source.getClusterLeaves(clusterId, limit, offset))
    .then(
      (leaves) => {
        if (!applies()) return;
        if (Array.isArray(leaves)) {
          const ids = layer.ids();
          answer({ features: leaves.map((leaf) => leafOf(leaf, ids)) });
        } else {
          answer({ error: LEAVES_ERRORS.notClustered });
        }
      },
      (error: unknown) => {
        if (!applies()) return;
        const message = messageOf(error);
        logger.debug(`[MaplibreX] No leaves of cluster ${clusterId} of layer "${layer.layerId}":`, error);
        answer({ error: /no cluster with the specified id/i.test(message) ? LEAVES_ERRORS.noCluster : message });
      }
    )
    .catch((error: unknown) => console.error(`[MaplibreX] Error answering ${CLUSTER_LEAVES} for layer "${layer.layerId}":`, error));
}
