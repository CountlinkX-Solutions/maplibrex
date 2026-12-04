/**
 * The camera that follows a marker (#139), or a point of a layer (#172)
 *
 * A map given `follow`, the id of a marker on it, keeps that marker at the
 * centre of the map as it moves: on every frame of a move over a
 * `transition` (#136, core/movement.ts), and with every jump. It knows the
 * marker only through core/marker-positions.ts. Zoom, bearing and pitch
 * stay as they are: they are the user's, and the LiveView's.
 *
 * Given the id of a `<.geojson_layer>` and the id of one of its features,
 * it follows that Point feature the same way, by every rule below, and
 * knows it only through core/point-positions.ts: where MapLibre shows it
 * (`pointShown`). A layer gives MapLibre each frame of a move as a write of
 * its source, which MapLibre draws once its worker is done with it and the
 * source's tiles have loaded again, in the render after the source's last
 * `sourcedata` (not its `metadata`, which comes before the tiles reload); a
 * position given to the source is ahead of the screen until then. The camera moves onto each position as MapLibre is about to draw
 * it, in that `sourcedata`, so that the render draws the point and the
 * camera moved together. A marker has no such delay: MapLibre moves its
 * element at once.
 *
 * How it moves the camera without fighting MapLibre:
 *
 * - While nothing else moves the camera, it puts the centre on the marker
 *   itself, with `jumpTo`, once per frame at most, after the marker has
 *   moved in that frame (`whenFrameDrawn`, core/frame-loop.ts). A jump is
 *   no animation: nothing queues up, and the camera is never behind.
 * - A gesture or an animation (a wheel zoom, a pinch, a rotation, a
 *   double-click zoom, a `map:zoom_in`) moves the camera on frames of its
 *   own, and MapLibre's `jumpTo` would stop it: it stops the camera
 *   animation under way and resets the gesture handlers (`Camera.stop`,
 *   maplibre-gl 5 and 6.5), so a wheel zoom would end after one frame. So
 *   while MapLibre moves the camera (`cameraBusy`), the follow leaves it
 *   to MapLibre, and puts the centre on the marker in every frame MapLibre
 *   draws through the map's camera update function (`transformCameraUpdate`),
 *   which MapLibre calls with each camera change and which may override
 *   it. A zoom about the pointer zooms about the marker, then. When a
 *   gesture or an animation ends, the camera glides back onto the marker,
 *   which may have moved while no frame of it was drawn (a rotation held
 *   still, say).
 * - While a finger is on the map, the camera does not jump either (#193).
 *   MapLibre starts a pinch or a two-finger rotation only once the fingers
 *   have moved far enough, and until then nothing moves the camera; a jump
 *   meanwhile resets the gesture handlers on maplibre-gl 5 and 6.5, and the
 *   two-finger one forgets the fingers it was given and ignores every move
 *   of theirs after that. So the camera leaves the map to the fingers:
 *   the camera update function keeps the marker at the centre on every
 *   frame their gesture draws, and once the last finger is lifted the
 *   camera glides back onto the marker, which went on meanwhile.
 * - After a tap, it does not jump either until MapLibre's tap interval has
 *   passed with no new touch (`TAP_INTERVAL`): MapLibre takes the next
 *   touch with the tap, as the second of a double tap, which zooms in, or
 *   as the drag of a tap-then-drag, which zooms, and a jump in between
 *   would make it forget the tap on maplibre-gl 5 and 6.5; the next finger
 *   would then pan the map, and end following. A touch that was no tap, a
 *   pinch or a drag, is followed by the glide at once.
 * - A wheel zoom is busy only while it draws: it draws a frame on every
 *   frame until its last, and MapLibre counts it as active and zooming for
 *   200 milliseconds after that, with no frame to come, then ends it on a
 *   frame of its own (see `wheelDrawing` and `cameraBusy`). From the frame
 *   after its last, the camera is put on the marker on every frame again,
 *   at once: the zoom's frames had the marker at the centre, so there is
 *   no gap to glide over.
 * - A glide closes the gap between the centre and the marker: it moves the
 *   camera with the marker and takes the gap off over `GLIDE_DURATION`, so
 *   that the gap never grows while the marker moves on.
 * - The camera update function is the follow's while it has a marker to
 *   follow, and calls the one the map had before, the application's own,
 *   whose centre it then overrides; it gives that one back when it stops.
 *   maplibre-gl 6 sets it with `setTransformCameraUpdate`, 5 has it as the
 *   `transformCameraUpdate` property.
 * - When following starts, the camera glides onto the marker over
 *   `GLIDE_DURATION` when the marker is on screen, and jumps to it when it
 *   is not, while the map has not loaded yet, and under
 *   `prefers-reduced-motion: reduce`, under which the marker jumps too.
 *
 * What ends following, which the LiveView hears in `map:follow_ended`
 * unless it renders a new `follow` itself:
 *
 * - The user taking the camera (`reason: "user"`): dragging the map with
 *   the mouse or one finger, panning it with the arrow keys, a box zoom,
 *   and the geolocate control. A wheel or pinch zoom, a double-click, the
 *   zoom keys, a rotation or a pitch do not: they keep the marker at the
 *   centre. A pinch moves the map too, which two fingers on the map tell
 *   from a drag.
 * - A camera command that moves the centre (`reason: "command"`): a flight
 *   or jump to a `center`, a fit to bounds, or a new `center` or `bounds`.
 *
 * A marker not on the map, not there yet or gone, is followed as it comes.
 * While it is away, and while the user drags the marker itself, the camera
 * stays where it is, and goes onto the marker again when it comes back or
 * is dropped. Its camera update function is off then: nothing pins the
 * centre. A feature is away while MapLibre shows no Point of its id in the
 * layer: the layer not on the map, the feature not in its data, or not a
 * Point, or a layer without ids of the data's own (`generate_id`, data from
 * a URL). When it cannot be followed while its layer stays as it is (all
 * but the first two), the console says why, once per followed feature;
 * so it does for the id of a layer of the map that is no `<.geojson_layer>`,
 * which the map's `styledata`, in the render after a layer is added, tells.
 */

