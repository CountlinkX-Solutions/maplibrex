/**
 * DrawHook - the LiveView hook of `<.draw>`, which lets the user draw and
 * edit shapes on the map with Terra Draw (#121)
 *
 * Terra Draw is imported when the first `<.draw>` mounts
 * (utils/terra-draw-lazy-loader.ts); an application that has not installed
 * it gets an error in the console that says what to install, and no
 * drawing. The component follows the map registered under its map id
 * (`followMap`): it can come before or after the map, and moves to a map
 * rendered again under that id.
 *
 * The drawing. Terra Draw keeps the shapes it draws in a store of its own,
 * which `stop()` clears, and draws them with GeoJSON sources and layers it
 * adds to the map's style when it starts. The hook keeps the shapes too, as
 * it last pushed them (draw/shapes.ts): those the user finished drawing and
 * has not deleted. Each time Terra Draw starts, a new Terra Draw with a new
 * adapter for the map, it is given those shapes and the current mode. So the
 * drawing comes back
 *
 * - after a style change the map hook makes (core/style-change.ts): Terra
 *   Draw stops before MapLibre takes the new style in, while its sources and
 *   layers are still on the outgoing one, and starts again once the change
 *   has settled, after the other components have put their layers back, so
 *   its layers go on top of theirs;
 * - after a style taken in some other way, such as by the application's own
 *   `setStyle`: once the style accepts layers again, Terra Draw's sources
 *   are missing from it, and it starts again;
 * - on a map rendered again under the component's map id;
 * - after a change to `modes`, which Terra Draw takes only when it is
 *   created (draw/modes.ts). A shape of a mode no longer set up is kept, and
 *   not shown, with a warning, until its mode is set up again.
 *
 * A shape the user is drawing when Terra Draw starts again is not finished,
 * and is lost; a selected shape comes back unselected.
 *
 * `mode` is set on the running Terra Draw as it changes, without starting it
 * again. `id` and `mapId` are read at mount.
 *
 * Events. A shape the user finishes is pushed as `draw:created`; an edit in
 * the select mode, once it ends (the drag of a shape or a vertex is
 * released, a vertex is deleted), as `draw:updated`, with the shape as it is
 * then; a shape the user deletes, as `draw:deleted`, with the shape as it was
 * last pushed. Each payload is `{draw_id, feature}`. A vertex inserted at the
 * midpoint of an edge pushes nothing: the shape is the same, and the next
 * edit pushes it with the new vertex. Shapes Terra Draw is given or takes
 * away through its API (when it starts again, or `features` in a later
 * version) push nothing. As for every component, only the events in `events`
 * are pushed (core/push.ts).
 *
 * The cursor. Terra Draw sets a cursor over the map's canvas as its modes
 * change and the pointer moves over shapes. It goes through the canvas's
 * claims (core/canvas-cursor.ts), which the layers that show a cursor over
 * their features share: the latest claim shows, and the drawing's comes
 * back when a layer gives its own up.
 */

import type { Map as MapLibreMap } from 'maplibre-gl';
import type { HookContext, LiveViewHook } from '../types';

import { claimCursor, releaseCursor } from '../core/canvas-cursor';
import { logger } from '../core/logger';
import { followMap, type MapDetach } from '../core/map-manager';
import { push } from '../core/push';
import { afterStyleChange, beforeStyleChanges } from '../core/style-change';
import { isStyleReady } from '../core/style-ready';
import { createModes, type DrawModeName, isDrawMode, STATIC_MODE } from '../draw/modes';
import { type Shape, shapeOf } from '../draw/shapes';
import { loadTerraDraw, type TerraDrawModules } from '../utils/terra-draw-lazy-loader';

/** The `data-config` `<.draw>` renders. */
interface DrawConfig {
  id: string;
  mapId: string;
  /** The mode to draw in, one of `modes`; null: nothing can be drawn. */
  mode: DrawModeName | null;
  /** The modes to set up, in their order. */
  modes: DrawModeName[];
  events?: string[] | 'all';
}

type TerraDraw = InstanceType<TerraDrawModules['terraDraw']['TerraDraw']>;
type FeatureId = Parameters<TerraDraw['getSnapshotFeature']>[0];

/** The edits that end with Terra Draw's `finish` event and change a shape; see the module comment. */
const EDITS = new Set(['dragFeature', 'dragCoordinate', 'dragCoordinateResize', 'deleteCoordinate', 'edit']);

