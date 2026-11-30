/**
 * The data a component renders in an attribute of its own (#47)
 *
 * `geojson_layer` and `deckgl_layer` render their data apart from the rest of
 * their config: in `data-geojson` and `data-records`, next to `data-config`.
 * LiveView sends an attribute again only when its value changes, so a change
 * to paint or props sends `data-config` alone, and new data sends the data
 * attribute alone.
 *
 * `readData` parses the data attribute only when its text changed since the
 * last read; otherwise it hands back what it read then, with the same value
 * object. What compares the data by reference then sees no change:
 * ManagedSource's `isEqual` before it calls `setData`, and deck.gl, which
 * rebuilds a layer's buffers when `props.data !== oldProps.data`.
 *
 * Markup written for 0.3.0 has no data attribute, and has the data in its
 * `data-config`: that data is taken instead, and the previous value is kept
 * while the new one is deeply equal to it.
 */

import { isEqual } from './managed-item';

/** The data as read from an element: the attribute text it was parsed from (none for 0.3.0 markup), and its value. */
export interface ElementData {
  readonly text?: string;
  readonly value: unknown;
}

/**
 * The data on `el`: its `attribute`, parsed, or `fallback`, the data in its
 * `data-config`, when it has no such attribute. `previous` itself when the
 * data has not changed since `previous` was read.
 *
 * @throws a SyntaxError when the attribute is not JSON
 */
export function readData(el: HTMLElement, attribute: string, fallback: unknown, previous?: ElementData): ElementData {
  const text = el.getAttribute(attribute) ?? undefined;
  if (previous && previous.text === text && (text !== undefined || isEqual(previous.value, fallback))) {
    return previous;
  }
  return { text, value: text === undefined ? fallback : JSON.parse(text) };
}