import * as maplibregl from 'maplibre-gl';
import { centreMayChangeZoom } from './camera-reports';
import type { FeatureId } from './feature-diff';
import { onEveryFrame, whenFrameDrawn } from './frame-loop';
import { markerPosition, onMarkerMove } from './marker-positions';
import { mercatorOffset, offsetPosition, type Position } from './movement';
import { logger } from './logger';
import { onPointShown, pointShown, publishesPoints, whyPointNotShown } from './point-positions';
import { followReducedMotion } from './reduced-motion';

/** Why following ended, as `map:follow_ended` says. */
export type FollowEndReason = 'user' | 'command';

/** A feature of a `<.geojson_layer>` the camera follows (#172): the layer's id and the feature's. */
export interface FollowedFeature {
  layerId: string;
  featureId: FeatureId;
}

/** What the camera follows: the id of a marker, or a feature of a layer (#172). */
export type FollowTarget = string | FollowedFeature;

/** Where what the camera follows is drawn, and whether the user drags it (a marker). */
interface Drawn {
  lngLat: Position;
  dragged?: true;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `follow` as the map's config gives it: a marker's id, a non-empty string;
 * a feature, the id of a layer and a string or finite number; anything
 * else, nothing.
 */
function targetOf(follow: unknown): FollowTarget | undefined {
  if (typeof follow === 'string') return follow || undefined;
  if (!isObject(follow)) return undefined;
  const { layerId, featureId } = follow;
  const validId = typeof featureId === 'string' || (typeof featureId === 'number' && Number.isFinite(featureId));
  return typeof layerId === 'string' && layerId !== '' && validId ? { layerId, featureId } : undefined;
}

function sameTarget(a: FollowTarget | undefined, b: FollowTarget | undefined): boolean {
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  return a.layerId === b.layerId && a.featureId === b.featureId;
}

/** Where `target` is drawn on the map `mapId` now: a feature where MapLibre shows it; undefined while it is not there. */
function drawnNow(mapId: string, target: FollowTarget): Drawn | undefined {
  if (typeof target === 'string') return markerPosition(mapId, target);
  const lngLat = pointShown(mapId, target.layerId, target.featureId);
  return lngLat && { lngLat };
}

/**
 * Call `heard` with where `target` is drawn on the map `mapId` each time it
 * moves, comes or goes, until the returned function is called.
 */
function hear(mapId: string, target: FollowTarget, heard: (drawn: Drawn | undefined) => void): () => void {
  if (typeof target === 'string') return onMarkerMove(mapId, target, heard);
  return onPointShown(mapId, target.layerId, target.featureId, (lngLat) => heard(lngLat && { lngLat }));
}

/** Why a feature of a layer of the map that is no `<.geojson_layer>` is not followed (#172). */
const notGeoJSONLayer = (layerId: string) =>
  `"${layerId}" is not a <.geojson_layer>, and the camera follows the features of a <.geojson_layer> only`;

/** How long the camera takes to glide onto the marker, in milliseconds. */
export const GLIDE_DURATION = 500;

/** The event data of the camera's own moves, by which its listeners know them. */
const OWN_MOVE = { maplibrexFollow: true };

/** The input events that say how many fingers touch the map. */
const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;

/** MapLibre's gesture handlers other than the wheel's, by their names on the map. */
const HANDLERS = ['dragPan', 'boxZoom', 'dragRotate', 'keyboard', 'doubleClickZoom', 'touchZoomRotate', 'touchPitch'] as const;

/**
 * MapLibre's tap rules (`MAX_TOUCH_TIME`, `MAX_DIST` and `MAX_TAP_INTERVAL`
 * in `ui/handler/tap_recognizer.ts`, the same in maplibre-gl 5.15.0, 6.5.0
 * and 6.20.0): a tap is a touch of one or two fingers lifted within
 * `TAP_TIME` milliseconds of its first, none of them having moved more than
 * `TAP_DISTANCE` pixels from where it was put down (MapLibre counts them in
 * the map's pixels, the same as the page's unless the map is scaled with
 * CSS); MapLibre takes the touch after it with it when it comes within
 * `TAP_INTERVAL` milliseconds of the lift (`TapRecognizer`,
 * `TapDragZoomHandler`).
 */
const TAP_TIME = 500;
const TAP_DISTANCE = 30;
const TAP_INTERVAL = 500;

/** The keys MapLibre's keyboard handler pans the map with, without shift. */
const PAN_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/** MapLibre's `CameraUpdateTransformFunction`. */
type CameraUpdate = NonNullable<maplibregl.MapOptions['transformCameraUpdate']>;

/**
 * Where a map holds its camera update function: maplibre-gl 6 sets it with
 * `setTransformCameraUpdate` and keeps it on its camera, which has no
 * public getter; maplibre-gl 5 has it as a property of the map.
 */
interface CameraUpdateHolder {
  setTransformCameraUpdate?(update: CameraUpdate | null): void;
  _camera?: { transformCameraUpdate?: CameraUpdate | null };
  transformCameraUpdate?: CameraUpdate | null;
}

function cameraUpdateOf(map: maplibregl.Map): CameraUpdate | null {
  const holder = map as unknown as CameraUpdateHolder;
  const update =
    typeof holder.setTransformCameraUpdate === 'function'
      ? holder._camera?.transformCameraUpdate
      : holder.transformCameraUpdate;
  return update ?? null;
}

function setCameraUpdate(map: maplibregl.Map, update: CameraUpdate | null): void {
  const holder = map as unknown as CameraUpdateHolder;
  if (typeof holder.setTransformCameraUpdate === 'function') holder.setTransformCameraUpdate(update);
  else holder.transformCameraUpdate = update;
}

/**
 * Whether the wheel zoom draws frames now: its handler's own `_active`,
 * true from the first turn of the wheel to the zoom's last frame
 * (`ScrollZoomHandler`, maplibre-gl 5.24, 6.5 and 6.20). Its `isActive()`
 * says more: it stays true for 200 milliseconds after that last frame,
 * while the zoom's end waits on a timeout, with no frame to come. A
 * maplibre-gl without `_active` is taken at its `isActive()`.
 */
function wheelDrawing(wheel: maplibregl.Map['scrollZoom']): boolean {
  const drawing = (wheel as unknown as { _active?: unknown })._active;
  return typeof drawing === 'boolean' ? drawing : wheel.isActive();
}

/** What the follow reads of MapLibre's move events. */
interface MoveEvent {
  maplibrexFollow?: boolean;
  geolocateSource?: boolean;
  originalEvent?: unknown;
}

/** Whether `event`, the input event of a move, is MapLibre's keyboard handler panning the map. */
function isKeyboardPan(event: unknown): boolean {
  const key = (event as Partial<KeyboardEvent> | undefined)?.key;
  return typeof key === 'string' && PAN_KEYS.has(key) && !(event as KeyboardEvent).shiftKey;
}

/** Whether the visitor asks for less motion now. */
function motionReduced(): boolean {
  let reduced = false;
  followReducedMotion((value) => (reduced = value))();
  return reduced;
}

/** Slow at both ends: a glide starts and ends without a jolt. */
function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Whether the camera command `command` (`fly_to` or `map:fly_to`, ...),
 * with `payload`, moves the centre of the map: a flight or a jump to a
 * `center`, or a fit to bounds. It ends following; a command that only
 * zooms, turns or tilts the map keeps it.
 */
export function commandMovesCentre(command: string, payload: unknown): boolean {
  const name = command.replace(/^map:/, '');
  if (name === 'fit_bounds') return true;
  const center = (payload as { center?: unknown } | null | undefined)?.center;
  return (name === 'fly_to' || name === 'jump_to') && center !== undefined && center !== null;
}

export interface FollowCameraOptions {
  /** Following ended while the LiveView still asks for it: tell the LiveView. */
  ended(target: FollowTarget, reason: FollowEndReason): void;
  /** The camera is about to go onto the marker: what else was to move it gives way. */
  taking?(): void;
}

/** The camera of one map, following the marker or the feature the LiveView names, or none. */
export class FollowCamera {
  /** What the LiveView asks to follow, followed or not. */
  private asked?: FollowTarget;
  /** Whether `asked` is followed: until the user or a command takes the camera. */
  private following = false;
  private stopHearing?: () => void;
  /** Where the followed marker or feature is drawn, while it is on the map. */
  private marker?: Drawn;
  /** The glide onto the marker under way: the gap it closes, since when, and its frames. */
  private glide?: { gap: [number, number]; start: number; stop: () => void };
  /** Whether the camera was held back from the marker while MapLibre moved it. */
  private behind = false;
  /** Whether the last frame MapLibre drew of a camera move of its own was a wheel zoom's, until another move starts or it ends. */
  private wheelMoved = false;
  /** Whether the map's camera update function is the follow's. */
  private pinned = false;
  /** The camera update function the map had before. */
  private previous: CameraUpdate | null = null;
  /** How many fingers touch the map: two or more pinch, one drags. */
  private touches = 0;
  /**
   * The touch under way, from its first finger on the map to its last
   * lifted: when it began, where each finger was put down, by identifier,
   * and whether it may still be a tap.
   */
  private touch?: { start: number; downAt: Map<number, [number, number]>; tap: boolean };
  /** Stops the wait after a tap (see `TAP_INTERVAL`), while there is one: the camera holds still meanwhile. */
  private afterTap?: () => void;
  /** Whether the map has loaded: until it has, there is nothing to glide over. */
  private loaded: boolean;
  /** The features the console was told cannot be followed, by `[layerId, featureId]` as JSON (#172). */
  private readonly warned = new Set<string>();
  private readonly detach: () => void;

