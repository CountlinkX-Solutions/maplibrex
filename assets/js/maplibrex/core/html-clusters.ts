/**
 * HtmlClusters - the clusters of a `<.geojson_layer cluster>` drawn as HTML (#194)
 *
 * With a `:cluster` slot, the component renders the slot once, as HTML text,
 * in `data-cluster-template`. This class parses it into a `<template>`
 * (inert: nothing in it runs, loads or mounts) and, for each cluster
 * MapLibre shows, puts a copy of it on the map as a MapLibre `Marker` at the
 * cluster's position, in an element of its own, `.maplibrex-cluster` (the
 * marker's root element, which MapLibre positions), filled from the
 * cluster's properties (`fill`):
 *
 * - `data-cluster-text="<property>"`: the element's text is the property,
 *   set as text (`textContent`), never as HTML;
 * - `data-cluster-show="<property>"`: the element shows only when the
 *   property is truthy (not `0`, `false`, `""`, missing); otherwise it is
 *   `hidden`, with `display: none !important` so that a stylesheet's
 *   `display` does not show it again, out of the accessibility tree too;
 * - every property is a CSS custom property on the root element,
 *   `--cluster-<property, underscores as dashes>`: a number as it is, a
 *   string as a quoted CSS string, `true`/`false` as `1`/`0`; a property
 *   whose name is not made of letters, digits, `_` and `-` gets none;
 * - an `aria-label` on the template's root element has `{<property>}`
 *   replaced by the property, as text.
 *
 * The template's root element is its top level when that is one element
 * (whitespace aside): the marker is then marked `SINGLE_ROOT`, for the
 * focus ring of `maplibrex.css`, drawn around that element, and the
 * element's `aria-label` names the marker. With bare text, text and
 * elements, or several elements at the top level, the ring goes around the
 * marker's own box, and the marker has the default name.
 *
 * Interaction. A click on a cluster, anywhere in its element, is the
 * layer's own click on that cluster (`onClick`): the layer pushes
 * `layer:feature_clicked` when its `events` ask for it, and opens the
 * cluster with `clusterExpandOnClick`. The feature is the cluster as
 * GeoJSON (`type`, `id`, `geometry`, `properties`), and `lngLat` and
 * `point` are the cluster's position. The root element is named by the
 * `aria-label` of the template's root element, filled, if it has one, or
 * `Cluster of <point_count> points`. With `expand`, it is a button: in the tab order
 * (`tabindex="0"`, `role="button"`), opened with Enter or Space. Without,
 * it is an image (`role="img"`), whose name a screen reader reads rather
 * than its content's text. When a marker that has the focus goes (opened,
 * the cluster broke apart), the map's canvas takes the focus, so that the
 * arrow keys move the map and the next Tab goes on from it, rather than
 * the page's body.
 *
 * Keeping in step. The markers are worked out again (`update`) at most once
 * a frame (core/frame-loop.ts), after any of the map's `move`, its
 * `moveend`, and the `sourcedata` of the layer's source: as the camera
 * moves the tiles that cover the view change, and new data or cluster
 * options cluster the points again. An update asks MapLibre for the
 * source's features in those tiles (`querySourceFeatures`, the same on
 * maplibre-gl 5 and 6), takes the clusters among them (`clusterOf`,
 * core/layer-clusters.ts), each once (a cluster near a tile's edge is in
 * the next tile's buffer too), and compares them by cluster id with the
 * markers shown: a cluster that stays keeps its marker and element, which
 * is filled again only when its properties changed, and moved only when
 * its position did; one gone loses its marker; one new gets one. So a frame
 * in which nothing changed costs the query and a lookup per cluster, and no
 * DOM work.
 *
 * Only near the view. MapLibre moves every marker on every frame the camera
 * moves, and the browser restyles it: that is what HTML clusters cost while
 * the map moves, per marker. The loaded tiles reach past the view, far at a
 * zoom between two tile levels, so a cluster gets a marker only while its
 * position is in the canvas or within VIEW_MARGIN pixels of it: the half
 * width of a marker of up to 64 pixels across, plus the two frames a new
 * marker may take to appear (one to hear of the move, one to be updated),
 * at up to about 1,000 pixels a second, so that a marker does not pop in at
 * the edge during a pan. Nothing is asked while the source is not on the map, its style
 * is changing or its tiles are loading (`isSourceLoaded`): the markers stay
 * as they are until it has loaded, which its `sourcedata` says.
 *
 * The markers go with the map (a map removed takes them; the map rendered
 * again under its id gets them again), with a template removed, and with
 * `destroy()`. A new template fills the markers shown again.
 */

