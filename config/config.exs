import Config

# `maplibre-gl`, the `@deck.gl/*` packages and Terra Draw (`terra-draw` and
# `terra-draw-maplibre-gl-adapter`) are deliberately marked as external: they
# are peer dependencies installed by the host application, so the published
# bundle stays small and there is never a second copy of MapLibre GL on the
# page. deck.gl is imported only when a `<.deckgl_layer>` mounts, and Terra
# Draw, from `maplibrex/draw` alone, when a `<.draw>` does. The output is ESM
# so the host bundler can resolve those imports.
external_peers = ~w(
  --external:maplibre-gl
  --external:maplibre-gl/*
  --external:@deck.gl/core
  --external:@deck.gl/layers
  --external:@deck.gl/aggregation-layers
  --external:@deck.gl/maplibre
  --external:terra-draw
  --external:terra-draw-maplibre-gl-adapter
)

# esbuild builds three files into priv/static, from three entry points: the
# hook bundle, `maplibrex.js`; `map-manager.js`, which package.json exports as
# `maplibrex/map-manager`: the registry of the maps and the functions that
# hand them out, without the hooks and so without maplibre-gl, for code run
# where maplibre-gl cannot load, such as a Node test (#115); and `draw.js`,
# exported as `maplibrex/draw`: the hook of `<.draw>`, which imports Terra Draw,
# so that the bundle never does (#121). Each file stands alone (no
# `--splitting`, so no shared chunk), and they share their state for the page
# at runtime through `globalThis` (see assets/js/maplibrex/core/shared-state.ts).
config :esbuild,
  version: "0.25.4",
  maplibrex: [
    args: ~w(
        js/maplibrex.ts
        js/map-manager.ts
        js/draw.ts
        --bundle
        --format=esm
        --target=es2022
        --outdir=../priv/static/assets/js
        --loader:.ts=ts
        --minify
        --tree-shaking=true
        --legal-comments=none
        --drop:debugger
        --sourcemap=external
      ) ++ external_peers,
    cd: Path.expand("../assets", __DIR__),
    env: %{"NODE_PATH" => Path.expand("../deps", __DIR__)}
  ]

# The files that ship in the Hex package and are committed to the repository.
#
# This profile is deliberately separate from `maplibrex` and is never
# overridden per environment: the published artifact must be byte-identical no
# matter which MIX_ENV builds it, otherwise the CI staleness check compares a
# dev build against a prod one. It also lets `mix publish` run in :dev, where
# ex_doc lives.
config :esbuild,
  maplibrex_release: [
    args: ~w(
        js/maplibrex.ts
        js/map-manager.ts
        js/draw.ts
        --bundle
        --format=esm
        --target=es2022
        --outdir=../priv/static/assets/js
        --loader:.ts=ts
        --minify
        --tree-shaking=true
        --legal-comments=none
        --drop:debugger
        --sourcemap=external
      ) ++ external_peers,
    cd: Path.expand("../assets", __DIR__),
    env: %{"NODE_PATH" => Path.expand("../deps", __DIR__)}
  ]

# MaplibreX defaults. Host applications override these in their own config.
config :maplibrex,
  default_style: "https://demotiles.maplibre.org/style.json",
  default_center: [0, 0],
  default_zoom: 10

import_config "#{config_env()}.exs"
