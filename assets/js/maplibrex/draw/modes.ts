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
 * has vertices the user can drag, delete (right click) and add (from the
 * midpoints of its edges); dragging a vertex of a rectangle resizes it from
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

/** What the user can do with a vertex of a polygon or a line, in the select mode. */
const VERTICES = { draggable: true, midpoints: true, deletable: true };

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

/**
 * Terra Draw's modes for `names`, in their order, with `terraDraw`'s classes:
 * the select mode edits the shapes of the drawing modes among `names`.
 */
export function createModes(terraDraw: TerraDrawModule, names: readonly DrawModeName[]): TerraDrawModes {
  const drawing = names.filter((name): name is Exclude<DrawModeName, 'select'> => name !== 'select');

  return names.map((name) => {
    switch (name) {
      case 'polygon':
        return new terraDraw.TerraDrawPolygonMode();
      case 'rectangle':
        return new terraDraw.TerraDrawRectangleMode();
      case 'circle':
        return new terraDraw.TerraDrawCircleMode();
      case 'line':
        return new terraDraw.TerraDrawLineStringMode({ modeName: 'line' });
      case 'point':
        return new terraDraw.TerraDrawPointMode();
      case 'select':
        return new terraDraw.TerraDrawSelectMode({
          flags: Object.fromEntries(drawing.map((mode) => [mode, SELECT_FLAGS[mode]]))
        });
    }
  });
}