  constructor(
    private readonly map: maplibregl.Map,
    private readonly mapId: string,
    private readonly options: FollowCameraOptions
  ) {
    this.loaded = map.loaded();
    const onLoad = () => {
      this.loaded = true;
    };
    if (!this.loaded) map.once('load', onLoad);
    map.on('dragstart', this.onDragStart);
    map.on('movestart', this.onMoveStart);
    map.on('move', this.onMove);
    map.on('moveend', this.onMoveEnd);
    map.on('boxzoomend', this.onBoxZoomEnd);
    map.on('styledata', this.warnUnfollowable);
    // Before MapLibre's own listeners on the container, which bubble.
    const container = map.getCanvasContainer();
    const listening = { capture: true, passive: true };
    for (const type of TOUCH_EVENTS) container.addEventListener(type, this.onTouch, listening);

    this.detach = () => {
      map.off('load', onLoad);
      map.off('dragstart', this.onDragStart);
      map.off('movestart', this.onMoveStart);
      map.off('move', this.onMove);
      map.off('moveend', this.onMoveEnd);
      map.off('boxzoomend', this.onBoxZoomEnd);
      map.off('styledata', this.warnUnfollowable);
      for (const type of TOUCH_EVENTS) container.removeEventListener(type, this.onTouch, listening);
    };
  }

