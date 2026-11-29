/**
 * Options for MapLibre's constructors and methods, built from a component's
 * config.
 */

/**
 * The options that were actually given: `options` without the keys whose
 * value is `undefined` or `null`. MapLibre treats a key that is present as
 * set: `flyTo({ bearing: undefined })` rotates the map to NaN, and a popup
 * created with `offset: undefined` gets no offset from its marker, so it
 * covers the pin (#35).
 */
export function given<T extends Record<string, unknown>>(options: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined && value !== null)
  ) as Partial<T>;
}