import * as maplibregl from 'maplibre-gl';
import type { Map } from 'maplibre-gl';
import { sameJSON } from './feature-diff';
import { onEveryFrame } from './frame-loop';
import { clusterOf, pointOf } from './layer-clusters';
import { followMap } from './map-manager';
import { isStyleChanging } from './style-change';

/** A cluster as the layer gives it on a click: GeoJSON, its id its `cluster_id`. */
export interface ClusterFeature {
  type: 'Feature';
  id: number;
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: Record<string, unknown>;
}

/** Where a click on a cluster is: the cluster's position, and where the map draws it. */
export interface ClusterClick {
  lngLat: [number, number];
  point: [number, number];
}

export interface HtmlClustersOptions {
  /** The layer's GeoJSON source, whose clusters are shown. */
  sourceId: string;
  /** A click, or Enter, on a cluster: the layer's own click on it. */
  onClick(feature: ClusterFeature, map: Map, at: ClusterClick): void;
}

/** How the markers answer the pointer and the keyboard. */
export interface ClusterSettings {
  /** The layer opens a cluster on a click: the marker is a button. */
  expand: boolean;
  /** The CSS cursor over a marker, if any. */
  cursor?: string;
}

/** A cluster shown: its marker, its element, and what it was last filled from. */
interface Shown {
  marker: maplibregl.Marker;
  element: HTMLElement;
  feature: ClusterFeature;
  /** The custom properties set on the element. */
  variables: string[];
}

/** The default accessible name of a cluster. */
const defaultLabel = (properties: Record<string, unknown>) => `Cluster of ${String(properties.point_count)} points`;

/** How far past the canvas, in pixels, a cluster still gets a marker (see the module comment). */
export const VIEW_MARGIN = 100;

/** The class of a marker whose template's top level is one element, around which `maplibrex.css` draws the focus ring. */
export const SINGLE_ROOT = 'maplibrex-cluster-single-root';

/**
 * Whether the top level of `template` is one element: no other element,
 * and no text but whitespace (HEEx renders a slot with whitespace around).
 */
function hasSingleRoot(template: HTMLTemplateElement): boolean {
  let elements = 0;
  for (const node of template.content.childNodes) {
    if (node.nodeType === Node.ELEMENT_NODE) elements++;
    else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return false;
  }
  return elements === 1;
}

/**
 * `filter` with the clusters left out, for a layer whose clusters are drawn
 * as HTML: in the filter's own syntax, legacy (`["!has", "point_count"]`)
 * or expression (`["!", ["has", "point_count"]]`), as MapLibre takes no
 * mix of the two. No filter leaves out the clusters alone.
 */
export function withoutClusters(filter: unknown): unknown {
  if (filter === undefined || filter === null) return ['!', ['has', 'point_count']];
  return isExpressionFilter(filter) ? ['all', ['!', ['has', 'point_count']], filter] : ['all', ['!has', 'point_count'], filter];
}

/**
 * Whether `filter` is written as an expression rather than in the legacy
 * filter syntax, by the rules the MapLibre style specification gives
 * (`isExpressionFilter`, @maplibre/maplibre-gl-style-spec `feature_filter`):
 * the legacy operators `!has`, `!in` and `none`; `has` of `$id` or `$type`;
 * `in` and the comparisons of a key and a value (`["==", "state", "alarm"]`);
 * `all` and `any` of legacy filters.
 */
function isExpressionFilter(filter: unknown): boolean {
  if (filter === true || filter === false) return true;
  if (!Array.isArray(filter) || filter.length === 0) return false;
  const [operator, ...args] = filter;
  switch (operator) {
    case 'has':
      return args.length >= 1 && args[0] !== '$id' && args[0] !== '$type';
    case 'in':
      return args.length >= 2 && (typeof args[0] !== 'string' || Array.isArray(args[1]));
    case '!in':
    case '!has':
    case 'none':
      return false;
    case '==':
    case '!=':
    case '>':
    case '>=':
    case '<':
    case '<=':
      return args.length !== 2 || Array.isArray(args[0]) || Array.isArray(args[1]);
    case 'any':
    case 'all':
      return args.every((member) => typeof member === 'boolean' || isExpressionFilter(member));
    default:
      return true;
  }
}

/** The text of a property for `data-cluster-text`: none for a missing one. */
const textOf = (value: unknown) => (value === undefined || value === null ? '' : String(value));

/** The CSS custom property a cluster property is set as, if its name makes one. */
const variableOf = (property: string) => (/^[A-Za-z0-9_-]+$/.test(property) ? `--cluster-${property.replace(/_/g, '-')}` : undefined);