  /**
   * Follow the marker or the feature `follow` names, or none: what the
   * LiveView renders in `follow`. What it follows already changes nothing,
   * also once the user has taken the camera; another one, or none, stops
   * following the one before without telling the LiveView, which asked for
   * it.
   */
  follow(follow: FollowTarget | null | undefined): void {
    const asked = targetOf(follow);
    if (sameTarget(asked, this.asked)) return;
    this.stopFollowing();
    this.asked = asked;
    if (!asked) return;

    this.following = true;
    this.stopHearing = hear(this.mapId, asked, this.onMarker);
    const drawn = drawnNow(this.mapId, asked);
    if (drawn) this.onMarker(drawn);
    else this.warnUnfollowable();
  }

  /** The user or a command took the camera: following ends, and the LiveView is told. */
  end(reason: FollowEndReason): void {
    if (!this.following || !this.asked) return;
    this.stopFollowing();
    this.options.ended(this.asked, reason);
  }

  /** The map is going: no more following, and nothing to tell. */
  destroy(): void {
    this.stopFollowing();
    this.endWaitAfterTap();
    this.asked = undefined;
    this.detach();
  }

  private stopFollowing(): void {
    this.following = false;
    this.stopHearing?.();
    this.stopHearing = undefined;
    this.marker = undefined;
    this.behind = false;
    this.endGlide();
    this.unpin();
  }

