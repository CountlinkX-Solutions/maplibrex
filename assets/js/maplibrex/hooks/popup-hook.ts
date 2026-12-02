/**
 * PopupHook - Hook for the Popup component
 *
 * Keeps a MapLibre popup for a `<.popup>`. Its content is the component's
 * slot (the element's `[data-popup-content]` child), and everything else
 * comes from the element's `data-config`. The popup shows the slot's own
 * elements, moved into it while it is on the page, so LiveView keeps
 * patching them and each exists once in the document (#66; see
 * core/slot-content.ts): the hook brings the slot home in `beforeUpdate`
 * and shows it again in `updated`.
 *
 * The popup follows the config after mount (#37):
 * - `lngLat`, `maxWidth` and `offset` are applied to the popup in place,
 *   and the slot content is what LiveView patched;
 * - `anchor`, `closeButton`, `closeOnClick`, `closeOnMove`, `className` and
 *   `focusAfterOpen` (#75) are options MapLibre takes only when a popup is
 *   created, so a change to one of them replaces the popup with a new one, with
 *   the same content and position, open if the old one was. The swap pushes
 *   no `popup:closed` or `popup:opened`;
 * - the open state is applied when `open` or `lngLat` changes: the popup
 *   opens when it should be open (`open` is not false and it has a
 *   position) and closes otherwise. So a popup the user closed stays closed
 *   through re-renders that change neither, and a new position with `open`
 *   still true opens it there.
 * A popup without a position (no `lngLat`, and none from a command) cannot
 * open: MapLibre would mark it open and show nothing, so the next toggle
 * would close a popup nobody saw (#65). Asked to open, by `open`, a command
 * or a toggle, it stays closed and the console says so.
 * An `anchor` of `"auto"` (the component's default) or none lets MapLibre
 * pick the anchor that fits; MapLibre has no `"auto"` anchor and throws
 * positioning a popup given one.
 *
 * The popup follows the map registered under its map id (`followMap`): a
 * popup rendered before its map opens, as last rendered, once the map is
 * registered. When its map is removed, it is taken off quietly, keeping
 * whether it is open, and opens again on the map rendered in its place under
 * the same id (#82), with its content. Popups are DOM overlays, not part of
 * the map style, so a style change leaves them alone. Opening the popup as
 * rendered, at mount or when a map arrives, and taking it off a removed map
 * push nothing: the LiveView rendered it so.
 *
 * Commands. `open` (at an optional `lng_lat`), `close`, `toggle` and
 * `set_location` (to `lng_lat`, without opening the popup) come as DOM events
 * on the element, `maplibrex:popup_open` and so on, which the component's JS
 * helpers (`Popup.open/2`, ...) dispatch in the browser (#22; see
 * core/dom-commands.ts), or from the server as `popup:open` and so on
 * (`push_event/3`, with the popup's id as `popup_id`). What they do holds
 * until a re-render changes `open` or `lngLat`.
 *
 * Events pushed (through `push`, core/push.ts): `popup:opened` and
 * `popup:closed`, whenever the popup opens or closes otherwise.
 */

// maplibre-gl v6 is ESM-only and no longer has a default export.
import * as maplibregl from 'maplibre-gl';
import type { HookContext, LiveViewHook, PopupConfig } from '../types';
import { listenForCommands } from '../core/dom-commands';
import { followMap } from '../core/map-manager';
import { isEqual } from '../core/managed-item';
import { logger } from '../core/logger';
import { given } from '../core/options';
import { SlotContent, type SlotElements } from '../core/slot-content';
import { push } from '../core/push';

/** The elements the slot is shown in, and held at home with (#66). */
const SLOT_ELEMENTS: SlotElements = { body: 'maplibrex-popup-body', placeholder: 'maplibrex-popup-placeholder' };

interface PopupHookState {
  config: PopupConfig;
  popup: maplibregl.Popup;
  /** The slot, and where it is shown. */
  content: SlotContent;
  /** The map, while one is registered under the map id. */
  map?: maplibregl.Map;
  /** Where the popup is, from `lngLat` or a command; none until it is given one (#65). */
  lngLat?: [number, number];
  /** Whether the popup is to be open: applied at once on the map, or when the map arrives. */
  open: boolean;
  /** Set while the hook opens or closes the popup without telling the LiveView. */
  quiet: boolean;
  /** Stop following the map: the popup leaves it, or stops waiting for one. */
  stopFollowing: () => void;
  /** Detach the popup's `open` and `close` listeners. */
  detach: () => void;
  /** Stop taking the commands dispatched to the element. */
  stopCommands: () => void;
}