/** The value of a cluster property as a CSS custom property, if it has one (see the module comment). */
function cssValueOf(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined;
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'string') return `"${value.replace(/[\\"]/g, (c) => `\\${c}`).replace(/\n/g, '\\a ')}"`;
  return undefined;
}

/** `text` with each `{property}` replaced by that property of the cluster, as text. */
const filled = (text: string, properties: Record<string, unknown>) =>
  text.replace(/\{([A-Za-z0-9_-]+)\}/g, (whole, name: string) => (name in properties ? textOf(properties[name]) : whole));

/** The cluster `feature` of a query is, as the layer shows and gives it; undefined for any other feature. */
function clusterFeatureOf(feature: unknown): ClusterFeature | undefined {
  const cluster = clusterOf(feature);
  const position = pointOf(feature);
  if (!cluster || !position) return undefined;
  return {
    type: 'Feature',
    id: cluster.clusterId,
    geometry: { type: 'Point', coordinates: position },
    properties: { ...(feature as { properties: Record<string, unknown> }).properties }
  };
}

export class HtmlClusters {
  private readonly shown = new globalThis.Map<number, Shown>();
  private template?: HTMLTemplateElement;
  private html?: string;
  private settings: ClusterSettings = { expand: false };
  private map?: Map;
  /** Stops the update asked for the next frame, while one is. */
  private stopFrame?: () => void;
  private readonly stopFollowing: () => void;
  private destroyed = false;

  constructor(
    mapId: string,
    private readonly options: HtmlClustersOptions
  ) {
    const schedule = () => this.schedule();
    const onSourceData = (event: { sourceId?: unknown }) => {
      if (event?.sourceId === options.sourceId) this.schedule();
    };
    this.stopFollowing = followMap(mapId, (map) => {
      this.map = map;
      map.on('move', schedule);
      map.on('moveend', schedule);
      map.on('sourcedata', onSourceData);
      this.schedule();
      return () => {
        map.off('move', schedule);
        map.off('moveend', schedule);
        map.off('sourcedata', onSourceData);
        this.clear();
        this.map = undefined;
      };
    });
  }

  /** The markers shown, by cluster id; for tests. */
  get size(): number {
    return this.shown.size;
  }

  /** The template, the HTML the slot rendered: a new one fills the markers shown again. */
  setTemplate(html: string): void {
    if (this.destroyed || html === this.html) return;
    this.html = html;
    const template = document.createElement('template');
    template.innerHTML = html;
    this.template = template;
    for (const shown of this.shown.values()) this.fill(shown);
    this.schedule();
  }

  /** How the markers answer the pointer and the keyboard, applied to those shown too. */
  setSettings(settings: ClusterSettings): void {
    if (settings.expand === this.settings.expand && settings.cursor === this.settings.cursor) return;
    this.settings = { ...settings };
    for (const shown of this.shown.values()) this.applySettings(shown);
  }

  /** Take every marker off and stop following the map. Idempotent. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopFrame?.();
    this.stopFrame = undefined;
    this.stopFollowing();
    this.clear();
  }

  /** Work the markers out again on the next frame, once however often asked. */
  private schedule(): void {
    if (this.destroyed || this.stopFrame) return;
    const stop = onEveryFrame(() => {
      stop();
      this.stopFrame = undefined;
      this.update();
    });
    this.stopFrame = stop;
  }

  /** Bring the markers in line with the clusters MapLibre shows now (see the module comment). */
  private update(): void {
    const map = this.map;
    const { sourceId } = this.options;
    if (!map || !this.template || isStyleChanging(map) || !map.getSource(sourceId) || !map.isSourceLoaded(sourceId)) return;

    const canvas = map.getCanvas();
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const near = ([lng, lat]: [number, number]) => {
      const { x, y } = map.project([lng, lat]);
      return x >= -VIEW_MARGIN && x <= width + VIEW_MARGIN && y >= -VIEW_MARGIN && y <= height + VIEW_MARGIN;
    };
    const clusters = new globalThis.Map<number, ClusterFeature>();
    for (const feature of map.querySourceFeatures(sourceId)) {
      const cluster = clusterFeatureOf(feature);
      if (cluster && !clusters.has(cluster.id) && near(cluster.geometry.coordinates)) clusters.set(cluster.id, cluster);
    }

    for (const [id, shown] of this.shown) {
      if (!clusters.has(id)) this.remove(shown);
    }
    for (const [id, feature] of clusters) {
      const shown = this.shown.get(id);
      if (!shown) {
        this.add(map, feature);
        continue;
      }
      const before = shown.feature;
      shown.feature = feature;
      if (!sameJSON(before.properties, feature.properties)) this.fill(shown);
      const [lng, lat] = feature.geometry.coordinates;
      const [lngBefore, latBefore] = before.geometry.coordinates;
      if (lng !== lngBefore || lat !== latBefore) shown.marker.setLngLat([lng, lat]);
    }
  }

