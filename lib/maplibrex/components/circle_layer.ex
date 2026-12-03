defmodule MaplibreX.Components.CircleLayer do
  @moduledoc """
  Circle layer component for MapLibre maps in Phoenix LiveView.

  This component renders point data as circles with variable radius and styling.
  It's specialized for visualizing POIs, events, and point density with sizes that
  can be data-driven.

  ## Examples

  Basic circle layer:

      <.circle_layer
        id="pois"
        map_id="my-map"
        source_id="poi-data"
        paint={%{
          "circle-radius" => 5,
          "circle-color" => "#007cbf"
        }}
      />

  Data-driven styling:

      <.circle_layer
        id="earthquakes"
        map_id="my-map"
        source_id="earthquake-data"
        paint={%{
          "circle-radius" => ["get", "magnitude"],
          "circle-color" => [
            "interpolate",
            ["linear"],
            ["get", "magnitude"],
            1, "#ffffb2",
            3, "#fd8d3c",
            5, "#bd0026"
          ],
          "circle-opacity" => 0.8
        }}
      />

  With filters and zoom constraints:

      <.circle_layer
        id="large-cities"
        map_id="my-map"
        source_id="cities"
        source_layer="city-labels"
        filter={[">=", "population", 1000000]}
        min_zoom={4}
        max_zoom={10}
        paint={%{
          "circle-radius" => 8,
          "circle-color" => "#FF0000"
        }}
      />

  ## Events

  The circle layer pushes only the events its `events` attribute names, none
  without it. With `events={["layer:feature_clicked", "layer:feature_mouseenter", "layer:feature_mouseleave"]}`,
  the LiveView handles them like this:

      def handle_event("layer:feature_clicked", %{"layer_id" => id, "feature" => feature}, socket) do
        IO.inspect(feature, label: "Clicked feature")
        {:noreply, socket}
      end

      def handle_event("layer:feature_mouseenter", %{"layer_id" => id, "feature" => feature}, socket) do
        # Change cursor, show tooltip, etc.
        {:noreply, socket}
      end

      def handle_event("layer:feature_mouseleave", %{"layer_id" => id}, socket) do
        # Reset cursor, hide tooltip, etc.
        {:noreply, socket}
      end

  #{MaplibreX.Components.FeatureState.section("circle_layer", ~S|"circle-stroke-width" => ["case", ["boolean", ["feature-state", "selected"], false], 3, 0]|)}

  #{MaplibreX.Components.Hover.section("circle_layer", ~S|"circle-radius" => ["case", ["boolean", ["feature-state", "hover"], false], 8, 5]|)}

  #{MaplibreX.Components.HitWidth.section("circle_layer")}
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
  Renders a circle layer component.

  ## Attributes

  * `id` (required) - Unique identifier for the layer
  * `map_id` (required) - ID of the map to attach to
  * `source_id` (required) - ID of the data source
  * `source_layer` - Layer name in the source (for vector tiles)
  * `paint` - Paint properties (circle-radius, circle-color, circle-opacity, etc.)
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

  def circle_layer(assigns) do
    FeatureState.check!("circle_layer", assigns.id, assigns.feature_state)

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
      |> Cursor.put(assigns, :circle_layer)
      |> Hover.put(assigns, :circle_layer)
      |> HitWidth.put(assigns, :circle_layer)

    assigns = assign(assigns, :config, Jason.encode!(config))

    ~H"""
    <div
      id={@id}
      phx-hook="CircleLayerHook"
      data-config={@config}
      data-feature-state={@feature_state && Jason.encode!(@feature_state)}
      style="display: none;"
    />
    """
  end
end
