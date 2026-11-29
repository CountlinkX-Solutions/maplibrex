/**
 * ManagedControl - the control a control component keeps on its map for as
 * long as it lives (#3)
 *
 * The control counterpart of ManagedItem (core/managed-item.ts), which keeps
 * layers, sources and terrain. A control component describes, in its config,
 * the control it wants and where; its hook (see hooks/map-control-hook.ts)
 * hands that to a ManagedControl, with what its kind of control does
 * (`ControlBehaviour`), and the ManagedControl keeps the map in line:
 *
 * - it follows the map registered under the component's `mapId`
 *   (`followMap`): the control is added as soon as that map is registered,
 *   whatever the template order, and again on the next map registered under
 *   the id after that one is removed;
 * - `update()` applies a new config: a new `position` moves the control to
 *   its new corner, the very control, with whatever state it has; a change to
 *   an option MapLibre reads only when it creates a control (`replaceOn`)
 *   replaces the control, in the same place, and `handOver` carries over the
 *   state that matters; any other change is applied to the control in place
 *   (`update`). A config that changes nothing changes nothing;
 * - `destroy()` takes the control off the map, with the listeners it was
 *   given (`listen`). A map removed before it already took its controls
 *   (MapLibre's `Map.remove()` calls their `onRemove`), so nothing is
 *   removed twice, and what `listen` returned is told so: it must leave
 *   that map as it is, whose style is gone (MapLibre's style methods throw
 *   then, `setTerrain` among them). A live navigation removes the map
 *   first: the map hook is destroyed before the control components.
 *
 * Controls are not part of the style: a style change (a basemap switch)
 * neither removes them nor needs them back, so a ManagedControl does not wait
 * for style changes as managed items do (#51). (The terrain control's
 * terrain is a managed item of its own; see hooks/terrain-control-hook.ts.)
 *
 * Corner order. MapLibre puts a control added to a corner farthest from the
 * corner: appended at the top, prepended at the bottom. So without help, a
 * control replaced or rendered later would end up after the others,
 * whatever the template says. Each time a ManagedControl puts its control in
 * a corner, it moves the control's element to its place among the other
 * managed controls in that corner, in the order their components'
 * elements have in the page: the first one in the template is nearest the
 * corner. Controls the map or the application added (the map's own
 * attribution control, say) stay where MapLibre put them; a managed control
 * goes next to its managed neighbours, between them and those others.
 */

import type { IControl, Map } from 'maplibre-gl';

import { isEqual } from './managed-item';
import { MapManager } from './map-manager';

export type ControlPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

