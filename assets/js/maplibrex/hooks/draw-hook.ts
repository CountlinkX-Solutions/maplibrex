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
 * adds to the map's style when it starts. The hook keeps the shapes too
 * (draw/shapes.ts): those the user finished drawing and has not deleted, as
 * it last pushed them, and those of `features`, as it last reconciled them
 * (below). Each time Terra Draw starts, a new Terra Draw with a new adapter
 * for the map, it is given those shapes and the current mode. So the drawing
 * comes back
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
 *   created (draw/modes.ts). Every drawing mode is set up, so a shape of a
 *   mode `modes` does not have is shown, and the select mode does not edit
 *   it;
 * - when the select mode comes back after `mode` changed during one of its
 *   drags, which Terra Draw's select mode keeps and would carry on in its
 *   next drag (#163, `setMode`).
 *
 * A shape the user is drawing when Terra Draw starts again is not finished,
 * and is lost; a selected shape comes back unselected. A drag under way is
 * given up, and pushes nothing: the shape comes back as it was before the
 * drag, and a shape of `features` as they hold it then (#164, `stop`).
 *
 * `mode` is set on the running Terra Draw as it changes, without starting it
 * again. `id` and `mapId` are read at mount.
 *
 * Features. The component renders `features`, the shapes the LiveView gives,
 * in `data-features`, which LiveView sends again only when they change; the
 * hook reads them then (draw/features.ts) and reconciles the drawing with
 * them, through Terra Draw's API, which pushes nothing. `features` is the
 * truth for the ids it names: a feature whose shape the drawing does not
 * hold is added or replaced, and one whose id `features` named and no
 * longer does is removed. A shape whose id `features` never named, one the
 * user drew, is left alone; once `features` names it, it is the LiveView's
 * like the others. Ids are the LiveView's own, integers or strings, which
 * Terra Draw takes through the hook's id strategy. A shape the user drew
 * takes the id the LiveView replies to its `draw:created` with, before the
 * re-render that names it is reconciled (`created`, #131).
 *
 * Edits in progress. A shape the user is dragging is not reconciled until
 * the drag ends, so it never jumps under the pointer. A change of `mode`
 * ends it too: Terra Draw gives the drag up, and keeps the shape as it was
 * left (`endEdits`, #161). Its edit is then pushed, and, for a shape of
 * `features`, the shape is reconciled once the LiveView has answered the
 * push (LiveView 1.1 and later say when), against `features` as they are
 * then: the shape stays as the user left it if the LiveView took the edit
 * into `features`, and goes back to the LiveView's version if not. A
 * deletion the same way: the shape comes back unless the LiveView took it
 * out of `features`. A shape edited again, or deleted, before the LiveView
 * has answered is reconciled once, after the answer to its last push
 * (#157). Without the event in `events`, that is at once: such a shape
 * cannot be changed by the user.
 *
 * Events. A shape the user finishes is pushed as `draw:created`; an edit in
 * the select mode, once it ends (the drag of a shape or a vertex is
 * released, a vertex is deleted, or added at the midpoint of an edge, or
 * `mode` changes during the edit, which pushes only a shape it changed), as
 * `draw:updated`, with the shape as it is then; a shape the user deletes, as
 * `draw:deleted`, with the shape as it was last pushed. Each payload is
 * `{draw_id, feature}`. The drag of a midpoint adds a vertex and moves it,
 * and pushes once, as it ends (`pushInserted`). Shapes Terra Draw is given
 * or takes away through its API (when it starts again, and for `features`)
 * push nothing. As for every component, only the events in `events` are
 * pushed (core/push.ts).
 *
 * A shape under way (#176): the first point of a polygon, a line, a
 * rectangle or a circle pushes `draw:started`, `{draw_id, mode}`; a point,
 * finished by the click that places it, does not. The shape then ends with
 * `draw:created`, or with `draw:cancelled`, `{draw_id, mode}`, when it stops
 * existing unfinished: Escape, a change of mode, or Terra Draw stopped (a
 * style change, a new `modes`, the select mode coming back after a drag,
 * the map or the component going). `events={:all}` leaves those two out:
 * a LiveView asks for them by name (`pushNamed`).
 *
 * The toolbar (#175). With `toolbar` in its config, the component has a
 * toolbar on the map (draw/toolbar.ts), kept there by a `ManagedControl`
 * as the library's controls are (`syncToolbar`): a button for each mode of
 * `modes` and one that cancels the shape under way, as Escape does
 * (`cancelShape`). Without `mode` (`toolbar.setsMode`), the toolbar sets
 * the mode in the browser, starting with none, and `draw:mode_changed`
 * says so; with it, a button asks the LiveView for its mode with
 * `draw:mode_changed`, and the toolbar shows the `mode` that comes back
 * (`currentMode`, `pressed`). A press while a shape is dragged in the
 * select mode does nothing, so as not to cut the drag (#163).
 * `events={:all}` leaves `draw:mode_changed` out, as it does the events of
 * a shape under way.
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
import { type ElementData, readData } from '../core/element-data';
import { ManagedControl } from '../core/managed-control';
import { isEqual } from '../core/managed-item';
import { push, pushNamed, type PushOutcome } from '../core/push';
import { afterStyleChange, beforeStyleChanges } from '../core/style-change';
import { isStyleReady } from '../core/style-ready';
import { createModes, type DrawModeName, isDrawMode, modesSetUp, STATIC_MODE } from '../draw/modes';
import { type DrawStyles, modeStyles } from '../draw/styles';
import { drawIds, normalizeFeature, sameShape } from '../draw/features';
import { isUnderWay, type Shape, shapeOf } from '../draw/shapes';
import { DrawToolbar, type ToolbarConfig, type ToolbarState } from '../draw/toolbar';
import { loadTerraDraw, type TerraDrawModules } from '../utils/terra-draw-lazy-loader';

/** The `data-config` `<.draw>` renders. */
interface DrawConfig {
  id: string;
  mapId: string;
  /** The mode to draw in, one of `modes`; null: nothing can be drawn. */
  mode: DrawModeName | null;
  /** The modes to set up, in their order. */
  modes: DrawModeName[];
  /** The styles the component gives (draw/styles.ts). */
  styles?: DrawStyles;
  /** The toolbar the component asks for, if any (#175): see `Drawing.syncToolbar`. */
  toolbar?: {
    /** The corner of the map it goes in. */
    position: string;
    /** The label of each button, by mode, and `cancel`. */
    labels: Record<string, string>;
    /** Whether it sets the mode, in the browser: the component has no `mode`. Otherwise it asks the LiveView. */
    setsMode: boolean;
  };
  events?: string[] | 'all';
}

type TerraDraw = InstanceType<TerraDrawModules['terraDraw']['TerraDraw']>;
type FeatureId = Parameters<TerraDraw['getSnapshotFeature']>[0];

/** The attribute the component renders `features` in, apart from `data-config`. */
const FEATURES_ATTRIBUTE = 'data-features';

/** The edits that end with Terra Draw's `finish` event and change a shape; see the module comment. */
const EDITS = new Set(['dragFeature', 'dragCoordinate', 'dragCoordinateResize', 'deleteCoordinate', 'edit']);

/** Terra Draw's `finish` action for a vertex added at the midpoint of an edge: see `Drawing.pushInserted`. */
const INSERT_MIDPOINT = 'insertMidpoint';

/** The mode that edits the shapes. */
const SELECT_MODE: DrawModeName = 'select';

/** One Terra Draw running on a map, from its start to its stop. */
interface Session {
  map: MapLibreMap;
  draw?: TerraDraw;
  /** `start()` and the shapes and mode it was given are done. */
  started: boolean;
  /** The shapes a vertex was added to at the midpoint of an edge, not pushed yet: see `Drawing.pushInserted`. */
  inserted: Set<FeatureId>;
  /**
   * The select mode has a drag under way, or had one when the mode changed:
   * from the start of the drag, when the select mode holds the map still,
   * to its end in the select mode, when it gives the map back. See
   * `Drawing.setMode`.
   */
  selectDrag: boolean;
  /** Terra Draw holds the map still, for a drag: see `Drawing.stop`. */
  holdsMap: boolean;
  /** Give the map its dragging back, as Terra Draw's adapter does when a drag ends. */
  freeMap?: () => void;
  /** The shapes the user is drawing, not finished yet, by id, with the mode of each: see `Drawing.began`. */
  underWay: Map<FeatureId, string>;
}

/** The payload of `draw:started` and `draw:cancelled` (#176). */
type ShapeUnderWayPayload = { draw_id: string; mode: string };

/** The payload of `draw:mode_changed` (#175). */
type ModeChangedPayload = { draw_id: string; mode: DrawModeName | null };

class Drawing {
  /**
   * The shapes the drawing holds, by id: those the user drew and has not
   * deleted, as last pushed, and those of `features`, as the hook last
   * reconciled them. What each Terra Draw it starts is given.
   */
  private readonly shapes = new Map<FeatureId, Shape>();
  /** `features`, the shapes the LiveView gives, by id, as the hook holds them (draw/features.ts). */
  private given = new Map<FeatureId, Shape>();
  /** The `data-features` they were read from. */
  private givenData?: ElementData;
  /** The ids `features` named at the last reconciliation: the LiveView's, which it adds, changes and removes. */
  private readonly owned = new Set<FeatureId>();
  /** The shapes the user is editing now: dragged, not yet let go. */
  private readonly editing = new Set<FeatureId>();
  /**
   * The shapes whose edits or deletion were pushed, with how many of those
   * pushes the LiveView has not answered yet: see `edited`.
   */
  private readonly answering = new Map<FeatureId, number>();
  /**
   * The shapes whose `draw:created` the LiveView has not answered yet. Its
   * answer may rename the shape (`renamed`): until then, a shape of
   * `features` new to the drawing is held back, as it may be this one under
   * the LiveView's id (#131).
   */
  private readonly creating = new Set<FeatureId>();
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
  /** The toolbar on the map, while the component asks for one (#175). */
  private toolbar?: ManagedControl<ToolbarConfig, DrawToolbar>;
  /** The mode the toolbar set, while it sets the mode: see `currentMode`. */
  private chosen: DrawModeName | null = null;

  constructor(
    private readonly hook: HookContext,
    private config: DrawConfig
  ) {
    this.readFeatures();
  }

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
    this.syncToolbar();
  }

  update(config: DrawConfig): void {
    const previous = this.config;
    const previousMode = this.currentMode();
    this.config = config;
    this.readFeatures();
    this.keepChosen();

    if (previous.modes.join() !== config.modes.join()) {
      const map = this.map;
      this.stop(false);
      this.failedOn = undefined;
      if (map) this.startWhenReady(map);
    } else {
      if (previousMode !== this.currentMode() && this.session?.started) this.setMode(this.session);
      if (!isEqual(previous.styles ?? {}, config.styles ?? {}) && this.session?.started) this.restyle(this.session);
    }
    this.syncToolbar();
  }

  /**
   * The mode to draw in: the one the toolbar set, while it sets the mode
   * (the component has a toolbar and no `mode`), the component's `mode`
   * otherwise. Before any press, the toolbar sets none, as a `<.draw>`
   * without `mode` draws in none.
   */
  private currentMode(): DrawModeName | null {
    return this.config.toolbar?.setsMode ? this.chosen : this.config.mode;
  }

  /**
   * The mode the toolbar set lasts while it sets the mode, and while
   * `modes` has it: a new `modes` without it sets none, which
   * `draw:mode_changed` says, as the toolbar's own changes do. A toolbar
   * taken away, or a `mode` given, leaves the mode to `mode`.
   */
  private keepChosen(): void {
    if (this.chosen === null) return;
    if (!this.config.toolbar?.setsMode) {
      this.chosen = null;
    } else if (!this.config.modes.includes(this.chosen)) {
      this.chosen = null;
      this.pushMode(null);
    }
  }

  /**
   * Put the toolbar the component asks for on the map, keep it in line with
   * the component (its corner, its modes and labels, what it shows), or
   * take it off (#175). A `ManagedControl` keeps it on the map the component
   * follows, as the library's controls are kept: through a style change,
   * and on a map rendered again. It comes once Terra Draw has loaded.
   */
  private syncToolbar(): void {
    const toolbar = this.config.toolbar;
    if (!toolbar || this.destroyed) {
      this.toolbar?.destroy();
      this.toolbar = undefined;
      return;
    }
    if (!this.modules) return;

    const config: ToolbarConfig = {
      id: `${this.config.id}-toolbar`,
      mapId: this.config.mapId,
      position: toolbar.position,
      modes: this.config.modes.filter(isDrawMode),
      labels: toolbar.labels
    };
    if (this.toolbar) {
      this.toolbar.update(config);
    } else {
      this.toolbar = new ManagedControl(
        this.hook.el,
        config,
        {
          create: (created) =>
            new DrawToolbar(created, {
              press: (mode) => this.pressed(mode),
              cancel: () => this.cancelShape(),
              state: () => this.toolbarState()
            }),
          update: (control, next) => control.setConfig(next)
        },
        { label: `the toolbar of <.draw id="${this.config.id}">`, defaultPosition: 'top-left' }
      );
    }
    this.renderToolbar();
  }

  /** What the toolbar shows: the mode drawn in, and whether a shape is under way. */
  private toolbarState(): ToolbarState {
    const mode = this.currentMode();
    const session = this.session;
    return {
      mode: mode && this.config.modes.includes(mode) ? mode : null,
      cancellable: !!session?.started && session.underWay.size > 0
    };
  }

  private renderToolbar(): void {
    this.toolbar?.control?.render(this.toolbarState());
  }

  /**
   * The toolbar's button of `mode` was pressed: that mode, or none for the
   * mode drawn in. While the toolbar sets the mode, it is set at once, and
   * `draw:mode_changed` says so; otherwise `draw:mode_changed` asks the
   * LiveView for it, which gives it back as `mode`.
   *
   * A press while a shape is being dragged in the select mode does
   * nothing: a change of mode would cut the drag short, and the select mode
   * would carry the drag on (#163). The drag ends as the user lets go; a
   * press then works.
   */
  private pressed(mode: DrawModeName): void {
    if (this.dragUnderWay()) return;
    const next = this.currentMode() === mode ? null : mode;
    if (this.config.toolbar?.setsMode) {
      this.chosen = next;
      if (this.session?.started) this.setMode(this.session);
      else this.renderToolbar();
    }
    this.pushMode(next);
  }

  /** Whether the user is dragging a shape, or a vertex of one, in the select mode now. */
  private dragUnderWay(): boolean {
    const session = this.session;
    return !!session?.started && session.holdsMap && session.draw?.getMode() === SELECT_MODE;
  }

  /**
   * The toolbar's cancel button was pressed: give the shape under way up,
   * as Escape does. Terra Draw's mode, set again, stops and starts, and its
   * stop takes the shape away, which `draw:cancelled` says (`abandoned`).
   */
  private cancelShape(): void {
    const session = this.session;
    const draw = session?.draw;
    if (!session?.started || !draw || session.underWay.size === 0) return;
    try {
      draw.setMode(draw.getMode());
    } catch (error) {
      console.error(`[MaplibreX] <.draw id="${this.config.id}"> cannot cancel the shape being drawn:`, error);
    }
  }

  private pushMode(mode: DrawModeName | null): void {
    pushNamed(this.hook, 'draw:mode_changed', { draw_id: this.config.id, mode } satisfies ModeChangedPayload);
  }

  /** Give the running Terra Draw's modes the component's styles, on the drawing as it is. */
  private restyle(session: Session): void {
    for (const mode of modesSetUp(this.config.modes.filter(isDrawMode))) {
      try {
        session.draw?.updateModeOptions(mode, { styles: this.stylesOf(mode) } as never);
      } catch (error) {
        console.error(`[MaplibreX] <.draw id="${this.config.id}"> cannot style mode ${mode}:`, error);
      }
    }
  }

  /** The Terra Draw styles of `mode` for the component's styles. */
  private stylesOf(mode: DrawModeName): Record<string, unknown> {
    return modeStyles(mode, this.config.styles ?? {}, (id) => this.shapes.get(id as FeatureId)?.properties.mode === 'circle');
  }

  destroy(): void {
    this.destroyed = true;
    this.stopFollowing();
    this.syncToolbar();
  }

  /**
   * Read `features` from the element, when LiveView sent them again, and
   * reconcile the drawing with them.
   */
  private readFeatures(): void {
    const data = readData(this.hook.el, FEATURES_ATTRIBUTE, [], this.givenData);
    if (data === this.givenData) return;
    this.givenData = data;

    const given = new Map<FeatureId, Shape>();
    for (const feature of Array.isArray(data.value) ? data.value : []) {
      try {
        const shape = normalizeFeature(feature);
        given.set(shape.id as FeatureId, shape);
      } catch (error) {
        console.warn(
          `[MaplibreX] <.draw id="${this.config.id}"> cannot draw feature ${JSON.stringify((feature as { id?: unknown })?.id)}:`,
          error
        );
      }
    }
    this.given = given;
    this.reconcile();
  }

  /**
   * Make the drawing show `features` (or, given `only`, those of these ids):
   * add a feature the drawing does not hold, replace one whose shape is not
   * the one given, and remove one whose id `features` named and no longer
   * does. A shape whose id `features` never named, one the user drew, is
   * left alone. A shape the user is editing, or whose edit the LiveView has
   * not answered yet, is reconciled once it has: see `edited`. Pushes
   * nothing: what changes is what the LiveView asked for.
   */
  private reconcile(only?: Iterable<FeatureId>): void {
    const ids = only ? [...only] : [...new Set([...this.given.keys(), ...this.owned])];
    const removed: FeatureId[] = [];
    const added: Shape[] = [];

    for (const id of ids) {
      if (this.editing.has(id) || this.answering.has(id)) continue;
      const wanted = this.given.get(id);
      if (!wanted) {
        if (!this.owned.delete(id)) continue;
        this.shapes.delete(id);
        removed.push(id);
        continue;
      }

      const current = this.shapes.get(id);
      // Possibly the shape just drawn, under the id the LiveView is about to reply with.
      if (!current && !this.owned.has(id) && this.creating.size > 0) continue;
      this.owned.add(id);
      if (current && sameShape(current, wanted)) continue;
      this.shapes.set(id, wanted);
      removed.push(id);
      added.push(wanted);
    }

    const draw = this.session?.started ? this.session.draw : undefined;
    if (!draw) return;
    const present = removed.filter((id) => draw.hasFeature(id));
    if (present.length > 0) draw.removeFeatures(present);
    this.show(draw, added);
  }

  /**
   * The user's edit or deletion of the shape `id` was pushed, with
   * `outcome`. A shape of `features` is the LiveView's: once it has
   * answered, it is reconciled with `features` as they are then, which hold
   * the edit if the LiveView took it, and the shape as it was if not. When
   * the event was not pushed (the component does not push it), that is at
   * once. A LiveView that says nothing of its answer (before 1.1) leaves the
   * edit until `features` changes.
   *
   * An edit made before the LiveView has answered the previous one waits
   * for its own answer too: the shape is reconciled once, after the answer
   * to its last push. The answer to an earlier push comes with `features`
   * as that edit left them, which would put the shape back to it, and Terra
   * Draw deselects a shape it takes off and puts back (#157).
   */
  private edited(id: FeatureId, outcome: PushOutcome): void {
    if (outcome === false) {
      this.reconcile([id]);
    } else if (outcome !== true) {
      this.answering.set(id, (this.answering.get(id) ?? 0) + 1);
      void outcome.then(() => {
        const left = (this.answering.get(id) ?? 1) - 1;
        if (left > 0) {
          this.answering.set(id, left);
          return;
        }
        this.answering.delete(id);
        if (!this.destroyed) this.reconcile([id]);
      });
    }
  }

  /**
   * The shape `id` the user drew was pushed as `draw:created`, with
   * `outcome`. A LiveView that stores it under an id of its own replies with
   * that id, `{:reply, %{id: id}, socket}`, and gives it back in `features`
   * under it (#131). LiveView patches in the re-render that comes with the
   * reply before it hands the reply over (phoenix_live_view 1.2.15,
   * `View.pushWithReply`), so meanwhile the shapes of `features` new to the
   * drawing are held back (`reconcile`); once the reply is in, the shape takes
   * its id (`rename`) and they are reconciled: the shape is never shown twice.
   */
  private created(id: FeatureId, outcome: PushOutcome): void {
    if (typeof outcome === 'boolean') return;
    this.creating.add(id);
    void outcome.then((reply) => {
      this.creating.delete(id);
      if (this.destroyed) return;
      this.rename(id, reply);
      if (this.creating.size === 0) this.reconcile();
    });
  }

  /**
   * Give the shape `id` the id `reply` names, if it names one: through
   * Terra Draw's API, which pushes nothing. An id that is not an integer or a
   * non-empty string, or that another shape has, is refused, with a warning;
   * the shape keeps its own.
   */
  private rename(id: FeatureId, reply: unknown): void {
    if (reply === null || typeof reply !== 'object' || !('id' in reply)) return;
    const newId = (reply as { id: unknown }).id;
    const shape = this.shapes.get(id);
    // Deleted by the user meanwhile; or nothing to do.
    if (!shape || newId === id) return;

    const refusal = !drawIds.isValidId(newId)
      ? 'an id is an integer or a non-empty string'
      : this.shapes.has(newId as FeatureId)
        ? 'another shape has it'
        : undefined;
    if (refusal) {
      console.warn(
        `[MaplibreX] <.draw id="${this.config.id}"> cannot give the shape ${JSON.stringify(id)} the id ` +
          `${JSON.stringify(newId)} its draw:created was answered with: ${refusal}. It keeps its own.`
      );
      return;
    }

    const renamed = { ...shape, id: newId as FeatureId };
    this.shapes.delete(id);
    this.shapes.set(newId as FeatureId, renamed);
    const draw = this.session?.started ? this.session.draw : undefined;
    if (!draw) return;
    if (draw.hasFeature(id)) draw.removeFeatures([id]);
    this.show(draw, [renamed]);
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
    const session: Session = {
      map,
      started: false,
      inserted: new Set(),
      selectDrag: false,
      holdsMap: false,
      underWay: new Map()
    };
    this.session = session;
    let registered = false;

    try {
      const mapAdapter = new adapter.TerraDrawMapLibreGLAdapter({ map, prefixId: config.id });
      mapAdapter.setCursor = (cursor) => {
        if (cursor === 'unset') releaseCursor(session);
        else claimCursor(map.getCanvas(), session, cursor);
      };
      // Terra Draw gives the map's dragging back as a click or a drag ends.
      const setDraggability = mapAdapter.setDraggability.bind(mapAdapter);
      session.freeMap = () => setDraggability(true);
      mapAdapter.setDraggability = (enabled) => {
        setDraggability(enabled);
        session.holdsMap = !enabled;
        // The select mode holds the map still for each of its drags, and gives it back as the drag ends.
        if (session.draw?.getMode() === SELECT_MODE) session.selectDrag = !enabled;
        if (enabled) this.pushInserted(session);
      };

      const draw = new terraDraw.TerraDraw({
        adapter: mapAdapter,
        modes: createModes(terraDraw, config.modes.filter(isDrawMode), (mode) => this.stylesOf(mode)),
        idStrategy: drawIds
      });
      session.draw = draw;
      draw.on('finish', (id, context) => this.finished(session, id, context.action));
      draw.on('change', (ids, type, context) => this.changed(session, ids, type, context));

      draw.start();
      registered = true;
      this.show(draw, [...this.shapes.values()]);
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

  /** Give `draw` `shapes`; one Terra Draw refuses (an invalid geometry) is logged, with its id and why. */
  private show(draw: TerraDraw, shapes: Shape[]): void {
    if (shapes.length === 0) return;
    const refused = draw
      .addFeatures(shapes as Parameters<TerraDraw['addFeatures']>[0])
      .filter((result) => !result.valid);
    if (refused.length > 0) {
      const count = refused.length === 1 ? '1 shape' : `${refused.length} shapes`;
      console.warn(`[MaplibreX] <.draw id="${this.config.id}"> cannot show ${count}:`, refused);
    }
  }

  /**
   * Set the component's mode on the running Terra Draw.
   *
   * Terra Draw's select mode ends its drags on the pointer's release only
   * (`onDragEnd`): stopped during one by a change of mode, it deselects the
   * shape and keeps the drag, and the release goes to the new mode. Its next
   * drag would carry on with that one: the vertex dragged before follows the
   * pointer, or the shape does from where the drag left it (#163). Terra Draw
   * has no way to end that drag but the release, so when the select mode
   * comes back after such a drag, Terra Draw starts again instead, with the
   * shapes the drawing holds, the dragged one as the change of mode pushed
   * it (`endEdits`). Nothing is lost: the shape being drawn in the mode left
   * is given up by the change of mode anyway, and the select mode comes
   * back with nothing selected, as after any change of mode.
   */
  private setMode(session: Session): void {
    const mode = this.currentMode();
    const name = mode && this.config.modes.includes(mode) ? mode : STATIC_MODE;
    if (name === SELECT_MODE && session.selectDrag && session.draw?.getMode() !== SELECT_MODE) {
      this.stop(false);
      this.startWhenReady(session.map);
      return;
    }

    try {
      session.draw?.setMode(name);
    } catch (error) {
      console.error(`[MaplibreX] <.draw id="${this.config.id}"> cannot draw in mode ${JSON.stringify(mode)}:`, error);
      return;
    } finally {
      this.renderToolbar();
    }
    this.endEdits(session);
  }

  /**
   * Terra Draw gives up an edit under way when its mode changes: the drag
   * ends with no `finish`, and the shape stays as the drag left it, with the
   * vertex added at the midpoint of an edge, if any (#161). Each shape being
   * edited is pushed then, as an edit that ends, unless it is still the shape
   * last pushed or reconciled; that one follows `features` again, which it
   * was kept from while it was edited. Read once the mode has changed: the
   * select mode, as it stops, only deselects the shape and takes its handles
   * off, so the shape is the one the drag left, and a shape the LiveView puts
   * back is put back in the new mode.
   */
  private endEdits(session: Session): void {
    const ids = new Set([...this.editing, ...session.inserted]);
    this.editing.clear();
    session.inserted.clear();

    const unchanged: FeatureId[] = [];
    for (const id of ids) {
      const held = this.shapes.get(id);
      const feature = session.draw?.getSnapshotFeature(id);
      if (!held || !feature) continue;
      if (sameShape(shapeOf(feature), held)) unchanged.push(id);
      else this.pushShape(session, id, false);
    }
    this.reconcile(unchanged);
  }

  /**
   * Stop the running Terra Draw, if any, and give its cursor back. `lost`:
   * its map, or the style its sources and layers were on, is gone, so it
   * cannot take them off.
   *
   * An edit under way is given up with it, and pushes nothing: the shape is
   * held as it was before the edit, which a Terra Draw started again shows.
   * A shape of `features`, kept from them while it was edited, follows them
   * again, as they are now: a change the LiveView made during the drag is
   * the one shown (#164).
   *
   * The map, which Terra Draw holds still during a drag, gets its dragging
   * back: Terra Draw's adapter takes the map's dragging as it finds it when
   * created for the map's own setting, so a Terra Draw started during the
   * drag would never let the user drag the map again.
   *
   * A shape the user is drawing is lost, and `draw:cancelled` says so:
   * Terra Draw, stopped, takes it out of its store without a word (#176).
   */
  private stop(lost: boolean): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    const givenUp = [...this.editing, ...session.inserted];
    this.editing.clear();
    releaseCursor(session);

    try {
      session.draw?.stop();
    } catch (error) {
      if (lost) logger.debug(`[MaplibreX] Drawing "${this.config.id}" stopped without its sources:`, error);
      else console.error(`[MaplibreX] Error stopping <.draw id="${this.config.id}">:`, error);
    }
    if (session.holdsMap) session.freeMap?.();
    for (const id of [...session.underWay.keys()]) this.abandoned(session, id);
    this.reconcile(givenUp);
    this.renderToolbar();
  }

  /** Terra Draw's `finish`: the user finished drawing the shape `id`, or an edit of it. */
  private finished(session: Session, id: FeatureId, action: string): void {
    if (session !== this.session) return;
    if (action === INSERT_MIDPOINT) {
      // Still being edited, until it is pushed.
      session.inserted.add(id);
      return;
    }
    this.editing.delete(id);
    const created = action === 'draw';
    // A shape under way, finished: draw:created says so.
    if (created && session.underWay.delete(id)) this.renderToolbar();
    if (!created && !EDITS.has(action)) return;

    // The shape pushed has the vertex added as the drag of a midpoint started.
    session.inserted.delete(id);
    this.pushShape(session, id, created);
  }

  /**
   * Push the shapes a vertex was added to at the midpoint of an edge, as
   * the gesture that added it ends, which Terra Draw's adapter says by giving
   * the map's dragging back. A click on the midpoint adds the vertex, and
   * the shape is pushed then. A drag of the midpoint (draw/modes.ts) adds it
   * as the drag starts and moves it until the drag ends, whose own `finish`,
   * before the map's dragging comes back, pushes the shape with the vertex
   * where it was let go: one push for one gesture. Terra Draw's `finish`
   * says `insertMidpoint` alike for both, so only the end of the gesture
   * tells them apart.
   */
  private pushInserted(session: Session): void {
    if (session !== this.session || session.inserted.size === 0) return;
    const ids = [...session.inserted];
    session.inserted.clear();
    for (const id of ids) {
      this.editing.delete(id);
      this.pushShape(session, id, false);
    }
  }

  /**
   * Hold the shape `id` as Terra Draw has it now, and push it as
   * `draw:created`, for a shape the user finished drawing, or as
   * `draw:updated`.
   */
  private pushShape(session: Session, id: FeatureId, created: boolean): void {
    const feature = session.draw?.getSnapshotFeature(id);
    if (!feature) return;
    const shape = shapeOf(feature);
    this.shapes.set(id, shape);
    const outcome = push(this.hook, created ? 'draw:created' : 'draw:updated', { draw_id: this.config.id, feature: shape });
    if (created) this.created(id, outcome);
    else this.edited(id, outcome);
  }

  /**
   * Terra Draw's `change`, by the user (not through the API): the shapes
   * `ids` were added, for `type` `"create"`, deleted, for `"delete"`, or are
   * being edited, for a change of their geometry before the edit's `finish`.
   */
  private changed(session: Session, ids: FeatureId[], type: string, context?: object): void {
    const { origin, target } = (context ?? {}) as { origin?: unknown; target?: unknown };
    if (session !== this.session || origin === 'api') return;

    if (type === 'create') {
      this.began(session, ids);
      return;
    }
    if (type === 'update' && target === 'geometry') {
      for (const id of ids) if (this.shapes.has(id)) this.editing.add(id);
      return;
    }
    if (type !== 'delete') return;

    for (const id of ids) {
      if (this.abandoned(session, id)) continue;
      const shape = this.shapes.get(id);
      // A guide point, or a shape that was never finished.
      if (!shape) continue;
      this.shapes.delete(id);
      this.edited(id, push(this.hook, 'draw:deleted', { draw_id: this.config.id, feature: shape }));
    }
  }

  /**
   * The user's hand added the features `ids` to Terra Draw's store: one
   * marked as being drawn (`isUnderWay`) is a shape at its first point, which
   * pushes `draw:started` with its mode (#176). It ends with the `finish` of
   * a shape drawn, which pushes `draw:created` (`finished`), or it stops
   * existing unfinished (`abandoned`).
   */
  private began(session: Session, ids: FeatureId[]): void {
    for (const id of ids) {
      const feature = session.draw?.getSnapshotFeature(id);
      if (!feature || !isUnderWay(feature)) continue;
      const mode = String(feature.properties.mode);
      session.underWay.set(id, mode);
      pushNamed(this.hook, 'draw:started', { draw_id: this.config.id, mode } satisfies ShapeUnderWayPayload);
      this.renderToolbar();
    }
  }

  /**
   * The shape `id`, if it is one the user is drawing, stops existing
   * unfinished: Terra Draw took it out of its store (Escape, a change of
   * mode), or stopped with it (`stop`). Pushes `draw:cancelled` with its
   * mode, and says whether it did (#176).
   */
  private abandoned(session: Session, id: FeatureId): boolean {
    const mode = session.underWay.get(id);
    if (mode === undefined) return false;
    session.underWay.delete(id);
    pushNamed(this.hook, 'draw:cancelled', { draw_id: this.config.id, mode } satisfies ShapeUnderWayPayload);
    this.renderToolbar();
    return true;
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