interface PopupHookContext extends HookContext {
  _maplibrex_popup?: PopupHookState;
}

/**
 * The options MapLibre takes only when a popup is created: it reads them
 * then, or when the popup is added to a map, and has no setter for them.
 */
function lastingOptions(config: PopupConfig): maplibregl.PopupOptions {
  return given({
    closeButton: config.closeButton !== false,
    closeOnClick: config.closeOnClick !== false,
    closeOnMove: config.closeOnMove || false,
    // MapLibre moves the focus into the popup as it opens unless told not to (#75).
    focusAfterOpen: config.focusAfterOpen !== false,
    // MapLibre picks the anchor when none is given; it has no "auto" one (#37).
    anchor: config.anchor === 'auto' ? undefined : config.anchor,
    className: config.className || undefined
  });
}

function popupOptions(config: PopupConfig): maplibregl.PopupOptions {
  return { ...lastingOptions(config), ...given({ maxWidth: config.maxWidth || '240px', offset: config.offset }) };
}

function createPopup(config: PopupConfig, content: SlotContent, lngLat?: [number, number]): maplibregl.Popup {
  const popup = new maplibregl.Popup(popupOptions(config));
  popup.setDOMContent(content.body);
  if (lngLat) popup.setLngLat(lngLat);
  return popup;
}

function readConfig(el: HTMLElement): PopupConfig | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

function readSlot(el: HTMLElement): HTMLElement | null {
  return el.querySelector<HTMLElement>(':scope > [data-popup-content]');
}

/** Push `popup:opened` and `popup:closed` for `popup`, unless the hook is quiet; returns a function that stops. */
function listen(hook: HookContext, state: PopupHookState, popup: maplibregl.Popup): () => void {
  // The content's own elements move it as the popup opens and closes;
  // `place` here only matters where custom elements are not available.
  const opened = () => {
    state.content.place();
    if (!state.quiet) push(hook, 'popup:opened', { popupId: state.config.id, lngLat: popup.getLngLat()?.toArray() });
  };
  const closed = () => {
    state.content.place();
    if (!state.quiet) push(hook, 'popup:closed', { popupId: state.config.id });
  };
  popup.on('open', opened);
  popup.on('close', closed);
  return () => {
    popup.off('open', opened);
    popup.off('close', closed);
  };
}

/** Whether the popup is open, or, before the map arrives, is to be. */
function isOpen(state: PopupHookState): boolean {
  return state.map ? state.popup.isOpen() : state.open;
}

/**
 * Open or close the popup. One without a position stays closed, with a
 * warning: MapLibre would mark it open with nothing on the map (#65).
 */
function setOpen(state: PopupHookState, open: boolean): void {
  if (open && !state.lngLat) {
    logger.warn(
      `[MaplibreX] Popup "${state.config.id}" has no position to open at; it stays closed until it gets one ` +
        '(lng_lat, or the lng_lat of an open command)'
    );
    open = false;
  }
  state.open = open;
  const { map, popup } = state;
  if (!map) return;
  if (open && !popup.isOpen()) {
    popup.addTo(map);
  } else if (!open && popup.isOpen()) {
    popup.remove();
  }
}

function quietly(state: PopupHookState, change: () => void): void {
  state.quiet = true;
  try {
    change();
  } finally {
    state.quiet = false;
  }
}

/**
 * Replace the popup with one built from the current config, where it was and
 * open if it was (or as `open` says), without a push.
 */
function rebuild(hook: HookContext, state: PopupHookState, open = isOpen(state)): void {
  const old = state.popup;
  state.detach();
  old.remove();
  state.content.place();

  state.popup = createPopup(state.config, state.content, state.lngLat);
  state.detach = listen(hook, state, state.popup);
  quietly(state, () => setOpen(state, open));
}

function moveTo(state: PopupHookState, lngLat: [number, number]): void {
  state.lngLat = lngLat;
  state.popup.setLngLat(lngLat);
}

/** The commands a popup takes, by name; `lng_lat` is optional for `open`. */
function commands(state: PopupHookState): Record<string, (payload: { lng_lat?: [number, number] }) => void> {
  return {
    open: ({ lng_lat }) => {
      if (lng_lat) moveTo(state, lng_lat);
      setOpen(state, true);
    },
    close: () => setOpen(state, false),
    toggle: () => setOpen(state, !isOpen(state)),
    set_location: ({ lng_lat }) => {
      if (lng_lat) moveTo(state, lng_lat);
    }
  };
}