/** One Terra Draw running on a map, from its start to its stop. */
interface Session {
  map: MapLibreMap;
  draw?: TerraDraw;
  /** `start()` and the shapes and mode it was given are done. */
  started: boolean;
}

class Drawing {
  /** The shapes the user has drawn and not deleted, by id, as last pushed. */
  private readonly shapes = new Map<FeatureId, Shape>();
  private modules?: TerraDrawModules;
  /** The map followed, once it is there. */
  private map?: MapLibreMap;
  /** Terra Draw running on `map`, while it is. */
  private session?: Session;
  /** Cancels the wait for a style change on `map` to settle, while Terra Draw waits for one. */
  private cancelStyleWait?: () => void;
  /** The map Terra Draw could not start on: not tried again until `modes` changes or another map comes. */
  private failedOn?: MapLibreMap;
  private stopFollowing: () => void = () => {};
  private destroyed = false;

  constructor(
    private readonly hook: HookContext,
    private config: DrawConfig
  ) {}

  /** Load Terra Draw, then follow the map. */
  async mount(): Promise<void> {
    try {
      this.modules = await loadTerraDraw();
    } catch {
      // The loader has logged what to install.
      return;
    }
    if (this.destroyed) return;
    this.stopFollowing = followMap(this.config.mapId, (map) => this.attach(map));
  }

  update(config: DrawConfig): void {
    const previous = this.config;
    this.config = config;

    if (previous.modes.join() !== config.modes.join()) {
      const map = this.map;
      this.stop(false);
      this.failedOn = undefined;
      if (map) this.startWhenReady(map);
    } else if (previous.mode !== config.mode && this.session?.started) {
      this.setMode(this.session);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.stopFollowing();
  }

  private attach(map: MapLibreMap): MapDetach {
    this.map = map;
    const onStyleData = () => this.styleChanged(map);
    map.on('styledata', onStyleData);
    // Terra Draw's sources and layers come off the outgoing style while they are on it.
    const stopPreparing = beforeStyleChanges(map, () => {
      this.stop(false);
      this.startWhenReady(map);
    });
    this.startWhenReady(map);

    return (mapRemoved) => {
      map.off('styledata', onStyleData);
      stopPreparing();
      this.cancelStyleWait?.();
      this.cancelStyleWait = undefined;
      this.stop(mapRemoved);
      this.map = undefined;
    };
  }

  /**
   * Start Terra Draw on `map` now, or once no style change holds the
   * components back and the style takes sources and layers.
   */
  private startWhenReady(map: MapLibreMap): void {
    if (this.map !== map || this.session || this.cancelStyleWait || this.failedOn === map) return;

    const cancel = afterStyleChange(
      map,
      () => {
        this.cancelStyleWait = undefined;
        // After the other components waiting for the change have put their layers back.
        queueMicrotask(() => this.startWhenReady(map));
      },
      true
    );
    if (cancel) {
      this.cancelStyleWait = cancel;
      return;
    }
    // Otherwise the next `styledata` asks again.
    if (isStyleReady(map)) this.start(map);
  }

  /** The style of `map` changed: start Terra Draw if it waits for it, or again if the style dropped it. */
  private styleChanged(map: MapLibreMap): void {
    const session = this.session;
    if (!session) {
      this.startWhenReady(map);
    } else if (session.started && isStyleReady(map) && !map.getSource(`${this.config.id}-polygon`)) {
      // A style taken in without `changeStyle`: Terra Draw's sources and layers went with the old one.
      this.stop(true);
      queueMicrotask(() => this.startWhenReady(map));
    }
  }

  private start(map: MapLibreMap): void {
    const { terraDraw, adapter } = this.modules!;
    const config = this.config;
    const session: Session = { map, started: false };
    this.session = session;
    let registered = false;

    try {
      const mapAdapter = new adapter.TerraDrawMapLibreGLAdapter({ map, prefixId: config.id });
      mapAdapter.setCursor = (cursor) => {
        if (cursor === 'unset') releaseCursor(session);
        else claimCursor(map.getCanvas(), session, cursor);
      };

      const draw = new terraDraw.TerraDraw({
        adapter: mapAdapter,
        modes: createModes(terraDraw, config.modes.filter(isDrawMode))
      });
      session.draw = draw;
      draw.on('finish', (id, context) => this.finished(session, id, context.action));
      draw.on('change', (ids, type, context) => this.changed(session, ids, type, context));

      draw.start();
      registered = true;
      this.restore(draw);
      session.started = true;
      this.setMode(session);
      logger.debug(`[MaplibreX] Drawing "${config.id}" started on map "${config.mapId}"`);
    } catch (error) {
      console.error(`[MaplibreX] <.draw id="${config.id}"> cannot draw on map "${config.mapId}":`, error);
      this.failedOn = map;
      if (registered) {
        this.stop(false);
      } else {
        // Terra Draw's adapter would take off what is on the map under its ids, which may be another drawing's.
        this.session = undefined;
        releaseCursor(session);
      }
    }
  }

  /** Give `draw` the shapes drawn so far; those of a mode not set up are kept, not shown. */
  private restore(draw: TerraDraw): void {
    if (this.shapes.size === 0) return;
    const shapes = [...this.shapes.values()] as Parameters<TerraDraw['addFeatures']>[0];
    const refused = draw.addFeatures(shapes).filter((result) => !result.valid);
    if (refused.length > 0) {
      const count = refused.length === 1 ? '1 shape' : `${refused.length} shapes`;
      console.warn(
        `[MaplibreX] <.draw id="${this.config.id}"> does not show ${count} it cannot draw with its modes, until they are set up again:`,
        refused
      );
    }
  }

  private setMode(session: Session): void {
    const { mode, modes } = this.config;
    try {
      session.draw?.setMode(mode && modes.includes(mode) ? mode : STATIC_MODE);
    } catch (error) {
      console.error(`[MaplibreX] <.draw id="${this.config.id}"> cannot draw in mode ${JSON.stringify(mode)}:`, error);
    }
  }

  /**
   * Stop the running Terra Draw, if any, and give its cursor back. `lost`:
   * its map, or the style its sources and layers were on, is gone, so it
   * cannot take them off.
   */
  private stop(lost: boolean): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    releaseCursor(session);

    try {
      session.draw?.stop();
    } catch (error) {
      if (lost) logger.debug(`[MaplibreX] Drawing "${this.config.id}" stopped without its sources:`, error);
      else console.error(`[MaplibreX] Error stopping <.draw id="${this.config.id}">:`, error);
    }
  }

