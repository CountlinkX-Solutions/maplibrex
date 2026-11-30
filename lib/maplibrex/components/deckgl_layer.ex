defmodule MaplibreX.Components.DeckGlLayer do
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(deckgl:layer_loaded deckgl:click deckgl:hover deckgl:drag_start deckgl:drag deckgl:drag_end deckgl:error)

  @moduledoc """
  Renders a deck.gl layer on top of a MapLibre map.

  deck.gl is a WebGL visualisation library for large datasets. This component
  wires deck.gl layers into MapLibre GL JS from Phoenix LiveView.

  The deck.gl packages are optional peer dependencies, imported when the first
  layer mounts. An application that never uses this component can leave them
  out; with the esbuild profile Phoenix generates it then needs
  `--external:@deck.gl/*`. With the packages installed, that profile includes
  them in `app.js`. See the installation guide in the README.

  > #### deck.gl 9.4 or later {: .info}
  >
  > The layer draws with `MapLibreOverlay` from `@deck.gl/maplibre`, which
  > deck.gl 9.4 added, in interleaved mode, on maplibre-gl 5 and 6. Install
  > `@deck.gl/core`, `@deck.gl/layers`, `@deck.gl/aggregation-layers` and
  > `@deck.gl/maplibre`, 9.4 or later; `@deck.gl/mapbox` is no longer used.
  > Without `@deck.gl/maplibre`, or with an older deck.gl, the layer logs an
  > error that names the packages to install, and pushes it as
  > `deckgl:error` when its `events` name that event. With maplibre-gl 6,
  > use 6.9.1 or later: before it, the MapLibre layers drawn after a deck.gl
  > layer, such as the labels above a layer given `before_id`, can change
  > size or disappear.

  ## Several layers on one map

  Every `<.deckgl_layer>` on a map draws through the map's one deck.gl
  overlay: a component puts its layer in, replaces it when its assigns
  change, and takes it out when it is removed, leaving the others drawn.
  Layers drawn in the same place, on top of the map or under the same
  `before_id`, are drawn in the order of their components in the template,
  the later over the earlier. Each component pushes the events of its own
  layer, as its `events` ask. The `id` is the deck.gl layer's id, and is
  unique on the map: a second component with an id already there gets no
  layer, and pushes a `deckgl:error` naming the id.

  The component finds its map through `map_id`, and can come before or after
  it. On a map removed and rendered again under the same id, its layer comes
  back.

  ## Updates

  The data and the other attributes update independently. The data is
  rendered in an attribute of its own, `data-records`, apart from the others
  in `data-config`, so LiveView sends it to the browser only when `data`
  changes. A change to `props` or another attribute is sent without the
  data, and the new deck.gl layer gets the same data object: deck.gl then
  recomputes only what the change needs, where new `data` makes it rebuild
  every attribute buffer of the layer. An accessor given as a property name,
  such as `"getPosition" => "coordinates"`, is recomputed when that name
  changes.

  ## Attributes

    * `id` (required) - Unique layer identifier, also the deck.gl layer's id
    * `map_id` (required) - Id of the map to render into
    * `layer_type` (required) - deck.gl layer type, e.g. `"ScatterplotLayer"`, `"ArcLayer"`
    * `data` (required) - List of records to visualise
    * `props` - Layer-specific properties (default: `%{}`)
    * `before_id` - Id of a MapLibre layer to draw the deck.gl layer under,
      such as a basemap's label layer (default: `nil`, on top of the map's
      layers). It is deck.gl's `beforeId` and takes precedence over one given
      in `props`. MapLibre refuses the deck.gl layer, with an error, when no
      layer on the map has that id
    * `opacity` - Layer opacity, 0-1 (default: `1.0`)
    * `visible` - Layer visibility (default: `true`)
    * `pickable` - Whether the layer responds to pointer events (default: `false`)
    * `auto_highlight` - Highlight objects on hover (default: `false`)
    * `update_triggers` - deck.gl update triggers (default: `%{}`)
    * `events` - #{Events.doc(@events)}

  ## Supported layer types

  ### Basic layers

    * `ScatterplotLayer` - Points with a variable radius
    * `ArcLayer` - Arcs between point pairs
    * `LineLayer` - Lines and routes
    * `PolygonLayer` - 2D polygons
    * `PathLayer` - Paths
    * `ColumnLayer` - 3D columns
    * `TextLayer` - Text labels
    * `IconLayer` - Icons

  ### Aggregation layers

    * `HexagonLayer` - Aggregated hexagonal bins
    * `GridLayer` - Grid cells
    * `ScreenGridLayer` - Grid in screen coordinates
    * `HeatmapLayer` - Heatmap
    * `ContourLayer` - Contour lines

  ### Advanced layers

    * `GeoJsonLayer` - GeoJSON rendering

  ## Events

  This component emits:

    * `deckgl:layer_loaded` - Layer loaded successfully
    * `deckgl:click` - An object in the layer was clicked
    * `deckgl:hover` - The pointer entered an object
    * `deckgl:drag_start` - Drag started on an object
    * `deckgl:drag` - Object is being dragged
    * `deckgl:drag_end` - A drag that started on an object finished
    * `deckgl:error` - The layer failed to process

  ## Examples

  A basic `ScatterplotLayer`:

      <.deckgl_layer
        id="points"
        map_id="my-map"
        layer_type="ScatterplotLayer"
        data={@points}
        pickable={true}
        props={%{
          "getPosition" => "coordinates",
          "getRadius" => 1000,
          "getFillColor" => [255, 140, 0],
          "radiusMinPixels" => 2
        }}
      />

  An `ArcLayer` visualising connections:

      <.deckgl_layer
        id="arcs"
        map_id="my-map"
        layer_type="ArcLayer"
        data={@flights}
        pickable={true}
        auto_highlight={true}
        props={%{
          "getSourcePosition" => "from",
          "getTargetPosition" => "to",
          "getSourceColor" => [255, 140, 0],
          "getTargetColor" => [255, 200, 0],
          "getWidth" => 2
        }}
      />

  A `HexagonLayer` showing density:

      <.deckgl_layer
        id="hexagons"
        map_id="my-map"
        layer_type="HexagonLayer"
        data={@events}
        props={%{
          "getPosition" => "location",
          "elevationScale" => 4,
          "radius" => 200,
          "extruded" => true,
          "coverage" => 0.9
        }}
      />

  ## Handling events

  The layer pushes only the events its `events` attribute names, none
  without it. With `events={["deckgl:click", "deckgl:hover"]}`, the LiveView
  handles them like this:

      def handle_event("deckgl:click", %{"object" => object, "coordinate" => coord}, socket) do
        # `object` holds the clicked feature's data, `coord` is [lng, lat]
        {:noreply, socket}
      end

      def handle_event("deckgl:hover", %{"object" => object}, socket) do
        {:noreply, assign(socket, :hovered_object, object)}
      end

  ## Accessors

  Accessors accept several forms:

      # A string naming a property
      "getPosition" => "coordinates"       # d => d.coordinates

      # A MapLibre-style expression
      "getPosition" => ["get", "coords"]   # d => d.coords

      # A constant value
      "getFillColor" => [255, 0, 0]        # always red

  ## Performance

  For large datasets (>100k points):

    * Prefer `HexagonLayer` or `GridLayer` over `ScatterplotLayer`
    * Set `update_triggers` so deck.gl only recomputes what changed
    * Filter data server-side before sending it to the client
    * Reach for aggregation layers wherever they fit

  ## References

    * deck.gl documentation: https://deck.gl/docs
    * Layer catalog: https://deck.gl/docs/api-reference/layers
  """

  use Phoenix.Component

  @valid_layer_types ~w(
    ScatterplotLayer ArcLayer LineLayer HexagonLayer GridLayer
    ColumnLayer PathLayer PolygonLayer GeoJsonLayer ScreenGridLayer
    HeatmapLayer ContourLayer TextLayer IconLayer
  )

  @doc false
  def __events__, do: @events

  @doc """
  Renders a deck.gl layer.

  ## Example

      <.deckgl_layer
        id="my-layer"
        map_id="map"
        layer_type="ScatterplotLayer"
        data={@points}
        props={%{"getPosition" => "coords"}}
      />
  """
  attr :id, :string, required: true, doc: "Unique layer identifier"
  attr :map_id, :string, required: true, doc: "Id of the map to render into"
  attr :layer_type, :string, required: true, doc: "deck.gl layer type"
  attr :data, :list, required: true, doc: "Records to visualise"
  attr :props, :map, default: %{}, doc: "Layer-specific properties"
  attr :before_id, :string, default: nil, doc: "Id of the MapLibre layer to draw the layer under"
  attr :opacity, :float, default: 1.0, doc: "Opacity, 0-1"
  attr :visible, :boolean, default: true, doc: "Layer visibility"
  attr :pickable, :boolean, default: false, doc: "Whether the layer responds to pointer events"
  attr :auto_highlight, :boolean, default: false, doc: "Highlight objects on hover"
  attr :update_triggers, :map, default: %{}, doc: "deck.gl update triggers"

  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def deckgl_layer(assigns) do
    validate_layer_type!(assigns.layer_type)
    validate_opacity!(assigns.opacity)
    validate_data!(assigns.data)

    # Build configuration
    config =
      build_layer_config(assigns)
      |> Events.put(assigns, @events)
      |> Jason.encode!()

    assigns = assign(assigns, :config, config)

    # `data-records` is an expression of `@data` alone: LiveView evaluates it,
    # and sends it to the browser, only when `data` changes (#47).
    ~H"""
    <div
      id={@id}
      phx-hook="DeckGlLayerHook"
      data-config={@config}
      data-records={Jason.encode!(@data)}
      style="display: none;"
    />
    """
  end

  # Private functions

  # Everything but the data, which has an attribute of its own (#47).
  defp build_layer_config(assigns) do
    %{
      id: assigns.id,
      mapId: assigns.map_id,
      layerType: assigns.layer_type,
      props:
        Map.merge(
          %{
            id: assigns.id,
            pickable: assigns.pickable,
            autoHighlight: assigns.auto_highlight,
            opacity: assigns.opacity,
            visible: assigns.visible
          },
          assigns.props
        ),
      beforeId: assigns.before_id,
      updateTriggers: assigns.update_triggers
    }
  end

  defp validate_layer_type!(layer_type) do
    unless layer_type in @valid_layer_types do
      raise ArgumentError, """
      Invalid layer_type: #{inspect(layer_type)}

      Supported layer types:
      #{Enum.map_join(@valid_layer_types, "\n", &"  * #{&1}")}
      """
    end
  end

  defp validate_opacity!(opacity) when is_float(opacity) or is_integer(opacity) do
    unless opacity >= 0 and opacity <= 1 do
      raise ArgumentError, "opacity must be between 0 and 1, got: #{opacity}"
    end
  end

  defp validate_opacity!(opacity) do
    raise ArgumentError, "opacity must be a number, got: #{inspect(opacity)}"
  end

  defp validate_data!(data) when is_list(data), do: :ok

  defp validate_data!(data) do
    raise ArgumentError, "data must be a list, got: #{inspect(data)}"
  end
end
