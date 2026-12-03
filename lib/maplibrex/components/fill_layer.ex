defmodule MaplibreX.Components.FillLayer do
  @moduledoc """
  Fill layer component for MapLibre maps in Phoenix LiveView.

  This component renders polygon data as filled areas with customizable styling
  for regions, zones, and administrative boundaries.

  ## Examples

  Basic fill layer:

      <.fill_layer
        id="states"
        map_id="my-map"
        source_id="state-data"
        paint={%{
          "fill-color" => "#088",
          "fill-opacity" => 0.4
        }}
      />

  Data-driven styling with outline:

      <.fill_layer
        id="countries"
        map_id="my-map"
        source_id="country-data"
        paint={%{
          "fill-color" => [
            "match",
            ["get", "continent"],
            "North America", "#1f78b4",
            "Europe", "#33a02c",
            "Asia", "#e31a1c",
            "Africa", "#ff7f00",
            "#808080"
          ],
          "fill-opacity" => 0.6,
          "fill-outline-color" => "#000"
        }}
      />

  With filters and pattern:

      <.fill_layer
        id="parks"
        map_id="my-map"
        source_id="land-use"
        source_layer="parks"
        filter={["==", "type", "park"]}
        paint={%{
          "fill-color" => "#00ff00",
          "fill-opacity" => 0.3,
          "fill-outline-color" => "#006600"
        }}
        min_zoom={10}
        max_zoom={22}
      />

  ## Events

  The fill layer pushes only the events its `events` attribute names, none
  without it. With `events={["layer:feature_clicked", "layer:feature_mouseenter", "layer:feature_mouseleave"]}`,
  the LiveView handles them like this:

      def handle_event("layer:feature_clicked", %{"layer_id" => id, "feature" => feature}, socket) do
        IO.inspect(feature, label: "Clicked region")
        {:noreply, socket}
      end

      def handle_event("layer:feature_mouseenter", %{"layer_id" => id, "feature" => feature}, socket) do
        # Highlight region, show info, etc.
        {:noreply, socket}
      end

      def handle_event("layer:feature_mouseleave", %{"layer_id" => id}, socket) do
        # Reset highlight
        {:noreply, socket}
      end

  #{MaplibreX.Components.FeatureState.section("fill_layer", ~S|"fill-opacity" => ["case", ["boolean", ["feature-state", "selected"], false], 0.8, 0.3]|)}

  #{MaplibreX.Components.Hover.section("fill_layer", ~S|"fill-opacity" => ["case", ["boolean", ["feature-state", "hover"], false], 0.8, 0.4]|)}

  #{MaplibreX.Components.HitWidth.section("fill_layer")}

  #{MaplibreX.Components.HitWidth.hollow_polygons()}

  A choropleth whose selected region follows the LiveView: the regions
  are coloured by their data, and the one selected in a table, say, is
  drawn more opaque. The assign is the state itself, so selecting another
  region sets the new one and removes the state of the one before, and
  sends neither the regions nor their data again:

      def mount(_params, _session, socket) do
        {:ok, assign(socket, selected: %{})}
      end

      def handle_event("select_region", %{"code" => code}, socket) do
        {:noreply, assign(socket, selected: %{code => %{selected: true}})}
      end

      <.fill_layer
        id="regions-fill"
        map_id="my-map"
        source_id="regions"
        source_layer="boundaries"
        feature_state={@selected}
        paint={%{
          "fill-color" => ["interpolate", ["linear"], ["get", "population"], 0, "#f2f0f7", 5_000_000, "#54278f"],
          "fill-opacity" => ["case", ["boolean", ["feature-state", "selected"], false], 0.9, 0.6]
        }}
      />

  The source names its ids: `promote_id="code"` on its
  `MaplibreX.Components.VectorTileSource`, as the region codes are strings.
  """

  use Phoenix.Component
  use MaplibreX.Components.FeatureState
  use MaplibreX.Components.Hover
  alias MaplibreX.Components.{Cursor, Events, FeatureState, HitWidth, Hover}

  # The events this component can push; `events` takes these names (#45).
  @events ~w(layer:feature_clicked layer:feature_mouseenter layer:feature_mouseleave layer:added layer:removed)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a fill layer component.

  ## Attributes

  * `id` (required) - Unique identifier for the layer
  * `map_id` (required) - ID of the map to attach to
  * `source_id` (required) - ID of the data source
  * `source_layer` - Layer name in the source (for vector tiles)
  * `paint` - Paint properties (fill-color, fill-opacity, fill-outline-color, fill-pattern, etc.)
  * `layout` - Layout properties (visibility, etc.)
  * `filter` - Filter expression to show subset of features
  * `min_zoom` - Minimum zoom level for layer visibility
  * `max_zoom` - Maximum zoom level for layer visibility
  * `before_id` - ID of layer to insert this layer before
  * `events` - #{Events.doc(@events)}
  * `cursor` - #{Cursor.doc()}
  #{FeatureState.attribute_doc()}
  #{Hover.attribute_doc()}
  #{HitWidth.attribute_doc()}

  ## Events

  * `layer:feature_clicked` - Fired when a feature is clicked
  * `layer:feature_mouseenter` - Fired when mouse enters a feature
  * `layer:feature_mouseleave` - Fired when mouse leaves a feature
  * `layer:added` - Fired once, the first time the layer is on the map (not
    again when a style change, or a map rendered again with the same id,
    puts it back)
  * `layer:removed` - Fired when the component is removed, if `layer:added`
    was fired
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :source_id, :string, required: true
  attr :source_layer, :string, default: nil
  attr :paint, :map, default: %{}
  attr :layout, :map, default: %{}
  attr :filter, :any, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :before_id, :string, default: nil
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  attr :cursor, :string,
    default: nil,
    doc: "a CSS cursor to show over the features, such as `\"pointer\"`"

  attr :hit_width, :any,
    default: nil,
    doc:
      "a number of pixels: the layer answers the pointer within that many pixels of what it draws"

  attr :hover, :boolean,
    default: false,
    doc: "whether the feature under the pointer has the feature state `hover`, set in the browser"

  attr :feature_state, :map,
    default: nil,
    doc: "a map of feature id => map of state, which paint properties read with `feature-state`"

  def fill_layer(assigns) do
    FeatureState.check!("fill_layer", assigns.id, assigns.feature_state)

    # Build configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        sourceId: assigns.source_id,
        sourceLayer: assigns.source_layer,
        paint: assigns.paint,
        layout: assigns.layout,
        filter: assigns.filter,
        minZoom: assigns.min_zoom,
        maxZoom: assigns.max_zoom,
        beforeId: assigns.before_id
      }
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Map.new()

    config =
      config
      |> Events.put(assigns, @events)
      |> Cursor.put(assigns, :fill_layer)
      |> Hover.put(assigns, :fill_layer)
      |> HitWidth.put(assigns, :fill_layer)

    assigns = assign(assigns, :config, Jason.encode!(config))

    ~H"""
    <div
      id={@id}
      phx-hook="FillLayerHook"
      data-config={@config}
      data-feature-state={@feature_state && Jason.encode!(@feature_state)}
      style="display: none;"
    />
    """
  end
end