  /** The followed marker or feature moved, turned, came on the map or left it. */
  private readonly onMarker = (drawn: Drawn | undefined): void => {
    if (!this.following) return;
    const wasFollowed = !!this.marker && !this.marker.dragged;
    if (!drawn || drawn.dragged) {
      // Gone, or placed by the user's pointer: the camera stays where it is.
      this.marker = drawn;
      this.behind = false;
      this.endGlide();
      this.unpin();
      if (!drawn) this.warnUnfollowable();
      return;
    }

    if (!this.marker) this.options.taking?.();
    this.marker = drawn;
    this.pin();
    if (wasFollowed) whenFrameDrawn(this.apply);
    else this.approach();
  };

  /**
   * Say in the console why the feature followed is not, once per feature,
   * when it cannot be while its layer stays as it is (#172): what its layer
   * says, or that the map's layer of that id is no `<.geojson_layer>`. A
   * feature or a layer that is not there yet may come: nothing is said.
   */
  private readonly warnUnfollowable = (): void => {
    const asked = this.asked;
    if (!this.following || typeof asked !== 'object' || this.marker) return;
    const { layerId, featureId } = asked;
    const key = JSON.stringify([layerId, featureId]);
    if (this.warned.has(key)) return;
    const reason =
      whyPointNotShown(this.mapId, layerId, featureId) ??
      (!publishesPoints(this.mapId, layerId) && this.map.getLayer(layerId) ? notGeoJSONLayer(layerId) : undefined);
    if (!reason) return;
    this.warned.add(key);
    logger.warn(
      `[MaplibreX] Map "${this.mapId}" does not follow feature ${JSON.stringify(featureId)} of layer "${layerId}": ${reason}.`
    );
  };

  /**
   * Go onto the marker: gliding when it is on screen, at once when it is
   * not, while the map has not loaded, or under reduced motion. While
   * MapLibre moves the camera, or a finger is on the map (`cameraBusy`),
   * the camera update function puts it on the marker in the next frame
   * MapLibre draws, and the camera goes onto it once nothing holds it back.
   */
  private approach(): void {
    this.endGlide();
    const marker = this.marker;
    if (!marker) return;
    if (this.loaded && !this.cameraBusy() && !motionReduced() && this.onScreen(marker.lngLat)) {
      const { lng, lat } = this.map.getCenter();
      const gap = mercatorOffset(marker.lngLat, [lng, lat]);
      if (gap[0] !== 0 || gap[1] !== 0) {
        this.glide = { gap, start: performance.now(), stop: onEveryFrame(this.onGlideFrame) };
        return;
      }
    }
    whenFrameDrawn(this.apply);
  }

