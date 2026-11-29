/**
 * MarkerHook - Hook for the Marker component
 *
 * Manages a map marker, its drag and drop and its popup, and pushes the
 * marker's events.
 *
 * The marker follows the map registered under its map id (`followMap`): it
 * is added once that map is registered, from the config the element carries
 * by then, so it does not depend on the map being rendered first, and again
 * on the map rendered in place of a removed one under the same id (#82),
 * where it was (where the user dropped it, unless the config has moved it
 * since) and with its popup open if it was. Markers and their popups are DOM
 * overlays, not part of the map style: a style change leaves them alone, and
 * their updates apply at once.
 *
 * The popup follows the config (#36): a `popup` added after mount is attached
 * to the marker, one no longer rendered is removed (closed if open), new text
 * or HTML replaces its content in place, and a change to its options builds a
 * new popup, open if the old one was.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { LiveViewHook, MarkerConfig } from '../types';
import { followMap } from '../core/map-manager';

import { logger } from '../core/logger';
import { isEqual } from '../core/managed-item';
import { given } from '../core/options';
import { type EventPusher, push } from '../core/push';
import { throttle } from '../utils/debounce';

type PopupConfig = NonNullable<MarkerConfig['popup']>;

interface MarkerHookState {
  marker: maplibregl.Marker;
  /** Whether the user is dragging the marker right now. */
  isDragging: () => boolean;
  /** Silences the marker's pending throttled drag tick. */
  dispose: () => void;
  map: maplibregl.Map;
  config: MarkerConfig;
  popup?: maplibregl.Popup;
  /** A recreation requested during a drag, waiting for it to end. */
  recreateOnDragEnd?: boolean;
}

/** What a marker whose map was removed takes to the next map (#82). */
interface LeftMarker {
  /** Where the marker was. */
  lngLat: [number, number];
  /** The config it had then: a new `lngLat` in the config since wins. */
  config: MarkerConfig;
  popupOpen: boolean;
}

/** `marker:dragging` is pushed at most once per this many milliseconds. */
const DRAG_THROTTLE_MS = 50;

/**
 * The popup's options. An `offset` only when one is given: MapLibre gives a
 * marker's popup that has no `offset` key the offset that puts it above the
 * pin, and one with `offset: undefined` covers the pin (#35).
 */
function popupOptions(popupConfig: PopupConfig): maplibregl.PopupOptions {
  return given({
    closeButton: popupConfig.closeButton !== false,
    closeOnClick: popupConfig.closeOnClick !== false,
    // MapLibre moves the focus into the popup as it opens unless told not to (#75).
    focusAfterOpen: popupConfig.focusAfterOpen !== false,
    maxWidth: popupConfig.maxWidth || '240px',
    offset: popupConfig.offset
  });
}

/** Give `popup` the text, or else the HTML, of `popupConfig`, replacing what it showed. */
function setContent(popup: maplibregl.Popup, popupConfig: PopupConfig): void {
  if (popupConfig.text != null) {
    popup.setText(String(popupConfig.text));
  } else if (popupConfig.html != null) {
    popup.setHTML(String(popupConfig.html));
  }
}

function createPopup(popupConfig: PopupConfig): maplibregl.Popup {
  const popup = new maplibregl.Popup(popupOptions(popupConfig));
  setContent(popup, popupConfig);
  return popup;
}

/**
 * Bring the marker's popup in line with `next`, the popup the new config
 * renders, coming from `previous` (#36). MapLibre takes a popup's options
 * at construction only, so new options mean a new popup.
 */
function updatePopup(state: MarkerHookState, next: PopupConfig | undefined, previous: PopupConfig | undefined): void {
  if (!next) {
    if (state.popup) {
      // Closes it if it is open.
      state.marker.setPopup(null);
      state.popup = undefined;
    }
    return;
  }

  if (!state.popup || !previous || !isEqual(popupOptions(next), popupOptions(previous))) {
    const wasOpen = state.popup?.isOpen() ?? false;
    state.popup = createPopup(next);
    // Removes the popup the marker had.
    state.marker.setPopup(state.popup);
    if (wasOpen) state.marker.togglePopup();
    return;
  }

  if (next.text !== previous.text || next.html !== previous.html) {
    setContent(state.popup, next);
  }
}

