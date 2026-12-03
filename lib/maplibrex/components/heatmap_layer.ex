defmodule MaplibreX.Components.HeatmapLayer do
  @moduledoc """
  Heatmap layer component for MapLibre maps in Phoenix LiveView.

  This component renders point data as a heatmap visualization showing density
  and concentration of data points with smooth color gradients.

  ## Examples

  Basic heatmap:

      <.heatmap_layer
        id="earthquake-heat"
        map_id="my-map"
        source_id="earthquakes"
        paint={%{
          "heatmap-radius" => 20,
          "heatmap-opacity" => 0.8
        }}
      />

  Heatmap with zoom-based intensity:

      <.heatmap_layer
        id="event-density"
        map_id="my-map"
        source_id="events"
        paint={%{
          "heatmap-weight" => [
            "interpolate",
            ["linear"],
            ["get", "magnitude"],
            0, 0,
            6, 1
          ],
          "heatmap-intensity" => [
            "interpolate",
            ["linear"],
            ["zoom"],
            0, 1,
            9, 3
          ],
          "heatmap-radius" => [
            "interpolate",
            ["linear"],
            ["zoom"],
            0, 2,
            9, 20
          ],
          "heatmap-opacity" => 1
        }}
      />

  Custom color gradient:

      <.heatmap_layer
        id="density-map"
        map_id="my-map"
        source_id="points"
        paint={%{
          "heatmap-color" => [
            "interpolate",
            ["linear"],
            ["heatmap-density"],
            0, "rgba(33,102,172,0)",
            0.2, "rgb(103,169,207)",
            0.4, "rgb(209,229,240)",
            0.6, "rgb(253,219,199)",
            0.8, "rgb(239,138,98)",
            1, "rgb(178,24,43)"
          ],
          "heatmap-radius" => 30,
          "heatmap-weight" => ["get", "value"]
        }}
        min_zoom={0}
        max_zoom={15}
      />

  ## Events

  The heatmap layer pushes only the events its `events` attribute names, none
  without it. With `events={["layer:added", "layer:removed"]}`,
  the LiveView handles them like this:

      def handle_event("layer:added", %{"layer_id" => layer_id}, socket) do
        IO.inspect(layer_id, label: "Heatmap layer added")
        {:noreply, socket}
      end

      def handle_event("layer:removed", %{"layer_id" => layer_id}, socket) do
        IO.inspect(layer_id, label: "Heatmap layer removed")
        {:noreply, socket}
      end

  #{MaplibreX.Components.FeatureState.section("heatmap_layer", ~S|"heatmap-weight" => ["case", ["boolean", ["feature-state", "selected"], false], 2, 1]|)}
  """

  use Phoenix.Component
  use MaplibreX.Components.FeatureState
  alias MaplibreX.Components.{Events, FeatureState}

  # The events this component can push; `events` takes these names (#45).
  @events ~w(layer:added layer:removed)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a heatmap layer component.

  ## Attributes

  * `id` (required) - Unique identifier for the layer
  * `map_id` (required) - ID of the map to attach to
  * `source_id` (required) - ID of the data source
  * `source_layer` - Layer name in the source (for vector tiles)
  * `paint` - Paint properties (heatmap-radius, heatmap-color, heatmap-weight, etc.)
  * `filter` - Filter expression to show subset of features
  * `min_zoom` - Minimum zoom level for layer visibility
  * `max_zoom` - Maximum zoom level for layer visibility
  * `before_id` - ID of layer to insert this layer before
  * `events` - #{Events.doc(@events)}
  #{FeatureState.attribute_doc()}

  ## Paint Properties

  - `heatmap-radius` - Radius of influence of one heatmap point (pixels)
  - `heatmap-weight` - Measure of how much an individual point contributes to the heatmap
  - `heatmap-intensity` - Controls the intensity of the heatmap globally
  - `heatmap-color` - Defines the color of each pixel based on density
  - `heatmap-opacity` - Global opacity of the heatmap layer

  All paint properties support data-driven styling and interpolation expressions.

  ## Events

  * `layer:added` - Fired once, the first time the layer is on the map (not
    again when a style change, or a map rendered again with the same id,
    puts it back)
  * `layer:removed` - Fired when the component is removed, if `layer:added`
    was fired

  Note: Individual feature events (click, hover) are not available for heatmap layers
  as they represent aggregate density rather than discrete features.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :source_id, :string, required: true
  attr :source_layer, :string, default: nil
  attr :paint, :map, default: %{}
  attr :filter, :any, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :before_id, :string, default: nil
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  attr :feature_state, :map,
    default: nil,
    doc: "a map of feature id => map of state, which paint properties read with `feature-state`"

  def heatmap_layer(assigns) do
    FeatureState.check!("heatmap_layer", assigns.id, assigns.feature_state)

    # Build configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        sourceId: assigns.source_id,
        sourceLayer: assigns.source_layer,
        paint: assigns.paint,
        filter: assigns.filter,
        minZoom: assigns.min_zoom,
        maxZoom: assigns.max_zoom,
        beforeId: assigns.before_id
      }
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Map.new()

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="HeatmapLayerHook"
      data-config={@config}
      data-feature-state={@feature_state && Jason.encode!(@feature_state)}
      style="display: none;"
    />
    """
  end
end
