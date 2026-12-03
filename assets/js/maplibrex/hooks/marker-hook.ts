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
 *
 * Content (#122). A marker whose element has a slot (its
 * `[data-marker-content]` child) is drawn as that slot instead of MapLibre's
 * default pin: the slot's own elements are shown in the marker's element,
 * moved there while the marker is on the map, as a popup shows its slot
 * (#66; see core/slot-content.ts), so LiveView keeps patching them in place
 * and they follow the marker's moves, rebuilds and maps without being
 * copied. The hook brings the slot home in `beforeUpdate` and shows it again
 * in `updated`; the component renders that home hidden but laid out, not
 * `display: none`, so that the content's CSS animations survive the round
 * trip where `moveBefore` is available. Each marker gets an element of its
 * own, holding the slot's body: MapLibre and this hook attach listeners to
 * a marker's element that stay on it after `remove()`. `color` and `scale`
 * draw the default pin, so they mean nothing to a marker with content; a
 * slot that comes or goes rebuilds the marker.
 *
 * Moves (#136). With `transition`, a new `lngLat` or `rotation` takes the
 * marker from where it is drawn now to the new pose over that time, on the
 * rules of core/movement.ts, which also decide when it jumps instead (no
 * `transition`, a move longer than `transitionMaxDistance`, reduced motion).
 * A new pose during a move goes on from where the marker is by the clock.
 * The marker is never rebuilt to move: each frame sets its position and
 * rotation, and MapLibre moves its popup with it. A rebuild during a move
 * (a new `anchor`, say) builds the new marker where the old one was, and
 * the move goes on on it. A position is only ever set at once on mount, on
 * the map that arrives and on a map rendered again, where a move in
 * progress is at its destination. A drag stops a move: the pointer owns the
 * position, so the marker turns at once to its rotation, and a `lngLat`
 * sent during the drag is not applied, as without `transition`; the next
 * one moves the marker from where it was dropped. While the marker is on
 * its map, the rest of the library can ask where it is drawn and hear it
 * move (frames of a move, jumps, drags), through core/marker-positions.ts.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { LiveViewHook, MarkerConfig } from '../types';
import { followMap } from '../core/map-manager';

import { logger } from '../core/logger';
import { isEqual } from '../core/managed-item';
import { type DrawnMarker, type PublishedMarker, publishMarker } from '../core/marker-positions';
import { Mover, type Pose } from '../core/movement';
import { given } from '../core/options';
import { type EventPusher, push } from '../core/push';
import { SlotContent, type SlotElements } from '../core/slot-content';
import { throttle } from '../utils/debounce';

type PopupConfig = NonNullable<MarkerConfig['popup']>;

/** The elements a marker's slot is shown in, and held at home with (#122). */
const SLOT_ELEMENTS: SlotElements = { body: 'maplibrex-marker-body', placeholder: 'maplibrex-marker-placeholder' };

/** What the hook keeps on its context, across the maps it follows. */
interface MarkerHookContext {
  el: HTMLElement;
  /** The slot, and where it is shown, while the element has one (#122). */
  _maplibrex_marker_content?: SlotContent;
}

interface MarkerHookState {
  marker: maplibregl.Marker;
  /** Whether the user is dragging the marker right now. */
  isDragging: () => boolean;
  /** Silences the marker's pending throttled drag tick. */
  dispose: () => void;
  map: maplibregl.Map;
  config: MarkerConfig;
  popup?: maplibregl.Popup;
  /** Whether the marker is drawn as the slot (#122) rather than as the default pin. */
  withContent: boolean;
  /** A recreation requested during a drag, waiting for it to end. */
  recreateOnDragEnd?: boolean;
  /** Moves the marker, whichever one it is now, to a new pose over `transition` (#136). */
  mover: Mover;
  /** Where the marker is drawn, for the rest of the library (core/marker-positions.ts), once it is on its map. */
  published?: PublishedMarker;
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

function readSlot(el: HTMLElement): HTMLElement | null {
  return el.querySelector<HTMLElement>(':scope > [data-marker-content]');
}

/**
 * After a LiveView patch, show the patched slot again; or, when the slot
 * came, went or was replaced, take on the element's slot as it is now.
 * Returns whether it did the latter: the marker is then to be rebuilt.
 */
function syncContent(hook: MarkerHookContext): boolean {
  const content = hook._maplibrex_marker_content;
  const slot = readSlot(hook.el);
  if (slot === (content?.slot ?? null)) {
    content?.release();
    return false;
  }
  content?.dispose();
  hook._maplibrex_marker_content = slot ? new SlotContent(hook.el, slot, SLOT_ELEMENTS) : undefined;
  return true;
}

/** The pose `config` gives the marker. */
function poseOf(config: MarkerConfig): Pose {
  return { lngLat: config.lngLat, rotation: config.rotation || 0 };
}

/** Where `marker` is drawn now, and how it is turned. */
function drawnPose(marker: maplibregl.Marker): Pose {
  return { lngLat: marker.getLngLat().toArray() as [number, number], rotation: marker.getRotation() };
}

/** Where the marker is now: where a move in progress has it by the clock, or where it is drawn. */
function currentPose(state: MarkerHookState): Pose {
  return state.mover.pose() ?? drawnPose(state.marker);
}

/**
 * Where the marker is drawn, for the rest of the library: dragged by the
 * user, or drawn by a move in progress (#185), which a drag stops.
 */
function drawnMarker(state: MarkerHookState): DrawnMarker {
  const drawn: DrawnMarker = drawnPose(state.marker);
  if (state.isDragging()) {
    drawn.dragged = true;
  } else if (state.mover.target()) {
    drawn.moving = true;
  }
  return drawn;
}

/** Draw the marker at `pose`: a frame of a move, or a jump (#136). */
function draw(state: MarkerHookState, pose: Pose): void {
  const { marker } = state;
  const [lng, lat] = marker.getLngLat().toArray();
  const moved = lng !== pose.lngLat[0] || lat !== pose.lngLat[1];
  const turned = marker.getRotation() !== pose.rotation;
  if (moved) marker.setLngLat(pose.lngLat);
  if (turned) marker.setRotation(pose.rotation);
  if (moved || turned) state.published?.moved();
}

/**
 * Bring the marker to the position and rotation of `next`, those that
 * changed (#136): at once without `transition` and no move in progress,
 * as in 0.5.0; otherwise from where it is now, over `transition`, or
 * at once where the rules of core/movement.ts make it a jump. A position
 * that did not change is the one the marker is going to, and so is a
 * rotation. During a drag the pointer owns the position, which does not
 * change then: a new rotation applies at once.
 */
function moveMarker(
  state: MarkerHookState,
  next: MarkerConfig,
  changed: { lngLat: boolean; rotation: boolean },
  dragging: boolean
): void {
  if (!changed.lngLat && !changed.rotation) return;
  const destination = state.mover.target();
  if (dragging || (!destination && !(next.transition && next.transition > 0))) {
    if (changed.lngLat) state.marker.setLngLat(next.lngLat);
    if (changed.rotation) state.marker.setRotation(next.rotation);
    state.published?.moved();
    return;
  }

  const from = currentPose(state);
  const to: Pose = {
    lngLat: changed.lngLat ? next.lngLat : (destination?.lngLat ?? from.lngLat),
    rotation: changed.rotation ? poseOf(next).rotation : (destination?.rotation ?? from.rotation)
  };
  state.mover.moveTo(from, to, { duration: next.transition, maxDistance: next.transitionMaxDistance });
}

/**
 * A drag by the user stops a move in progress (#136): the pointer owns the
 * position from then on, and the marker turns at once to the rotation it
 * was turning to, which the pointer does not own. The rest of the library
 * hears the marker follow the pointer.
 */
function followDrags(state: MarkerHookState): void {
  const marker = state.marker;
  const moved = () => {
    if (state.marker === marker) state.published?.moved();
  };
  marker.on('dragstart', () => {
    if (state.marker !== marker) return;
    const destination = state.mover.target();
    state.mover.stop();
    if (destination) marker.setRotation(destination.rotation);
    moved();
  });
  marker.on('drag', moved);
  marker.on('dragend', moved);
}

/**
 * Builds a marker from `config`, adds it to the map and wires its events.
 * With `content`, the marker is drawn as the slot (#122), in an element of
 * its own; otherwise MapLibre draws its default pin, from `color` and
 * `scale`.
 *
 * Shared by mount and by recreation: MapLibre cannot change a marker's color,
 * scale, anchor or element in place. The drag listeners are always attached
 * because MapLibre only fires them while the marker is draggable, which can
 * change after mount. The marker is drawn at `pose`: the config's, or,
 * for a recreation, where the marker it replaces was (#136).
 */
function createMarker(
  hook: EventPusher,
  map: maplibregl.Map,
  config: MarkerConfig,
  popup: maplibregl.Popup | undefined,
  pose: Pose = poseOf(config),
  content?: SlotContent
): Pick<MarkerHookState, 'marker' | 'isDragging' | 'dispose'> {
  const markerOptions: maplibregl.MarkerOptions = {
    rotation: pose.rotation,
    draggable: config.draggable || false,
    pitchAlignment: config.pitchAlignment || 'auto',
    rotationAlignment: config.rotationAlignment || 'auto'
  };

  if (content) {
    // The slot moves into the body once MapLibre puts the element on the map.
    const element = document.createElement('div');
    element.appendChild(content.body);
    markerOptions.element = element;
  } else {
    markerOptions.color = config.color || '#3FB1CE';
    markerOptions.scale = config.scale || 1;
  }

  if (config.anchor) {
    markerOptions.anchor = config.anchor;
  }

  if (config.offset) {
    markerOptions.offset = config.offset;
  }

  const marker = new maplibregl.Marker(markerOptions).setLngLat(pose.lngLat).addTo(map);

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
 * Replaces the marker with one built from `config` at `pose`, drawn as
 * `content` if given; a move in progress goes on on the new marker (#136).
 * MapLibre's remove() also closes the marker's popup, so
 * an open one is reopened. MapLibre gives a popup without an offset the one
 * that suits the marker it is first set on (above the default pin, or at an
 * element's offset) and keeps it: a marker of the other kind gets a new
 * popup.
 */
function recreateMarker(
  hook: EventPusher,
  state: MarkerHookState,
  config: MarkerConfig,
  pose: Pose,
  content: SlotContent | undefined
): void {
  const popupWasOpen = state.popup?.isOpen() ?? false;
  state.dispose();
  state.marker.remove();
  if (state.popup && config.popup && !!content !== state.withContent) state.popup = createPopup(config.popup);
  state.withContent = !!content;
  const next = createMarker(hook, state.map, config, state.popup, pose, content);
  state.marker = next.marker;
  state.isDragging = next.isDragging;
  state.dispose = next.dispose;
  followDrags(state);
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

      const slot = readSlot(el);
      if (slot) this._maplibrex_marker_content = new SlotContent(el, slot, SLOT_ELEMENTS);

      // Right away when the map is registered, otherwise once it is, with
      // the config the element carries by then; and so on each map
      // registered in place of a removed one (#82).
      let left: LeftMarker | undefined;
      this._maplibrex_marker_follow = followMap(config.mapId || 'default', (map) => {
        const current = readConfig(el) ?? config;
        const lngLat = left && isEqual(current.lngLat, left.config.lngLat) ? left.lngLat : current.lngLat;
        const popup = current.popup ? createPopup(current.popup) : undefined;
        const content: SlotContent | undefined = this._maplibrex_marker_content;
        // Set at once, never moved from somewhere else (#136).
        const pose = { ...poseOf(current), lngLat };
        const { marker, isDragging, dispose } = createMarker(this, map, current, popup, pose, content);
        if (popup && left?.popupOpen) marker.togglePopup();
        left = undefined;

        const state: MarkerHookState = {
          marker,
          isDragging,
          dispose,
          map,
          config: current,
          popup,
          withContent: !!content,
          mover: new Mover((next) => draw(state, next))
        };
        followDrags(state);
        this._maplibrex_marker = state;
        state.published = publishMarker(config.mapId || 'default', current.id, () => drawnMarker(state));
        logger.debug(`[MaplibreX] Marker "${current.id}" created`);

        return (mapRemoved) => {
          if (this._maplibrex_marker !== state) return;
          this._maplibrex_marker = undefined;
          state.published?.unpublish();
          // A move in progress ends here: on a map rendered again, the
          // marker is at its destination at once (#136).
          const destination = state.mover.target();
          state.mover.stop();
          if (mapRemoved) {
            const position = destination?.lngLat ?? (state.marker.getLngLat().toArray() as [number, number]);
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

  // LiveView is about to patch the element: the slot must be where it rendered it (#122).
  beforeUpdate(this: any) {
    (this as MarkerHookContext)._maplibrex_marker_content?.hold();
  },

  updated(this: any) {
    let contentChanged: boolean;
    try {
      // Show the patched slot again first, whether or not the marker is on a map.
      contentChanged = syncContent(this);
    } catch (error) {
      console.error('[MaplibreX] Error updating marker content:', error);
      return;
    }

    const state: MarkerHookState | undefined = (this as any)._maplibrex_marker;
    if (!state) return;

    try {
      const el = this.el as HTMLElement;
      const configStr = el.dataset.config;
      if (!configStr) return;

      const newConfig: MarkerConfig = JSON.parse(configStr);
      const oldConfig = state.config;
      const dragging = state.isDragging();
      const content: SlotContent | undefined = this._maplibrex_marker_content;

      // While the user drags the marker, the pointer owns its position: a
      // position sent meanwhile is not applied (the drop is pushed with
      // `marker:drag_end`).
      const lngLatChanged =
        !dragging &&
        (newConfig.lngLat[0] !== oldConfig.lngLat[0] ||
          newConfig.lngLat[1] !== oldConfig.lngLat[1]);
      const rotationChanged = newConfig.rotation !== undefined && newConfig.rotation !== oldConfig.rotation;

      // Color, scale, anchor and element are construction-time options in
      // MapLibre, so a change means building a new marker. Position, popup,
      // draggable state and listeners carry over. Color and scale only draw
      // the default pin: a marker with content ignores them.
      const needsRecreate =
        contentChanged ||
        newConfig.anchor !== oldConfig.anchor ||
        (!content && (newConfig.color !== oldConfig.color || newConfig.scale !== oldConfig.scale));

      if (needsRecreate && !dragging) {
        // Where the marker is now, mid-move too; a new pose follows below.
        recreateMarker(this, state, newConfig, currentPose(state), content);
      } else {
        // Removing the marker mid-drag would drop the map listener MapLibre
        // fires `dragend` from: the drag would stop and `marker:drag_end`
        // never be pushed. Recreate once the drag is over, from the config
        // and the slot current by then. MapLibre runs `once` listeners after
        // `on` ones, so `marker:drag_end` is pushed first.
        if (needsRecreate && !state.recreateOnDragEnd) {
          state.recreateOnDragEnd = true;
          state.marker.once('dragend', () => {
            state.recreateOnDragEnd = false;
            const dropped = drawnPose(state.marker);
            recreateMarker(this, state, state.config, dropped, this._maplibrex_marker_content);
          });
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

      moveMarker(state, newConfig, { lngLat: lngLatChanged, rotation: rotationChanged }, dragging);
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
    const content: SlotContent | undefined = this._maplibrex_marker_content;
    this._maplibrex_marker_content = undefined;

    try {
      stopFollowing?.();
      // The slot goes with the element, which LiveView has taken out.
      content?.dispose();
    } catch (error) {
      console.error('[MaplibreX] Error destroying marker:', error);
    }
  }
};
