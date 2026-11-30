/**
 * The deck.gl overlay of a map, shared by every `<.deckgl_layer>` on it.
 *
 * deck.gl draws on a MapLibre map through a MapLibreOverlay, a map control,
 * and allows one interleaved overlay per map: a second one throws (#11). So
 * the components on a map draw through one overlay, keyed by the map, as
 * MapLibreOverlay keys its own state:
 *
 * - the first layer put on a map creates the overlay and adds it to the map;
 * - each component puts in one layer, which it replaces when it changes;
 * - the last layer to come out takes the overlay off the map, which
 *   finalizes it, so a later layer gets a new one.
 *
 * The overlay draws the layers in the order of their components in the page,
 * so that a layer drawn in the same place as another (on top of the map, or
 * under the same `beforeId`) is drawn over it when its component comes later.
 * A component out of the page, about to be destroyed, comes after the others.
 *
 * Picking stays with each layer: deck.gl calls the picking callbacks of the
 * layer it picked, which push through that layer's component. The overlay
 * has none of its own.
 */

import type { MapLibreOverlay } from '@deck.gl/maplibre';
import type { Layer } from '@deck.gl/core';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { requireDeckGL } from './deckgl-lazy-loader';

import { logger } from '../core/logger';

/** The layer of each component on the map, in the order they were put in. */
type Layers = Map<Element, Layer>;

class SharedOverlay {
  private readonly layers: Layers = new Map();
  private overlay: MapLibreOverlay | null = null;

  constructor(private readonly map: MapLibreMap) {}

  get isEmpty(): boolean {
    return this.layers.size === 0;
  }

  /**
   * Put `component`'s layer on the map, in place of the one it had.
   *
   * @throws when another component has a layer with that id on the map, or
   *   when the overlay cannot be added to the map
   */
  set(component: Element, layer: Layer): void {
    for (const [other, existing] of this.layers) {
      if (other !== component && existing.id === layer.id) {
        throw new Error(
          `A deck.gl layer with id "${layer.id}" is already on this map. ` +
            'Give each <.deckgl_layer> on a map its own id.'
        );
      }
    }

    if (!this.overlay) {
      logger.debug('[MaplibreX] Adding the deck.gl overlay to the map');
      // Resolved at runtime so @deck.gl/maplibre stays out of the main bundle.
      const { MapLibreOverlay } = requireDeckGL().maplibre;
      const overlay = new MapLibreOverlay({ interleaved: true });
      this.map.addControl(overlay);
      this.overlay = overlay;
    }

    this.layers.set(component, layer);
    this.draw();
  }

  /** Take `component`'s layer off the map, and the overlay with the last one. */
  delete(component: Element): void {
    if (!this.layers.delete(component)) return;

    try {
      this.draw();
    } finally {
      if (this.layers.size === 0 && this.overlay) {
        logger.debug('[MaplibreX] Removing the deck.gl overlay from the map');
        const overlay = this.overlay;
        this.overlay = null;
        this.map.removeControl(overlay);
      }
    }
  }

  private draw(): void {
    const ordered = [...this.layers].sort(([a], [b]) => inPageOrder(a, b));
    this.overlay?.setProps({ layers: ordered.map(([, layer]) => layer) });
  }
}

/**
 * Elements in the order of the page; one out of it after those in it. Ties
 * (two out of the page) keep the order they were put in: the sort is stable.
 */
function inPageOrder(a: Element, b: Element): number {
  if (a.isConnected !== b.isConnected) return a.isConnected ? -1 : 1;
  if (!a.isConnected) return 0;
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

const overlays = new WeakMap<MapLibreMap, SharedOverlay>();

/**
 * Put the layer of `component` (its element) on `map`, through the map's
 * deck.gl overlay, in place of the one it had there.
 *
 * @throws when another component has a layer with that id on the map, or
 *   when the overlay cannot be added to the map
 */
export function setDeckLayer(map: MapLibreMap, component: Element, layer: Layer): void {
  let shared = overlays.get(map);
  if (!shared) {
    shared = new SharedOverlay(map);
    overlays.set(map, shared);
  }

  try {
    shared.set(component, layer);
  } finally {
    if (shared.isEmpty) overlays.delete(map);
  }
}

/** Take the layer of `component` off `map`, and the overlay with the last one. */
export function removeDeckLayer(map: MapLibreMap, component: Element): void {
  const shared = overlays.get(map);
  if (!shared) return;

  try {
    shared.delete(component);
  } finally {
    if (shared.isEmpty) overlays.delete(map);
  }
}