export const PopupHook: LiveViewHook = {
  mounted(this: PopupHookContext) {
    const el = this.el;

    try {
      const config = readConfig(el);
      if (!config) {
        console.error('[MaplibreX] No config found on popup element');
        return;
      }

      const slot = readSlot(el);
      if (!slot) {
        console.error(`[MaplibreX] No content element found for popup "${config.id}"`);
        return;
      }

      const content = new SlotContent(el, slot, SLOT_ELEMENTS);
      const popup = createPopup(config, content, config.lngLat);
      const state: PopupHookState = {
        config,
        popup,
        content,
        lngLat: config.lngLat ?? undefined,
        open: false,
        quiet: false,
        stopFollowing: () => {},
        detach: () => {},
        stopCommands: () => {}
      };
      this._maplibrex_popup = state;
      state.detach = listen(this, state, popup);
      // The map is not there yet: this only records whether it is to be open.
      setOpen(state, config.open !== false);

      const handlers = Object.entries(commands(state));
      for (const [name, apply] of handlers) {
        this.handleEvent(`popup:${name}`, (payload: any) => {
          if (this._maplibrex_popup !== state || payload?.popup_id !== state.config.id) return;
          apply(payload);
        });
      }
      // Dispatched to this element, so meant for this popup whatever their `popup_id`.
      state.stopCommands = listenForCommands(
        el,
        Object.fromEntries(handlers.map(([name, apply]) => [`maplibrex:popup_${name}`, apply]))
      );

      state.stopFollowing = followMap(config.mapId || 'default', (map) => {
        state.map = map;
        quietly(state, () => setOpen(state, state.open));
        return (mapRemoved) => {
          // Heard before MapLibre's popup closes itself on its map's `remove`.
          const open = state.popup.isOpen();
          state.map = undefined;
          // `destroyed()` removes the popup. A removed map: a new popup, closed,
          // to open on the next map as this one was. The old one goes quietly,
          // and stays the one that closes itself on the old map's `remove`,
          // which may come after the next map is here.
          if (mapRemoved) rebuild(this, state, open);
        };
      });

      logger.debug(`[MaplibreX] Popup "${config.id}" created`);
    } catch (error) {
      console.error('[MaplibreX] Error mounting popup:', error);
    }
  },

  // LiveView is about to patch the element: the slot must be where it rendered it (#66).
  beforeUpdate(this: PopupHookContext) {
    this._maplibrex_popup?.content.hold();
  },

  updated(this: PopupHookContext) {
    const state = this._maplibrex_popup;
    if (!state) return;

    try {
      // Show the patched slot again before the popup opens or is rebuilt, so
      // that MapLibre measures it and focuses into it as it does on open.
      state.content.release();
      const next = readConfig(this.el);
      if (!next) return;
      const previous = state.config;
      state.config = next;

      if (!isEqual(lastingOptions(next), lastingOptions(previous))) {
        rebuild(this, state);
      } else {
        if (next.maxWidth !== previous.maxWidth) state.popup.setMaxWidth(next.maxWidth || '240px');
        if (!isEqual(next.offset, previous.offset)) state.popup.setOffset(next.offset ?? undefined);
      }

      const moved = !isEqual(next.lngLat, previous.lngLat);
      if (moved) {
        // A `lngLat` no longer given takes the position away (#65).
        if (next.lngLat) moveTo(state, next.lngLat);
        else state.lngLat = undefined;
      }
      if (moved || next.open !== previous.open) setOpen(state, next.open !== false);
      // MapLibre places a popup for its size (the anchor it picks), which
      // the patched content may have changed; setOffset with its offset only does that.
      if (state.content.shown) state.popup.setOffset(state.popup.options.offset);
    } catch (error) {
      console.error('[MaplibreX] Error updating popup:', error);
    }
  },

  destroyed(this: PopupHookContext) {
    const state = this._maplibrex_popup;
    if (!state) return;
    this._maplibrex_popup = undefined;

    try {
      // The popup goes with the component: nothing to tell the LiveView.
      state.stopCommands();
      state.detach();
      state.stopFollowing();
      state.popup.remove();
      state.content.dispose();
      logger.debug(`[MaplibreX] Popup "${state.config.id}" destroyed`);
    } catch (error) {
      console.error('[MaplibreX] Error destroying popup:', error);
    }
  }
};