function readConfig(el: HTMLElement): MarkerConfig | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

/**
 * Builds a marker from `config`, adds it to the map and wires its events.
 *
 * Shared by mount and by recreation: MapLibre cannot change a marker's color,
 * scale or anchor in place. The drag listeners are always attached because
 * MapLibre only fires them while the marker is draggable, which can change
 * after mount.
 */
function createMarker(
  hook: EventPusher,
  map: maplibregl.Map,
  config: MarkerConfig,
  popup: maplibregl.Popup | undefined,
  lngLat: [number, number] = config.lngLat
): Pick<MarkerHookState, 'marker' | 'isDragging' | 'dispose'> {
  const markerOptions: maplibregl.MarkerOptions = {
    color: config.color || '#3FB1CE',
    scale: config.scale || 1,
    rotation: config.rotation || 0,
    draggable: config.draggable || false,
    pitchAlignment: config.pitchAlignment || 'auto',
    rotationAlignment: config.rotationAlignment || 'auto'
  };

  if (config.anchor) {
    markerOptions.anchor = config.anchor;
  }

  if (config.offset) {
    markerOptions.offset = config.offset;
  }

  const marker = new maplibregl.Marker(markerOptions).setLngLat(lngLat).addTo(map);

  if (popup) {
    marker.setPopup(popup);
  }

  const payload = () => ({
    markerId: config.id,
    lngLat: marker.getLngLat().toArray()
  });

  // A throttled tick can fire after `dragend`; `dragging` guards against
  // pushing a stale position once the drag is over.
  let dragging = false;
  const pushDragging = throttle(() => {
    if (dragging) push(hook, 'marker:dragging', payload());
  }, DRAG_THROTTLE_MS);

  marker.on('dragstart', () => {
    dragging = true;
    push(hook, 'marker:drag_start', payload());
  });

  marker.on('drag', pushDragging);

  marker.on('dragend', () => {
    dragging = false;
    push(hook, 'marker:drag_end', payload());
  });

  // The popup is the one the marker has at the time of the click, which may
  // have been added, replaced or removed since (#36); without one, MapLibre's
  // togglePopup does nothing.
  marker.getElement().addEventListener('click', (e) => {
    e.stopPropagation();
    marker.togglePopup();
    push(hook, 'marker:clicked', payload());
  });

  return {
    marker,
    isDragging: () => dragging,
    dispose: () => {
      dragging = false;
    }
  };
}

/**
 * Replaces the marker with one built from `config` at `lngLat`. MapLibre's
 * remove() also closes the marker's popup, so an open one is reopened.
 */
function recreateMarker(
  hook: EventPusher,
  state: MarkerHookState,
  config: MarkerConfig,
  lngLat: [number, number]
): void {
  const popupWasOpen = state.popup?.isOpen() ?? false;
  state.dispose();
  state.marker.remove();
  const next = createMarker(hook, state.map, config, state.popup, lngLat);
  state.marker = next.marker;
  state.isDragging = next.isDragging;
  state.dispose = next.dispose;
  if (popupWasOpen) {
    state.marker.togglePopup();
  }
}

