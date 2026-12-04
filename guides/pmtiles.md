# PMTiles

[PMTiles](https://docs.protomaps.com/pmtiles/) is a format for a whole
tileset in one file: a header and a directory say where each tile is, and
a reader fetches the tiles it needs with HTTP range requests. A map can
then load its tiles from a single static file, on the application's own
server, on object storage or behind a CDN, with no tile server.

MaplibreX has no component for it, and needs none: the application
registers the PMTiles protocol with MapLibre, and gives `pmtiles://` URLs to
the source components, or to the sources of a style. This guide shows how,
and says what was tested and what was not.

## Registering the protocol

Install the `pmtiles` package next to `maplibre-gl`:

```bash
npm install --prefix assets pmtiles
```

In `assets/js/app.js`, register its protocol once for the page, before the
`LiveSocket` connects:

```javascript
import { addProtocol } from "maplibre-gl"
import { Protocol } from "pmtiles"

addProtocol("pmtiles", new Protocol().tile)
```

`addProtocol` registers the protocol in the `maplibre-gl` that `app.js`
imports. The MaplibreX bundle imports the same one, the application's:
`maplibre-gl` is a peer dependency, so there is one copy of it on the page
(see the README). Every map the components create reads `pmtiles://` URLs
through the protocol, and it stays registered through style changes.

## A vector source

Give `url`, the attribute for a TileJSON URL, the archive's URL after
`pmtiles://`. The protocol answers MapLibre's request for the TileJSON from
the archive's header, with its zoom range and bounds, and each request for
a tile from the archive. The layers name the source, and one of the
archive's layers in `source_layer`:

```heex
<.map id="map" center={[11.2543, 43.7672]} zoom={13} />

<.vector_tile_source
  id="florence"
  map_id="map"
  url="pmtiles://https://pmtiles.io/protomaps(vector)ODbL_firenze.pmtiles"
  attribution="© OpenStreetMap contributors"
/>

<.line_layer
  id="florence-roads"
  map_id="map"
  source_id="florence"
  source_layer="roads"
  paint={%{"line-color" => "#c92a2a", "line-width" => 2}}
/>
```

The archive above is one the PMTiles project publishes for its examples:
Florence, from OpenStreetMap data, with layers such as `roads` and `water`.
`attribution` credits the data, as its licence, the ODbL, asks.

## A raster source

A raster archive goes to `<.raster_tile_source>` the same way:

```heex
<.raster_tile_source
  id="toner"
  map_id="map"
  url="pmtiles://https://pmtiles.io/stamen_toner(raster)CC-BY+ODbL_z3.pmtiles"
/>

<.raster_layer id="toner-layer" map_id="map" source_id="toner" />
```

The TileJSON the protocol answers with has no tile size: give `tile_size`
when the archive's tiles are not 512 pixels, MapLibre's default.

## A style

The sources of a style can have `pmtiles://` URLs too. Here the map's
`style` is a map the LiveView assigns:

```elixir
def mount(_params, _session, socket) do
  style = %{
    version: 8,
    sources: %{
      florence: %{
        type: "vector",
        url: "pmtiles://https://pmtiles.io/protomaps(vector)ODbL_firenze.pmtiles"
      }
    },
    layers: [
      %{id: "background", type: "background", paint: %{"background-color" => "#f4f1ea"}},
      %{id: "roads", type: "line", source: "florence", "source-layer": "roads"}
    ]
  }

  {:ok, assign(socket, :style, style)}
end
```

```heex
<.map id="map" style={@style} center={[11.2543, 43.7672]} zoom={13} />
```

## Serving an archive from the application

`Plug.Static` serves an archive in `priv/static` like the application's
other static files, from a directory that `static_paths/0` lists (in
`lib/my_app_web.ex`). For `priv/static/tiles/florence.pmtiles`, add `tiles`
to the list:

```elixir
def static_paths, do: ~w(assets fonts images tiles favicon.ico robots.txt)
```

`Plug.Static` answers range requests: a request for one range of bytes
gets `206 Partial Content` and those bytes, which is what PMTiles asks of a
server.

After `pmtiles://`, give the archive's path rather than a full URL:

```elixir
assign(socket, :florence_url, "pmtiles://" <> ~p"/tiles/florence.pmtiles")
```

```heex
<.vector_tile_source id="florence" map_id="map" url={@florence_url} />
```

That makes `pmtiles:///tiles/florence.pmtiles`, with three slashes: the
archive's URL is a path, which the browser fetches from the page's own
origin. A full URL, `"pmtiles://" <> url(~p"/tiles/florence.pmtiles")`,
works as well when it names the origin the page is loaded from, which it
does only if the endpoint's `url` configuration matches it.

An archive on another origin, such as object storage or a CDN, needs a
host that answers range requests and sends CORS headers for the page's
origin. The PMTiles documentation shows how to set them up on common hosts
([Cloud Storage](https://docs.protomaps.com/pmtiles/cloud-storage)). The
archives on pmtiles.io answer with `206 Partial Content` and
`access-control-allow-origin: *`. `Plug.Static` sends no CORS headers
unless its `:headers` option adds them.

## Style changes

A style change made through the map, such as a basemap that follows the
page's theme, removes the components' sources from the map, and the
components add them back (see
[the JavaScript API guide](javascript-api.md#feature-state)). The sources
added back read the archive through the same protocol, which stays
registered. As for any source, `source:added` is pushed only the first
time. A source added back has no feature state: the state the layers set
through their `feature_state` attribute and commands is set on it again,
and the state your own JavaScript set is not.

## What was tested

This was checked in headless Chromium 159, with WebGL from SwiftShader,
against the [demo application](https://github.com/CountlinkX-Solutions/maplibrex_demo)
on its development server: Phoenix 1.8.17, LiveView 1.2.15, Plug 1.20.4,
Bandit 1.15.0 and pmtiles 4.5.0, with maplibre-gl 6.20.0 and then
5.24.1. The archives were the two of pmtiles.io above, and a copy of the
Florence one in `priv/static`. The demo imports `maplibrex` through an npm
link rather than the `NODE_PATH` of the README (see
[Installing as an npm package](npm-package.md)); both resolve the bundle's
`maplibre-gl` to the application's `assets/node_modules`. On both versions
of maplibre-gl:

* a `<.vector_tile_source>` with a `pmtiles://` URL drew the archive's
  features in a `<.line_layer>` and a `<.fill_layer>`:
  `queryRenderedFeatures` found them;
* a `<.raster_tile_source>` with a `pmtiles://` URL loaded its tiles, and a
  `<.raster_layer>` drew them;
* a map whose `style` named a `pmtiles://` source drew the archive's
  features;
* after the basemap changed from OpenFreeMap's Liberty style to its Dark
  style through `style` (and back to Liberty, on 6.20.0), each source was
  on the map again as a new source, and drew the same features as before;
* the copy in `priv/static`, under a path and under a full URL, was read
  with range requests, each answered with `206 Partial Content`;
* the console showed no error; its warnings came from the basemap styles.

Not tested: other browsers; other releases of maplibre-gl, pmtiles or
Plug; a production build (`mix phx.digest`, a release, a CDN in front of
the application); an archive read from another origin than the page's,
other than those on pmtiles.io; a style loaded from a URL; a new `url`
given to a source after it mounts; `tiles` templates with `pmtiles://`
URLs; elevation (`<.raster_dem_source>`) from an archive; and
`new Protocol({metadata: true})`, which also reads the archive's metadata,
such as its attribution, at the cost of one more request.

## Limits

Nothing in MaplibreX stands in the way: the source components pass `url`
to MapLibre as it is given, and neither they nor their hooks look at its
scheme. What remains is the protocol's and the host's:

* a raster archive's tile size is not in the TileJSON the protocol answers
  with, so `tile_size` has to say it when it is not 512 pixels;
* the archive's host has to answer range requests, and, for a page of
  another origin, send CORS headers;
* the protocol is the application's to register, once for the page, in
  `app.js`: MaplibreX does not register it.
