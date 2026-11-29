/**
 * map-projection - the `projection` attribute of `<.map>` (#68)
 *
 * MapLibre GL JS 5 and 6 keep the projection in the style (maplibre-gl
 * 5.24.0 and 6.5.0, `style/style.ts`): `map.setProjection` stores the very
 * object it is given as the stylesheet's `projection` and draws it, and
 * `map.getProjection` returns that object. It throws while a style document
 * loads ("Style is not done loading."), and fires no move event: it swaps
 * the camera's transform for the new projection's, keeping the camera, and
 * fires `projectiontransition`. A projection set this way is lost on every
 * style change:
 *
 * - a style load (`Style._load`: the first style, or one rebuilt from
 *   scratch) draws the new style's own projection, mercator if it declares
 *   none;
 * - a style diff (`Style.setState`, a style object or a fetched style URL)
 *   runs the diff's `setProjection` when the new style's projection differs
 *   from the current one, the one the map set included, and replaces the
 *   stylesheet, so even a new style that declares the same projection
 *   replaces its object. A diff whose only change is the projection fires
 *   no style event at all.
 *
 * `MapProjection` puts the projection the map's config asks for on the map
 * once the style accepts it: when the map mounts, when the config's
 * projection changes, and after each style change the map hook makes
 * (`followStyleChanges`), once that change has settled (`afterStyleChange`),
 * so that nothing reaches a style that is still loading (#51); the diff
 * that fires nothing settles on the style change timeout. A config without
 * a projection leaves it to the style: no projection call at all.
 *
 * MapLibre has no "unset". When the config no longer asks for a projection,
 * the map goes back to the one the style it shows declares, mercator when
 * it declares none. That declaration is read with `getProjection()` before
 * the map sets its own on that style. Whether the style in place is still
 * the one the map's projection was set on is told by the object
 * `getProjection()` returns: still the one the map gave, or one a style
 * load or diff put there. So a style URL that could not be fetched, which
 * leaves the style as it was, does not make the map's own projection pass
 * for the style's.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';
import { isEqual } from './managed-item';
import { logger } from './logger';
import { afterStyleChange, followStyleChanges } from './style-change';
import { whenStyleReady } from './style-ready';

/** MapLibre's projection specification, as `setProjection` takes it. */
type ProjectionSpecification = Parameters<MapLibreMap['setProjection']>[0];

/** `projection` as the component sends it: a projection name, or MapLibre's specification. */
export type ProjectionConfig = string | object;

/** What MapLibre draws for a style that declares no projection. */
const MERCATOR = { type: 'mercator' };

/** The specification of `projection`: a name is `{ type: name }`, a specification a copy of it. */
function specificationOf(projection: ProjectionConfig): ProjectionSpecification {
  return (typeof projection === 'string' ? { type: projection } : { ...projection }) as ProjectionSpecification;
}

export class MapProjection {
  /** The specification the map last set, while the style it was set on is in place. */
  private ownSet?: ProjectionSpecification;
  /** The projection the style in place declares, read before the map set its own on it. */
  private styleDeclared?: ProjectionSpecification;
  private cancelWait: () => void = () => {};
  private readonly unfollow: () => void;
  private warned = false;

  /**
   * @param wanted the projection the map's config asks for, read each time
   *   the projection is put on the map; `undefined` or `null` leaves it to
   *   the style
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly mapId: string,
    private readonly wanted: () => ProjectionConfig | null | undefined
  ) {
    this.unfollow = followStyleChanges(map, () => this.update());
    this.update();
  }

  /**
   * Put the projection the config asks for on the map once the style
   * accepts it: after the style change in progress, if any, has settled.
   * Call it when the config's projection has changed; the map hook's style
   * changes call it themselves. When the config asks for none and the map
   * has set none, there is nothing to do or undo.
   */
  update(): void {
    this.cancelWait();
    this.cancelWait = () => {};
    if (this.wanted() == null && this.ownSet === undefined) return;

    let cancelReady: (() => void) | undefined;
    const whenReady = () => {
      cancelReady = whenStyleReady(this.map, () => this.apply());
    };
    const cancelChange = afterStyleChange(this.map, whenReady, false);
    if (!cancelChange) whenReady();
    this.cancelWait = () => {
      cancelChange?.();
      cancelReady?.();
    };
  }

  /** No more waiting for the style, and no more following its changes: the map is going. */
  destroy(): void {
    this.cancelWait();
    this.unfollow();
  }

  /** Put the projection the config asks for, or the style's own, on the map, whose style accepts it now. */
  private apply(): void {
    if (!this.supported()) return;
    try {
      const current = this.map.getProjection();
      if (this.ownSet === undefined || current !== this.ownSet) {
        // A style load or diff has put the style's own projection in place.
        this.styleDeclared = current;
        this.ownSet = undefined;
      }

      const wanted = this.wanted();
      if (wanted == null) {
        if (this.ownSet !== undefined) {
          this.map.setProjection(this.styleDeclared ?? { ...MERCATOR });
          this.ownSet = undefined;
        }
        return;
      }

      const next = specificationOf(wanted);
      if (isEqual(next, this.ownSet ?? this.styleDeclared ?? MERCATOR)) return;
      this.map.setProjection(next);
      this.ownSet = next;
    } catch (error) {
      logger.error(`[MaplibreX] Map "${this.mapId}" cannot set its projection:`, error);
    }
  }

  /** Whether the map can set its projection; warns once when it cannot. */
  private supported(): boolean {
    if (typeof this.map.setProjection === 'function' && typeof this.map.getProjection === 'function') return true;
    if (!this.warned) {
      this.warned = true;
      logger.warn(
        `[MaplibreX] Map "${this.mapId}" cannot set its projection: its MapLibre GL JS has no map.setProjection ` +
          '(MapLibre GL JS 5 and later have it), so the style decides the projection.'
      );
    }
    return false;
  }
}