export const MarkerHook: LiveViewHook = {
  mounted(this: any) {
    const el = this.el as HTMLElement;

    try {
      const config = readConfig(el);
      if (!config) {
        console.error('[MaplibreX] No config found on marker element');
        return;
      }

      // Right away when the map is registered, otherwise once it is, with
      // the config the element carries by then; and so on each map
      // registered in place of a removed one (#82).
      let left: LeftMarker | undefined;
      this._maplibrex_marker_follow = followMap(config.mapId || 'default', (map) => {
        const current = readConfig(el) ?? config;
        const lngLat = left && isEqual(current.lngLat, left.config.lngLat) ? left.lngLat : current.lngLat;
        const popup = current.popup ? createPopup(current.popup) : undefined;
        const { marker, isDragging, dispose } = createMarker(this, map, current, popup, lngLat);
        if (popup && left?.popupOpen) marker.togglePopup();
        left = undefined;

        const state: MarkerHookState = { marker, isDragging, dispose, map, config: current, popup };
        this._maplibrex_marker = state;
        logger.debug(`[MaplibreX] Marker "${current.id}" created`);

        return (mapRemoved) => {
          if (this._maplibrex_marker !== state) return;
          this._maplibrex_marker = undefined;
          if (mapRemoved) {
            const position = state.marker.getLngLat().toArray() as [number, number];
            left = { lngLat: position, config: state.config, popupOpen: state.popup?.isOpen() ?? false };
          }
          // Remove the marker; MapLibre closes its popup with it.
          state.dispose();
          state.marker.remove();
          logger.debug(`[MaplibreX] Marker "${state.config.id}" ${mapRemoved ? 'left its removed map' : 'destroyed'}`);
        };
      });
    } catch (error) {
      console.error('[MaplibreX] Error mounting marker:', error);
    }
  },

  updated(this: any) {
    const state: MarkerHookState | undefined = (this as any)._maplibrex_marker;
    if (!state) return;

    try {
      const el = this.el as HTMLElement;
      const configStr = el.dataset.config;
      if (!configStr) return;

      const newConfig: MarkerConfig = JSON.parse(configStr);
      const oldConfig = state.config;
      const dragging = state.isDragging();

      // While the user drags the marker, the pointer owns its position: a
      // position sent meanwhile is not applied (the drop is pushed with
      // `marker:drag_end`).
      const lngLatChanged =
        !dragging &&
        (newConfig.lngLat[0] !== oldConfig.lngLat[0] ||
          newConfig.lngLat[1] !== oldConfig.lngLat[1]);

      // Color, scale and anchor are construction-time options in MapLibre, so
      // a change means building a new marker. Position, popup, draggable state
      // and listeners carry over.
      const needsRecreate =
        newConfig.color !== oldConfig.color ||
        newConfig.scale !== oldConfig.scale ||
        newConfig.anchor !== oldConfig.anchor;

      if (needsRecreate && !dragging) {
        const lngLat = lngLatChanged
          ? newConfig.lngLat
          : (state.marker.getLngLat().toArray() as [number, number]);
        recreateMarker(this, state, newConfig, lngLat);
      } else {
        // Removing the marker mid-drag would drop the map listener MapLibre
        // fires `dragend` from: the drag would stop and `marker:drag_end`
        // never be pushed. Recreate once the drag is over, from the config
        // current by then. MapLibre runs `once` listeners after `on` ones,
        // so `marker:drag_end` is pushed first.
        if (needsRecreate && !state.recreateOnDragEnd) {
          state.recreateOnDragEnd = true;
          state.marker.once('dragend', () => {
            state.recreateOnDragEnd = false;
            const droppedAt = state.marker.getLngLat().toArray() as [number, number];
            recreateMarker(this, state, state.config, droppedAt);
          });
        }

        if (lngLatChanged) {
          state.marker.setLngLat(newConfig.lngLat);
        }

        if (newConfig.rotation !== undefined && newConfig.rotation !== oldConfig.rotation) {
          state.marker.setRotation(newConfig.rotation);
        }

        if (newConfig.draggable !== oldConfig.draggable) {
          state.marker.setDraggable(newConfig.draggable || false);
        }

        if (JSON.stringify(newConfig.offset) !== JSON.stringify(oldConfig.offset)) {
          state.marker.setOffset(newConfig.offset || [0, 0]);
        }

        if (newConfig.pitchAlignment !== oldConfig.pitchAlignment) {
          state.marker.setPitchAlignment(newConfig.pitchAlignment || 'auto');
        }

        if (newConfig.rotationAlignment !== oldConfig.rotationAlignment) {
          state.marker.setRotationAlignment(newConfig.rotationAlignment || 'auto');
        }
      }

      updatePopup(state, newConfig.popup, oldConfig.popup);

      // Store the new configuration
      state.config = newConfig;

    } catch (error) {
      console.error('[MaplibreX] Error updating marker:', error);
    }
  },

  destroyed(this: any) {
    // Removes the marker from its map, or, while it waits for one, stops waiting.
    const stopFollowing: (() => void) | undefined = this._maplibrex_marker_follow;
    this._maplibrex_marker_follow = undefined;

    try {
      stopFollowing?.();
    } catch (error) {
      console.error('[MaplibreX] Error destroying marker:', error);
    }
  }
};