  private readonly onGlideFrame = (now: number): void => {
    if (this.glide && now - this.glide.start >= GLIDE_DURATION) this.endGlide();
    whenFrameDrawn(this.apply);
  };

  private endGlide(): void {
    this.glide?.stop();
    this.glide = undefined;
  }

  /**
   * Whether MapLibre moves the camera now with frames of its own, or may
   * start to, which a jump would stop: a finger on the map, or a tap whose
   * next touch may come, whose gesture a jump would end before it moves the
   * map on maplibre-gl 5 and 6.5 (#193); an animation, a gesture under way,
   * or a gesture let go whose end or inertia MapLibre starts on its next
   * frame. A wheel zoom
   * only while it draws (`wheelDrawing`): after its last frame MapLibre
   * still counts it as active and zooming for 200 milliseconds, then as
   * moving until its next frame fires `zoomend` and `moveend` (maplibre-gl
   * 6.20), all with no frame of the zoom to come, and the marker would
   * drift off the centre meanwhile. A jump then ends nothing early:
   * maplibre-gl 5 and 6.5 end the zoom there and keep the wheel's next turn,
   * and 6.20's jumps leave the gesture handlers alone.
   */
  private cameraBusy(): boolean {
    if (this.touches > 0 || this.afterTap) return true;
    if (!this.map.isMoving()) return false;
    if (HANDLERS.some((name) => this.map[name].isActive())) return true;
    const wheel = this.map.scrollZoom;
    if (wheel.isActive()) return wheelDrawing(wheel);
    // Moving still, with no handler active: a wheel zoom's end, when the
    // last frame was the zoom's; else an animation, or a gesture's end.
    return !this.wheelMoved;
  }

  /** Whether `lngLat` is on the map's canvas. */
  private onScreen(lngLat: Position): boolean {
    const canvas = this.map.getCanvas();
    const { x, y } = this.map.project(lngLat);
    return x >= 0 && y >= 0 && x <= canvas.clientWidth && y <= canvas.clientHeight;
  }

  /** Where the centre is to be now: on the marker, or the part of the gap left off it while the camera glides. */
  private centre(now = performance.now()): Position | undefined {
    const marker = this.marker;
    if (!marker || marker.dragged) return undefined;
    if (!this.glide) return marker.lngLat;
    const t = Math.min(1, Math.max(0, (now - this.glide.start) / GLIDE_DURATION));
    const left = 1 - easeInOut(t);
    return offsetPosition(marker.lngLat, [this.glide.gap[0] * left, this.glide.gap[1] * left]);
  }

  /**
   * Put the centre where it is to be, keeping the zoom (on a globe a centre
   * alone would change it), unless MapLibre moves the camera now. Held back
   * meanwhile, the camera glides back onto the marker once it can; not by a
   * wheel zoom, whose next frame puts the marker at the centre.
   */
  private readonly apply = (): void => {
    const centre = this.centre();
    if (!centre || !this.pinned) return;
    if (this.cameraBusy()) {
      if (!wheelDrawing(this.map.scrollZoom)) this.behind = true;
      return;
    }
    if (this.behind) {
      this.behind = false;
      this.approach();
      return;
    }
    const { lng, lat } = this.map.getCenter();
    if (lng === centre[0] && lat === centre[1]) return;
    const zoom = centreMayChangeZoom(this.map) ? { zoom: this.map.getZoom() } : {};
    this.map.jumpTo({ center: centre, ...zoom }, OWN_MOVE);
  };

  /**
   * The map's camera update function while it follows a marker: every
   * camera change MapLibre makes, its frames included, has the marker at
   * the centre, after what the map's own function changed. A drag of the
   * map by the user takes the camera instead: from its first step, which
   * MapLibre draws before it fires `dragstart`.
   */
  private readonly cameraUpdate: CameraUpdate = (next) => {
    const approved = this.previous?.(next) ?? {};
    const centre = this.centre();
    if (!centre) return approved;
    if (this.map.dragPan?.isActive() && this.touches < 2) {
      this.end('user');
      return approved;
    }
    return { ...approved, center: new maplibregl.LngLat(centre[0], centre[1]) };
  };

