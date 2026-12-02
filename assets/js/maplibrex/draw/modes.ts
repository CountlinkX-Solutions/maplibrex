/**
 * The modes `<.draw>` sets up in Terra Draw (#121)
 *
 * The component names its modes `polygon`, `rectangle`, `circle`, `line`,
 * `point` and `select`, and Terra Draw sets them up under those names: the
 * line mode is Terra Draw's `linestring` mode, renamed `line`. So the `mode`
 * property of a shape is the name of the mode it was drawn in, as the
 * component knows it. Terra Draw's static mode, always there, is the one in
 * which nothing can be drawn: the component's `mode={nil}`.
 *
 * The select mode lets the user select a shape of one of the drawing modes
 * set up, move it, and delete it with the Delete key. A polygon or a line
 * has vertices the user can drag, delete (right click) and add, by clicking
 * or dragging the midpoint of an edge: a drag adds the vertex and moves it,
 * in one gesture (#155); dragging a vertex of a rectangle resizes it from
 * the opposite corner, and one of a circle resizes it around its centre,
 * keeping it round: a circle stays a circle, so its centre and radius stay
 * meaningful (draw/shapes.ts).
 */

import type { TerraDrawModule } from '../utils/terra-draw-lazy-loader';

/** The modes `<.draw>` takes, in the order the component lists them. */
export const DRAW_MODES = ['polygon', 'rectangle', 'circle', 'line', 'point', 'select'] as const;

export type DrawModeName = (typeof DRAW_MODES)[number];

/** Terra Draw's mode in which nothing can be drawn. */
export const STATIC_MODE = 'static';

type TerraDrawModes = ConstructorParameters<TerraDrawModule['TerraDraw']>[0]['modes'];
type SelectFlags = NonNullable<ConstructorParameters<TerraDrawModule['TerraDrawSelectMode']>[0]>['flags'];
type ModeFlags = NonNullable<SelectFlags>[string];

/**
 * What the user can do with a vertex of a polygon or a line, in the select
 * mode. Terra Draw's `midpoints: true` adds a vertex on a click only, one
 * with no pointer movement at all; `draggable` lets a drag add it too.
 */
const VERTICES = { draggable: true, midpoints: { draggable: true }, deletable: true };

/** What the select mode lets the user do with a shape of each drawing mode; see the module comment. */
const SELECT_FLAGS: Record<Exclude<DrawModeName, 'select'>, ModeFlags> = {
  polygon: { feature: { draggable: true, coordinates: VERTICES } },
  rectangle: { feature: { draggable: true, coordinates: { resizable: 'opposite' } } },
  circle: { feature: { draggable: true, coordinates: { resizable: 'center-fixed' } } },
  line: { feature: { draggable: true, coordinates: VERTICES } },
  point: { feature: { draggable: true } }
};

/** Whether `name` is one of the modes `<.draw>` takes. */
export function isDrawMode(name: unknown): name is DrawModeName {
  return (DRAW_MODES as readonly unknown[]).includes(name);
}

/** The drawing modes, every one of which is set up: see `createModes`. */
const DRAWING_MODES = DRAW_MODES.filter((name): name is Exclude<DrawModeName, 'select'> => name !== 'select');

/**
 * Terra Draw's modes for a drawing whose `modes` are `names`, with
 * `terraDraw`'s classes: every drawing mode, so that every shape shows,
 * whatever mode it was drawn or given in, and the select mode when `names`
 * has it, which edits the shapes of the drawing modes among `names` only. A
 * shape of another mode is shown, and cannot be selected (Terra Draw's
 * select mode leaves the modes it has no flags for alone). The component
 * draws only in a mode of `names`.
 */
export function createModes(
  terraDraw: TerraDrawModule,
  names: readonly DrawModeName[],
  stylesOf: (mode: DrawModeName) => Record<string, unknown> = () => ({})
): TerraDrawModes {
  const editable = names.filter((name): name is Exclude<DrawModeName, 'select'> => name !== 'select');

  return modesSetUp(names).map((name) => {
    // Terra Draw types each mode's styles; draw/styles.ts gives the ones each takes.
    const styles = stylesOf(name) as any;
    switch (name) {
      case 'polygon':
        return new terraDraw.TerraDrawPolygonMode({ styles });
      case 'rectangle':
        return new terraDraw.TerraDrawRectangleMode({ styles });
      case 'circle':
        return new terraDraw.TerraDrawCircleMode({ styles });
      case 'line':
        return new terraDraw.TerraDrawLineStringMode({ modeName: 'line', styles });
      case 'point':
        return new terraDraw.TerraDrawPointMode({ styles });
      case 'select':
        return new terraDraw.TerraDrawSelectMode({
          flags: Object.fromEntries(editable.map((mode) => [mode, SELECT_FLAGS[mode]])),
          styles
        });
    }
  });
}

/** The modes a drawing whose `modes` are `names` sets up, by name: see `createModes`. */
export function modesSetUp(names: readonly DrawModeName[]): DrawModeName[] {
  return names.includes('select') ? [...DRAWING_MODES, 'select'] : [...DRAWING_MODES];
}