  /** Terra Draw's `finish`: the user finished drawing the shape `id`, or an edit of it. */
  private finished(session: Session, id: FeatureId, action: string): void {
    if (session !== this.session) return;
    const created = action === 'draw';
    if (!created && !EDITS.has(action)) return;

    const feature = session.draw?.getSnapshotFeature(id);
    if (!feature) return;
    const shape = shapeOf(feature);
    this.shapes.set(id, shape);
    push(this.hook, created ? 'draw:created' : 'draw:updated', { draw_id: this.config.id, feature: shape });
  }

  /** Terra Draw's `change`: the shapes `ids` were deleted, for `type` `"delete"`. */
  private changed(session: Session, ids: FeatureId[], type: string, context?: object): void {
    if (session !== this.session || type !== 'delete') return;
    if (context && (context as { origin?: unknown }).origin === 'api') return;

    for (const id of ids) {
      const shape = this.shapes.get(id);
      // A guide point, or a shape that was never finished.
      if (!shape) continue;
      this.shapes.delete(id);
      push(this.hook, 'draw:deleted', { draw_id: this.config.id, feature: shape });
    }
  }
}

interface DrawHookContext extends HookContext {
  _maplibrex_draw?: Drawing;
}

function readConfig(el: HTMLElement): DrawConfig | undefined {
  const config = el.dataset.config;
  return config ? JSON.parse(config) : undefined;
}

export const DrawHook: LiveViewHook = {
  mounted(this: DrawHookContext) {
    try {
      const config = readConfig(this.el);
      if (!config) {
        console.error('[MaplibreX] No config for <.draw>');
        return;
      }
      const drawing = new Drawing(this, config);
      this._maplibrex_draw = drawing;
      void drawing.mount();
    } catch (error) {
      console.error('[MaplibreX] Error mounting <.draw>:', error);
    }
  },

  updated(this: DrawHookContext) {
    const drawing = this._maplibrex_draw;
    if (!drawing) return;

    try {
      const config = readConfig(this.el);
      if (config) drawing.update(config);
    } catch (error) {
      console.error('[MaplibreX] Error updating <.draw>:', error);
    }
  },

  destroyed(this: DrawHookContext) {
    const drawing = this._maplibrex_draw;
    if (!drawing) return;
    this._maplibrex_draw = undefined;

    try {
      drawing.destroy();
    } catch (error) {
      console.error('[MaplibreX] Error destroying <.draw>:', error);
    }
  }
};