  private pin(): void {
    if (this.pinned) return;
    this.previous = cameraUpdateOf(this.map);
    setCameraUpdate(this.map, this.cameraUpdate);
    this.pinned = true;
  }

  /** Give the map back its camera update function, unless another has replaced the follow's since. */
  private unpin(): void {
    if (!this.pinned) return;
    this.pinned = false;
    if (cameraUpdateOf(this.map) === this.cameraUpdate) setCameraUpdate(this.map, this.previous);
    this.previous = null;
  }

  /**
   * Count the fingers on the map, on every touch event, before MapLibre's
   * handlers hear it, and tell a tap from other touches by MapLibre's rules
   * (see `TAP_TIME`). Once the last finger is lifted, the camera waits for
   * the touch MapLibre may take with a tap; after any other touch it goes
   * back onto the marker it was held back from on the next frame: MapLibre
   * has heard the touch end by then, and a gesture it ends, or lets go with
   * inertia, keeps the camera busy until its `moveend`.
   */
  private readonly onTouch = (event: Event): void => {
    const container = this.map.getCanvasContainer();
    const fingers = Array.from((event as TouchEvent).touches ?? []).filter((t) => container.contains(t.target as Node));
    const before = this.touches;
    this.touches = fingers.length;
    const now = performance.now();
    if (before === 0 && fingers.length > 0) {
      this.endWaitAfterTap();
      this.touch = { start: now, downAt: new Map(), tap: true };
    }

    const touch = this.touch;
    if (touch) {
      if (event.type === 'touchcancel' || fingers.length > 2) touch.tap = false;
      for (const finger of fingers) {
        const down = touch.downAt.get(finger.identifier);
        if (!down) touch.downAt.set(finger.identifier, [finger.clientX, finger.clientY]);
        else if (Math.hypot(finger.clientX - down[0], finger.clientY - down[1]) > TAP_DISTANCE) touch.tap = false;
      }
    }
    if (before === 0 || fingers.length > 0) return;

    // The last finger is lifted.
    this.touch = undefined;
    if (touch?.tap && now - touch.start <= TAP_TIME) {
      this.waitAfterTap(now);
    } else if (this.behind) {
      const stop = onEveryFrame(() => {
        stop();
        whenFrameDrawn(this.apply);
      });
    }
  };

  /**
   * Hold the camera still from the lift of a tap at `lifted` until
   * MapLibre's tap interval has passed with no new touch, then put it where
   * it is to be: back onto the marker, gliding, when it was held back.
   */
  private waitAfterTap(lifted: number): void {
    this.afterTap = onEveryFrame((now) => {
      if (now - lifted < TAP_INTERVAL) return;
      this.endWaitAfterTap();
      whenFrameDrawn(this.apply);
    });
  }

  private endWaitAfterTap(): void {
    this.afterTap?.();
    this.afterTap = undefined;
  }

  /** A drag of the map, with the mouse or one finger: two are a pinch. */
  private readonly onDragStart = (): void => {
    if (this.touches < 2) this.end('user');
  };

  /** The arrow keys pan the map, and the geolocate control takes it to the user. */
  private readonly onMoveStart = (event?: MoveEvent): void => {
    if (event?.maplibrexFollow) return;
    this.wheelMoved = false;
    if (event?.geolocateSource || isKeyboardPan(event?.originalEvent)) this.end('user');
  };

  private readonly onBoxZoomEnd = (): void => {
    this.end('user');
  };

  /** A frame of a camera move of MapLibre's own: a gesture's or an animation's. */
  private readonly onMove = (event?: MoveEvent): void => {
    if (!event?.maplibrexFollow) this.wheelMoved = this.map.scrollZoom.isActive();
  };

  /** A gesture or an animation ended: the camera glides back onto the marker, which went on meanwhile. */
  private readonly onMoveEnd = (event?: MoveEvent): void => {
    if (event?.maplibrexFollow) return;
    this.wheelMoved = false;
    if (!this.pinned || this.glide || this.cameraBusy()) return;
    const centre = this.centre();
    const { lng, lat } = this.map.getCenter();
    if (this.behind || (centre && (lng !== centre[0] || lat !== centre[1]))) {
      this.behind = false;
      this.approach();
    }
  };
}