  /** Put a marker for the cluster `feature` on `map`. */
  private add(map: Map, feature: ClusterFeature): void {
    const element = document.createElement('div');
    element.className = 'maplibrex-cluster';
    element.dataset.clusterId = String(feature.id);
    const marker = new maplibregl.Marker({ element });
    const shown: Shown = { marker, element, feature, variables: [] };
    const id = feature.id;
    const open = () => {
      const current = this.shown.get(id);
      if (current && this.map) this.click(this.map, current.feature);
    };
    element.addEventListener('click', open);
    element.addEventListener('keydown', (event) => {
      if (!this.settings.expand || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      open();
    });
    this.fill(shown);
    this.shown.set(id, shown);
    marker.setLngLat(feature.geometry.coordinates).addTo(map);
    // After `addTo`: maplibre-gl 5 gives any marker it adds `role="button"` and `aria-label="Map marker"`
    // when it has none (6 gives them to its default pin alone); a cluster is a button only with `expand`,
    // and keeps its own name.
    this.applySettings(shown);
  }

  private click(map: Map, feature: ClusterFeature): void {
    const lngLat = feature.geometry.coordinates;
    const { x, y } = map.project(lngLat);
    this.options.onClick(feature, map, { lngLat: [...lngLat], point: [x, y] });
  }

  /** Fill the element of `shown` with a new copy of the template, from its cluster's properties. */
  private fill(shown: Shown): void {
    const { element } = shown;
    const { properties } = shown.feature;
    const template = this.template;
    if (!template) return;
    element.replaceChildren(template.content.cloneNode(true));
    element.classList.toggle(SINGLE_ROOT, hasSingleRoot(template));

    for (const target of element.querySelectorAll<HTMLElement>('[data-cluster-text]')) {
      target.textContent = textOf(properties[target.dataset.clusterText ?? '']);
    }
    for (const target of element.querySelectorAll<HTMLElement>('[data-cluster-show]')) {
      if (properties[target.dataset.clusterShow ?? '']) continue;
      target.hidden = true;
      target.style.setProperty('display', 'none', 'important');
    }
    const root = element.firstElementChild;
    const label = root?.getAttribute('aria-label');
    if (root && label !== null && label !== undefined) root.setAttribute('aria-label', filled(label, properties));

    const variables: string[] = [];
    for (const [property, value] of Object.entries(properties)) {
      const variable = variableOf(property);
      const css = cssValueOf(value);
      if (!variable || css === undefined) continue;
      element.style.setProperty(variable, css);
      variables.push(variable);
    }
    for (const variable of shown.variables) if (!variables.includes(variable)) element.style.removeProperty(variable);
    shown.variables = variables;
    element.setAttribute('aria-label', this.labelOf(shown));
  }

  /** The accessible name of the cluster of `shown` (see the module comment): the root element's label, filled, only when that element is the template's whole top level. */
  private labelOf(shown: Shown): string {
    const template = this.template;
    const label = template && hasSingleRoot(template) ? template.content.firstElementChild?.getAttribute('aria-label') : undefined;
    const { properties } = shown.feature;
    return label ? filled(label, properties) : defaultLabel(properties);
  }

  private applySettings(shown: Shown): void {
    const { element } = shown;
    const { expand, cursor } = this.settings;
    if (expand) {
      element.tabIndex = 0;
    } else {
      element.removeAttribute('tabindex');
    }
    element.setAttribute('role', expand ? 'button' : 'img');
    element.setAttribute('aria-label', this.labelOf(shown));
    element.style.cursor = cursor ?? '';
  }

  /**
   * Take the marker of `shown` off the map. If it had the focus, the map's
   * canvas takes it (see the module comment), not the page's body.
   */
  private remove(shown: Shown): void {
    const focused = shown.element.contains(document.activeElement);
    shown.marker.remove();
    this.shown.delete(shown.feature.id);
    const canvas = this.map?.getCanvas();
    if (focused && canvas?.isConnected) canvas.focus({ preventScroll: true });
  }

  /** Take every marker off the map. */
  private clear(): void {
    for (const shown of [...this.shown.values()]) this.remove(shown);
  }
}
