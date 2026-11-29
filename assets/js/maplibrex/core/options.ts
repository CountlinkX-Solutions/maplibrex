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

/**
 * `{ essential: true }` for a camera command that asks for it, `{}`
 * otherwise. MapLibre turns a `flyTo` or `fitBounds` that is not essential
 * into a jump when the visitor asks for reduced motion
 * (`prefers-reduced-motion: reduce`); an application marks a command
 * essential when the animation itself is what the visitor needs (#61). The
 * opening flight (core/initial-flight.ts) is never essential.
 */
export function essentialOption(essential: unknown): { essential?: true } {
  return essential === true ? { essential: true } : {};
}
