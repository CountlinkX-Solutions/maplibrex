/**
 * shared-state - module state kept once for the page, whatever the number
 * of copies of MaplibreX's code on it
 *
 * MaplibreX ships built files that each stand alone: the `maplibrex` bundle,
 * `maplibrex/map-manager` (#115) and `maplibrex/draw` (#121). Each holds its
 * own copy of the modules it uses, so an application bundle that imports two
 * of them runs two copies of those modules. State a module keeps in a module
 * variable would then be split in two: the maps the bundle's map hook
 * registers would not be found by `followMap` from another file, a style
 * change the map hook makes would not hold back the drawing of
 * `maplibrex/draw`, and two copies would undo each other's cursor claims.
 *
 * So a module whose state matters across files keeps it here: on
 * `globalThis`, under `Symbol.for("maplibrex.<name>")`, made by whichever
 * copy loads first, and found there by the others. `Symbol.for` gives every
 * copy the same key. Only the state is shared: each copy runs its own code.
 * The state's shape is a contract between copies, which may come from
 * different releases of MaplibreX; one that changes it needs a new name.
 */

/**
 * The state named `name` for the whole page (or Node process): the one a
 * copy made earlier, or `create()`'s, kept for the copies that come later.
 */
export function sharedState<T extends object>(name: string, create: () => T): T {
  const key = Symbol.for(`maplibrex.${name}`);
  const holder = globalThis as typeof globalThis & { [key: symbol]: T | undefined };
  return (holder[key] ??= create());
}
