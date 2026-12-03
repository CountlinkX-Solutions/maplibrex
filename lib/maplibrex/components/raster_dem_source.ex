defmodule MaplibreX.Components.RasterDEMSource do
  @moduledoc """
  Raster DEM (Digital Elevation Model) source component for MapLibre maps.

  This component defines a raster DEM source that provides elevation data
  for use with hillshade layers and 3D terrain. Common use cases include
  terrain visualization, hillshading, and 3D terrain rendering.

  ## Examples

  Using Mapbox Terrain-RGB tiles:

      <.raster_dem_source
        id="mapbox-dem"
        map_id="my-map"
        url="mapbox://mapbox.terrain-rgb"
        tile_size={512}
        encoding="mapbox"
      />

      <.hillshade_layer
        id="hillshade"
        map_id="my-map"
        source_id="mapbox-dem"
      />

  Using Terrarium format tiles:

      <.raster_dem_source
        id="terrarium"
        map_id="my-map"
        tiles={["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"]}
        encoding="terrarium"
        tile_size={256}
        max_zoom={15}
      />

  ## Encoding Formats

  * `mapbox` - Mapbox Terrain-RGB format (default)
  * `terrarium` - Mapzen Terrarium format

  ## Events

  The raster DEM source pushes only the events its `events` attribute names, none
  without it. With `events={["source:data", "source:error"]}`,
  the LiveView handles them like this:

      def handle_event("source:data", %{"source_id" => source_id} = params, socket) do
        IO.inspect({source_id, params["source_data_type"]}, label: "DEM data")
        {:noreply, socket}
      end

      def handle_event("source:error", %{"source_id" => source_id, "error" => error}, socket) do
        IO.inspect({source_id, error}, label: "DEM source error")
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
  Renders a raster DEM source component.

  ## Attributes

  * `id` (required) - Unique identifier for the source
  * `map_id` (required) - ID of the map to attach to
  * `url` - TileJSON URL (either url or tiles must be provided)
  * `tiles` - List of tile URL templates
  * `tile_size` - Size of tiles in pixels (default: 512)
  * `min_zoom` - Minimum zoom level (default: 0)
  * `max_zoom` - Maximum zoom level (default: 22)
  * `attribution` - Attribution text
  * `bounds` - Geographic bounds [west, south, east, north]
  * `encoding` - Encoding format: "mapbox" (default) or "terrarium"
  * `volatile` - Whether data should be cached (default: false)
  * `events` - #{Events.doc(@events)}

  ## Encoding

  Different DEM tile sources use different encoding schemes:

  - **mapbox**: Mapbox Terrain-RGB format (default)
    - Elevation = -10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)

  - **terrarium**: Mapzen Terrarium format
    - Elevation = (R * 256 + G + B / 256) - 32768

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

  - Requires hillshade_layer or terrain configuration to visualize
  - DEM sources are used for elevation data, not direct rendering
  - Common tile sizes: 256 or 512 pixels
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
  attr :encoding, :string, default: nil
  attr :volatile, :boolean, default: false
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def raster_dem_source(assigns) do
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
        encoding: assigns.encoding,
        volatile: assigns.volatile
      }
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Map.new()

    # Validate that either url or tiles is provided
    unless Map.has_key?(config, :url) or Map.has_key?(config, :tiles) do
      raise ArgumentError, "RasterDEMSource requires either 'url' or 'tiles' attribute"
    end

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="RasterDEMSourceHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end
end