const POSITIONS: readonly string[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** What the config of every control component has. */
export interface ManagedControlConfig {
  id: string;
  mapId: string;
  position?: string;
}

/**
 * Follow the map registered under `mapId`: call `attach` with it as soon as
 * it is registered (right away, if it is), and, when that map is removed
 * (its `remove` event), call what `attach` returned with `true` and wait for
 * the next map registered under the id, which gets the component back.
 *
 * @returns a function that stops following: it calls what `attach` returned
 *   with `false` (the component goes, its map stays) when attached, and stops
 *   waiting otherwise. Idempotent.
 */
export function followMap(mapId: string, attach: (map: Map) => (mapRemoved: boolean) => void): () => void {
  let stopped = false;
  let cancelWait: () => void = () => {};
  let current: { map: Map; detach: (mapRemoved: boolean) => void; onRemove: () => void } | undefined;

  const follow = (map: Map): void => {
    if (stopped) return;
    const onRemove = (): void => {
      if (current?.map !== map) return;
      const { detach } = current;
      current = undefined;
      map.off('remove', onRemove);
      detach(true);
      // The removed map may still be registered: MapHook unregisters it
      // right after removing it.
      if (!stopped) cancelWait = MapManager.whenNextRegistered(mapId, follow);
    };
    const detach = attach(map);
    map.on('remove', onRemove);
    current = { map, detach, onRemove };
  };

  cancelWait = MapManager.whenReady(mapId, follow);
  return () => {
    if (stopped) return;
    stopped = true;
    cancelWait();
    if (!current) return;
    const { map, detach, onRemove } = current;
    current = undefined;
    map.off('remove', onRemove);
    detach(false);
  };
}

/** Where a managed control is on the map, for its behaviour. */
export interface ControlPlace {
  map: Map;
  /** The element the control gave the map, in its corner. */
  element: HTMLElement;
}

/** What a kind of control does, for one component. */
export interface ControlBehaviour<C extends ManagedControlConfig, K extends IControl> {
  /** A new control for `config`, about to be added to `map`. */
  create(config: C, map: Map): K;
  /**
   * The config keys MapLibre reads only when it creates the control: a
   * change to one of them replaces the control. Compared by value.
   */
  replaceOn?: readonly (keyof C & string)[];
  /**
   * Apply to `control`, in place, what changed from `prev` to `next`,
   * neither the position nor a key of `replaceOn`. Called on every update
   * that does not replace the control, even when nothing else changed.
   */
  update?(control: K, next: C, prev: C): void;
  /**
   * Start listening to `control`, now on the map with `config`; return what
   * stops. Called for every control created. What stops is called with
   * `true` when the map was removed first (`Map.remove()` took the control
   * off already, and the map's style is gone): it must then leave the map
   * as it is, beyond taking listeners off it. With `false`, the map stays.
   */
  listen?(control: K, config: C, place: ControlPlace): (mapRemoved: boolean) => void;
  /** Carry the state that matters over from `from` to `to`, its replacement, now on the map in its place. */
  handOver?(from: K, to: K, place: ControlPlace): void;
}

export interface ManagedControlOptions {
  /** Names the control in console messages, e.g. `navigation control "nav"`. */
  label: string;
  /** The corner for a config without a valid `position`. */
  defaultPosition: ControlPosition;
  /** Whether the control starts on the map; `true` unless given. See `setShown`. */
  shown?: boolean;
}

/** The managed controls on each map, for the corner order. */
const managedOn = new WeakMap<Map, Set<ManagedControl<any, any>>>();

export class ManagedControl<C extends ManagedControlConfig, K extends IControl> {
  private config: C;
  private map?: Map;
  private slot?: ControlSlot<K>;
  private stopListening?: (mapRemoved: boolean) => void;
  private readonly stopFollowing: () => void;
  private destroyed = false;
  /** Whether the control is wanted on the map; see `setShown`. */
  private shown: boolean;

  /**
   * Start keeping the control `config` describes on map `config.mapId`.
   *
   * @param el the component's element, whose place in the page sets the
   *   control's place in its corner
   */
  constructor(
    readonly el: HTMLElement,
    config: C,
    private readonly behaviour: ControlBehaviour<C, K>,
    private readonly options: ManagedControlOptions
  ) {
    this.config = config;
    this.shown = options.shown ?? true;
    this.stopFollowing = followMap(config.mapId, (map) => this.attach(map));
  }

  /** The control on the map, if any. */
  get control(): K | undefined {
    return this.slot?.control;
  }

  /** The element the control gave the map, while it is on one. */
  get element(): HTMLElement | undefined {
    return this.slot?.element;
  }

  /** Where the config puts the control. */
  get position(): ControlPosition {
    return this.positionOf(this.config);
  }

  /** Apply `config`; see the module comment. Kept for the next map while there is none. */
  update(config: C): void {
    if (this.destroyed) return;
    const prev = this.config;
    this.config = config;
    const map = this.map;
    const slot = this.slot;
    if (!map || !this.shown) return;
    if (!slot) {
      // The control could not be added with the config before.
      this.add(map);
      return;
    }

    if ((this.behaviour.replaceOn ?? []).some((key) => !isEqual(config[key] ?? null, prev[key] ?? null))) {
      this.replace(map, slot);
      return;
    }
    if (this.positionOf(config) !== this.positionOf(prev)) {
      slot.move(map, this.position);
      this.putInOrder(map);
    }
    this.behaviour.update?.(slot.control, config, prev);
  }

  /**
   * Put the control on the map, or take it off and keep it off, while the
   * component keeps following the map and its config: a control shown again
   * is a new one, with the config as it is then, in its place.
   */
  setShown(shown: boolean): void {
    if (this.destroyed || shown === this.shown) return;
    this.shown = shown;
    const map = this.map;
    if (!map) return;
    if (shown) {
      this.add(map);
    } else {
      this.remove(map);
    }
  }

  /** Take the control off the map and stop following it. Idempotent. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopFollowing();
  }

  private attach(map: Map): (mapRemoved: boolean) => void {
    this.map = map;
    let managed = managedOn.get(map);
    if (!managed) {
      managed = new Set();
      managedOn.set(map, managed);
    }
    managed.add(this);
    if (this.shown) this.add(map);

    return (mapRemoved) => {
      if (mapRemoved) {
        // `Map.remove()` called the control's `onRemove` already.
        this.forget(true);
      } else {
        this.remove(map);
      }
      managedOn.get(map)?.delete(this);
      this.map = undefined;
    };
  }

  /** Add a new control for the config to `map`, in its place; logged when MapLibre refuses it. */
  private add(map: Map): K | undefined {
    try {
      const control = this.behaviour.create(this.config, map);
      const slot = new ControlSlot(control);
      map.addControl(slot, this.position);
      this.slot = slot;
      this.putInOrder(map);
      const element = slot.element;
      if (element) this.stopListening = this.behaviour.listen?.(control, this.config, { map, element });
      return control;
    } catch (error) {
      console.error(`[MaplibreX] Error adding ${this.options.label}:`, error);
      return undefined;
    }
  }

  private remove(map: Map): void {
    const slot = this.slot;
    this.forget(false);
    if (slot && map.hasControl(slot)) map.removeControl(slot);
  }

  /**
   * Drop the control and its listeners, leaving the map alone; `mapRemoved`
   * tells the listeners whether the map was removed (see `listen`).
   */
  private forget(mapRemoved: boolean): void {
    this.stopListening?.(mapRemoved);
    this.stopListening = undefined;
    this.slot = undefined;
  }

  private replace(map: Map, slot: ControlSlot<K>): void {
    this.remove(map);
    const control = this.add(map);
    const element = this.slot?.element;
    if (control && element) this.behaviour.handOver?.(slot.control, control, { map, element });
  }

  private positionOf(config: C): ControlPosition {
    const position = config.position;
    return position && POSITIONS.includes(position) ? (position as ControlPosition) : this.options.defaultPosition;
  }

  /**
   * Move the control's element to its place among the other managed controls
   * in its corner: in the order of their components in the page, the first
   * nearest the corner. MapLibre's own order, nearest the corner first, is
   * the order of the elements in a top corner, and the reverse in a bottom
   * one.
   */
  private putInOrder(map: Map): void {
    const element = this.slot?.element;
    const corner = element?.parentElement;
    if (!element || !corner) return;

    const bottom = this.position.startsWith('bottom');
    const neighbours = [...(managedOn.get(map) ?? [])]
      .filter((other) => other !== this && other.element?.parentElement === corner)
      .map((other) => ({ el: other.el, element: other.element as HTMLElement }))
      .sort((a, b) => (comesBefore(a.element, b.element) ? -1 : 1));
    if (bottom) neighbours.reverse();

    // The neighbours, nearest the corner first, are in the order of the page
    // already: the first one that comes after this control's component is
    // the one this control goes before.
    const next = neighbours.find((other) => comesBefore(this.el, other.el));
    if (next) {
      corner.insertBefore(element, bottom ? next.element.nextSibling : next.element);
      return;
    }
    const previous = neighbours.at(-1);
    if (previous) corner.insertBefore(element, bottom ? previous.element : previous.element.nextSibling);
  }
}

/** Whether element `a` comes before element `b` in the page. */
function comesBefore(a: Element, b: Element): boolean {
  return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/**
 * What the map holds for a managed control: it gives MapLibre the control's
 * element, which the control builds once, and keeps it while the control
 * moves to another corner, so that a move leaves the control itself, and
 * whatever state it has, alone. MapLibre's `Map.remove()` calls its
 * `onRemove`, which the control gets.
 */
class ControlSlot<K extends IControl> implements IControl {
  /** The control's element, from its `onAdd` until its `onRemove`. */
  element?: HTMLElement;
  private moving = false;

  constructor(readonly control: K) {}

  onAdd(map: Map): HTMLElement {
    this.element ??= this.control.onAdd(map);
    return this.element;
  }

  onRemove(map: Map): void {
    if (this.moving) return;
    this.element = undefined;
    this.control.onRemove(map);
  }

  /** Put the element in the corner for `position`, as MapLibre puts a control it adds there. */
  move(map: Map, position: ControlPosition): void {
    this.moving = true;
    try {
      map.removeControl(this);
    } finally {
      this.moving = false;
    }
    map.addControl(this, position);
  }
}
