defmodule MaplibreX.Components.RasterTileSource do
  @moduledoc """
  Raster tile source component for MapLibre maps in Phoenix LiveView.

  This component defines a raster tile source that provides raster (image)
  tiles for use with raster layers. Common use cases include satellite imagery,
  terrain maps, and other image-based map layers.

  ## Examples

  Using TileJSON URL:

      <.raster_tile_source
        id="satellite"
        map_id="my-map"
        url="https://example.com/satellite.json"
        tile_size={256}
        attribution="© Satellite Provider"
      />

  Using direct tile URLs with multiple servers:

      <.raster_tile_source
        id="satellite"
        map_id="my-map"
        tiles={[
          "https://a.example.com/satellite/{z}/{x}/{y}.png",
          "https://b.example.com/satellite/{z}/{x}/{y}.png",
          "https://c.example.com/satellite/{z}/{x}/{y}.png"
        ]}
        tile_size={512}
        min_zoom={0}
        max_zoom={18}
        attribution="© Satellite Provider"
      />

  Using the source with a raster layer:

      <.raster_tile_source
        id="satellite"
        map_id="my-map"
        tiles={["https://example.com/satellite/{z}/{x}/{y}.png"]}
        tile_size={256}
      />

      <.raster_layer
        id="satellite-layer"
        map_id="my-map"
        source_id="satellite"
        paint={%{"raster-opacity" => 0.85}}
      />

  ## PMTiles

  With the protocol of the `pmtiles` npm package registered in the
  application's `app.js`, `url` takes a `pmtiles://` URL, and the source
  reads its tiles from a PMTiles archive, one static file:

      <.raster_tile_source
        id="toner"
        map_id="my-map"
        url="pmtiles://https://pmtiles.io/stamen_toner(raster)CC-BY+ODbL_z3.pmtiles"
      />

  The protocol does not tell MapLibre the size of the archive's tiles: give
  `tile_size` when it is not 512 pixels. The [PMTiles guide](pmtiles.md)
  has the lines for `app.js`, and serving an archive from the application's
  `priv/static`.

  ## Events

  The raster tile source pushes only the events its `events` attribute names, none
  without it. With `events={["source:data", "source:error"]}`,
  the LiveView handles them like this:

      def handle_event("source:data", %{"source_id" => source_id} = params, socket) do
        IO.inspect({source_id, params["source_data_type"]}, label: "Source data")
        {:noreply, socket}
      end

      def handle_event("source:error", %{"source_id" => source_id, "error" => error}, socket) do
        IO.inspect({source_id, error}, label: "Source error")
        {:noreply, socket}
      end
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(source:added source:removed source:data source:error)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a raster tile source component.

  ## Attributes

  * `id` (required) - Unique identifier for the source
  * `map_id` (required) - ID of the map to attach to
  * `url` - TileJSON URL, or a `pmtiles://` URL (see "PMTiles" in the
    module documentation) (either url or tiles must be provided)
  * `tiles` - List of tile URL templates (e.g., ["https://a.tile.com/{z}/{x}/{y}.png"])
  * `tile_size` - Size of tiles in pixels (default: 512, common values: 256, 512)
  * `min_zoom` - Minimum zoom level (default: 0)
  * `max_zoom` - Maximum zoom level (default: 22)
  * `attribution` - Attribution text
  * `bounds` - Geographic bounds [west, south, east, north]
  * `scheme` - Tile scheme: "xyz" (default) or "tms"
  * `tms` - `true` for tiles in the TMS scheme, the same as `scheme="tms"`
    (default: `false`). A `scheme` given too wins over it
  * `volatile` - Whether data should be cached (default: false)
  * `events` - #{Events.doc(@events)}

  ## Tile URL Template

  Tile URLs use template placeholders:
  - `{z}` - Zoom level
  - `{x}` - X coordinate
  - `{y}` - Y coordinate

  Example: `https://tile.openstreetmap.org/{z}/{x}/{y}.png`

  ## Tile Size

  The `tile_size` determines the dimensions of the raster tiles:
  - 256 - Traditional tile size, better for slower connections
  - 512 - Higher resolution, better quality on retina displays (default)

  ## TileJSON

  When using a TileJSON URL, the source specification is fetched from that
  URL and may override some of the provided properties.

  ## Events

  * `source:added` - Fired once, with `source_id`, the first time the source
    is on the map (not again when a style change, or a map rendered again
    with the same id, puts it back)
  * `source:removed` - Fired, with `source_id`, once the source is gone after
    the component is removed, if `source:added` was fired
  * `source:data` - Fired for each of MapLibre's `sourcedataloading` and
    `sourcedata` events about this source: its data is loading, or has
    loaded or changed
    - `source_id` - ID of the source
    - `data_type` - MapLibre's `dataType`, always `"source"`
    - `source_data_type` - MapLibre's `sourceDataType`: `"metadata"` (the
      TileJSON has loaded), `"content"`, `"visibility"` or `"idle"`. Absent
      when MapLibre gives none, as for the events of data that is loading
    - `tile` - Only for an event about one tile: `%{"coord" => %{"z" => z,
      "x" => x, "y" => y, ...}, "isSourceLoaded" => loaded}`, where
      `loaded` says whether the whole source has finished loading
  * `source:error` - Fired when MapLibre reports an error loading the
    source or one of its tiles, or fails to add or replace the source
    - `source_id` - ID of the source
    - `error` - Error message
    - `status` - For a request that failed, of its TileJSON or of a tile,
      the HTTP status of the response, or `0` when no response came
    - `url` - For a request that failed, the URL requested
    - `tile` - Only for an error about one tile: its coordinates, as
      `%{"z" => z, "x" => x, "y" => y}`

    `"source_id"` and `"error"` are always there. Each of the others is
    there only when MapLibre gives it, never as `nil`, as the map gives it
    in its own error event for the same error. "Errors" in
    `MaplibreX.Components.Map` says what `"url"` can carry, such as an
    access token in the tile URLs, and which failures MapLibre does not
    report, such as a tile the server answers with 404.

  ## Notes

  The source itself doesn't render anything - it only provides data to raster layers.
  You need to add a raster_layer that references this source to actually see the
  imagery on the map.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :url, :string, default: nil
  attr :tiles, :list, default: nil
  attr :tile_size, :integer, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :attribution, :string, default: nil
  attr :bounds, :list, default: nil
  attr :scheme, :string, default: nil
  attr :tms, :boolean, default: false
  attr :volatile, :boolean, default: false
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def raster_tile_source(assigns) do
    # Build configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        url: assigns.url,
        tiles: assigns.tiles,
        tileSize: assigns.tile_size,
        minzoom: assigns.min_zoom,
        maxzoom: assigns.max_zoom,
        attribution: assigns.attribution,
        bounds: assigns.bounds,
        scheme: scheme(assigns),
        volatile: assigns.volatile
      }
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Map.new()

    # Validate that either url or tiles is provided
    unless Map.has_key?(config, :url) or Map.has_key?(config, :tiles) do
      raise ArgumentError, "RasterTileSource requires either 'url' or 'tiles' attribute"
    end

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="RasterTileSourceHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end

  # MapLibre has no `tms` source property: it reads the TMS row order from
  # `scheme: "tms"` (#24). A scheme given explicitly wins.
  defp scheme(%{scheme: nil, tms: true}), do: "tms"
  defp scheme(%{scheme: scheme}), do: scheme
end
