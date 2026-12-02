/**
 * The styles of a `<.draw>` (#121): the few the component takes, and how
 * each Terra Draw mode draws with them
 *
 * The component renders its styling attributes in `data-config` as
 * `styles`. Each goes to the Terra Draw styles of the shapes it is about,
 * in every mode that draws them: the fill and outline of polygons,
 * rectangles and circles (a line is drawn as an outline), the points, and,
 * in the select mode, the selected shape and the handles the user drags.
 * Each mode is given every style it takes from the component, `undefined`
 * for one the component does not give: Terra Draw then draws with its own
 * default, so a style no longer given goes back to it.
 *
 * A selected circle shows four of its handles, at its compass points,
 * rather than one at each of its 64 points: Terra Draw draws a handle at
 * each point of a selected shape, and a circle is drawn with 64. The others
 * are not drawn, and can still be dragged: Terra Draw picks the point
 * nearest the pointer, whether it is drawn or not.
 */

import type { DrawModeName } from './modes';

/** The `styles` of `data-config`: CSS colours, an opacity from 0 to 1, widths and radii in pixels. */
export interface DrawStyles {
  fillColor?: string;
  fillOpacity?: number;
  outlineColor?: string;
  outlineWidth?: number;
  pointColor?: string;
  pointRadius?: number;
  selectedColor?: string;
  handleColor?: string;
}

/** What Terra Draw gives a style function: the feature it styles, here a handle of the select mode. */
interface StyledFeature {
  properties: Record<string, unknown>;
}

/** The points of a circle between two of the handles it shows: 64 points, 4 handles. */
const CIRCLE_HANDLE_EVERY = 16;

/**
 * The Terra Draw styles of the mode `mode` for `styles`; `isCircle` says
 * whether a shape, by id, is a circle (for its handles).
 */
export function modeStyles(
  mode: DrawModeName,
  styles: DrawStyles,
  isCircle: (id: unknown) => boolean
): Record<string, unknown> {
  const { fillColor, fillOpacity, outlineColor, outlineWidth, pointColor, pointRadius, selectedColor, handleColor } =
    styles;

  switch (mode) {
    case 'polygon':
      return { fillColor, fillOpacity, outlineColor, outlineWidth, closingPointColor: handleColor };
    case 'rectangle':
    case 'circle':
      return { fillColor, fillOpacity, outlineColor, outlineWidth };
    case 'line':
      return { lineStringColor: outlineColor, lineStringWidth: outlineWidth, closingPointColor: handleColor };
    case 'point':
      return { pointColor, pointWidth: pointRadius };
    case 'select': {
      // Undefined, Terra Draw's own width, for the handles a selected shape shows.
      const hiddenCircleHandle = (feature: StyledFeature): number | undefined => {
        const { selectionPointFeatureId: parent, index } = feature.properties;
        return isCircle(parent) && Number(index) % CIRCLE_HANDLE_EVERY !== 0 ? 0 : undefined;
      };
      return {
        selectedPolygonColor: selectedColor,
        selectedPolygonOutlineColor: selectedColor,
        selectedPolygonFillOpacity: fillOpacity,
        selectedPolygonOutlineWidth: outlineWidth,
        selectedLineStringColor: selectedColor,
        selectedLineStringWidth: outlineWidth,
        selectedPointColor: selectedColor,
        selectedPointWidth: pointRadius,
        selectionPointColor: handleColor,
        midPointColor: handleColor,
        selectionPointWidth: hiddenCircleHandle,
        selectionPointOutlineWidth: hiddenCircleHandle
      };
    }
  }
}
