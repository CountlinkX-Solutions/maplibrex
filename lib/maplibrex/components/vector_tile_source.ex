defmodule MaplibreX.Components.VectorTileSource do
  @moduledoc """
  Vector tile source component for MapLibre maps in Phoenix LiveView.

  This component defines a vector tile source that can be used by multiple
  layers. Vector tiles contain vector geometries and metadata encoded in
  Protocol Buffers format (.pbf).

  ## Examples

  Using TileJSON URL:

      <.vector_tile_source
        id="osm"
        map_id="my-map"
        url="https://example.com/tiles.json"
        attribution="© OpenStreetMap contributors"
      />

  Using direct tile URLs with multiple servers:

      <.vector_tile_source
        id="osm"
        map_id="my-map"
        tiles={[
          "https://a.example.com/tiles/{z}/{x}/{y}.pbf",
          "https://b.example.com/tiles/{z}/{x}/{y}.pbf",
          "https://c.example.com/tiles/{z}/{x}/{y}.pbf"
        ]}
        min_zoom={0}
        max_zoom={14}
        attribution="© OpenStreetMap contributors"
      />

  Using the source in layers:

      <.vector_tile_source
        id="osm"
        map_id="my-map"
        url="https://example.com/tiles.json"
      />

      <.circle_layer
        id="pois"
        map_id="my-map"
        source_id="osm"
        source_layer="poi"
        paint={%{"circle-radius" => 5}}
      />

      <.line_layer
        id="roads"
        map_id="my-map"
        source_id="osm"
        source_layer="road"
        paint={%{"line-width" => 2}}
      />

  ## PMTiles

  With the protocol of the `pmtiles` npm package registered in the
  application's `app.js`, `url` takes a `pmtiles://` URL, and the source
  reads its tiles from a PMTiles archive, one static file:

      <.vector_tile_source
        id="florence"
        map_id="my-map"
        url="pmtiles://https://pmtiles.io/protomaps(vector)ODbL_firenze.pmtiles"
        attribution="© OpenStreetMap contributors"
      />

  The [PMTiles guide](pmtiles.md) has the lines for `app.js`, and serving
  an archive from the application's `priv/static`.

  ## Events

  The vector tile source pushes only the events its `events` attribute names, none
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
  Renders a vector tile source component.

  ## Attributes

  * `id` (required) - Unique identifier for the source
  * `map_id` (required) - ID of the map to attach to
  * `url` - TileJSON URL, or a `pmtiles://` URL (see "PMTiles" in the
    module documentation) (either url or tiles must be provided)
  * `tiles` - List of tile URL templates (e.g., ["https://a.tile.com/{z}/{x}/{y}.pbf"])
  * `min_zoom` - Minimum zoom level (default: 0)
  * `max_zoom` - Maximum zoom level (default: 22)
  * `attribution` - Attribution text
  * `bounds` - Geographic bounds [west, south, east, north]
  * `scheme` - Tile scheme: "xyz" (default) or "tms"
  * `promote_id` - Property to use as feature ID
  * `volatile` - Whether data should be cached (default: false)
  * `events` - #{Events.doc(@events)}

  ## Tile URL Template

  Tile URLs use template placeholders:
  - `{z}` - Zoom level
  - `{x}` - X coordinate
  - `{y}` - Y coordinate

  Example: `https://tile.openstreetmap.org/{z}/{x}/{y}.pbf`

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

  The source itself doesn't render anything - it only provides data to layers.
  You need to add layers (circle_layer, line_layer, etc.) that reference this
  source to actually see the data on the map.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :url, :string, default: nil
  attr :tiles, :list, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :attribution, :string, default: nil
  attr :bounds, :list, default: nil
  attr :scheme, :string, default: nil
  attr :promote_id, :map, default: nil
  attr :volatile, :boolean, default: false
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def vector_tile_source(assigns) do
    # Build configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        url: assigns.url,
        tiles: assigns.tiles,
        minzoom: assigns.min_zoom,
        maxzoom: assigns.max_zoom,
        attribution: assigns.attribution,
        bounds: assigns.bounds,
        scheme: assigns.scheme,
        promoteId: assigns.promote_id,
        volatile: assigns.volatile
      }
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Map.new()

    # Validate that either url or tiles is provided
    unless Map.has_key?(config, :url) or Map.has_key?(config, :tiles) do
      raise ArgumentError, "VectorTileSource requires either 'url' or 'tiles' attribute"
    end

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="VectorTileSourceHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end
end
