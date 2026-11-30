defmodule MaplibreX.Components.Sky do
  @moduledoc """
  Sky component for adding atmospheric sky rendering to MapLibre maps.

  > #### Does not work yet {: .warning}
  >
  > `<.sky>` draws no sky on any supported maplibre-gl version
  > ([#14](https://github.com/CountlinkX-Solutions/maplibrex/issues/14)).
  > Its hook adds a layer of type `"sky"` with Mapbox GL sky paint
  > properties, and MapLibre has no such layer type: its sky is a style
  > property, set with `map.setSky()`, with other keys. MapLibre refuses the
  > layer with a style validation error, which the map logs and pushes as
  > `map:error`. The hook pushes `sky:added` all the same, and changes to the
  > attributes and the removal of the component do nothing (no
  > `sky:removed`). The attributes below describe what the component was
  > meant to do. They follow Mapbox's sky, not MapLibre's, so the fix is
  > expected to change them.

  This component adds a realistic sky layer that responds to map pitch and bearing,
  enhancing 3D terrain and building visualizations. The sky appearance changes
  dynamically based on the sun position.

  ## Examples

  Basic sky with default atmosphere:

      <.sky
        map_id="my-map"
        type="atmosphere"
      />

  Custom sky with specific sun position:

      <.sky
        map_id="my-map"
        type="atmosphere"
        atmosphere_sun={[0.0, 90.0]}
        atmosphere_sun_intensity={5}
      />

  Gradient sky:

      <.sky
        map_id="my-map"
        type="gradient"
        gradient_center={[0, 0]}
        gradient_radius={90}
        gradient={["#87CEEB", "#E0F6FF", "#98D3E8"]}
      />

  Custom sky color:

      <.sky
        map_id="my-map"
        type="atmosphere"
        atmosphere_color="rgba(135, 206, 235, 1)"
        atmosphere_halo_color="rgba(255, 255, 255, 1)"
      />

  ## Events

  The sky component pushes only the events its `events` attribute names, none
  without it. With `events={["sky:added", "sky:removed"]}`,
  the LiveView handles them like this:

      def handle_event("sky:added", _params, socket) do
        IO.puts("Sky layer added")
        {:noreply, socket}
      end

      def handle_event("sky:removed", _params, socket) do
        IO.puts("Sky layer removed")
        {:noreply, socket}
      end

  ## Notes

  - Best used with pitched views (pitch: 45-60 degrees)
  - Enhances 3D terrain and building visualizations
  - Sky type can be "atmosphere" or "gradient"
  - Sun position affects atmosphere rendering
  - Automatically responds to camera bearing changes
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(sky:added sky:removed)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a sky layer component.

  It does not work yet: MapLibre refuses the layer it adds, and no sky is
  drawn ([#14](https://github.com/CountlinkX-Solutions/maplibrex/issues/14)).
  See the module documentation.

  ## Attributes

  * `map_id` (required) - ID of the map
  * `type` - Sky type: "atmosphere" or "gradient" (default: "atmosphere")
  * `atmosphere_sun` - Sun position [azimuth, polar] in degrees (default: [0.0, 90.0])
  * `atmosphere_sun_intensity` - Sun intensity (default: 10)
  * `atmosphere_color` - Sky atmosphere color (default: "rgba(135, 206, 235, 1)")
  * `atmosphere_halo_color` - Halo color around sun (default: "rgba(255, 255, 255, 1)")
  * `gradient_center` - Gradient center [azimuth, polar] (default: [0, 0])
  * `gradient_radius` - Gradient radius in degrees (default: 90)
  * `gradient` - Array of gradient colors (default: ["#87CEEB", "#E0F6FF", "#98D3E8"])
  * `events` - #{Events.doc(@events)}

  ## Events

  * `sky:added` - Fired when the component adds its sky layer, with no
    payload keys (`%{}`)
  * `sky:removed` - Fired when the component is removed and removes its sky
    layer, with no payload keys (`%{}`)

  ## Sky Types

  * `atmosphere` - Realistic atmospheric sky with sun simulation
  * `gradient` - Simple gradient sky

  ## Atmosphere Properties

  When using type="atmosphere":
  - `atmosphere_sun`: [azimuth, polar] where azimuth is 0-360 and polar is 0-180
    - [0, 90] = sun directly overhead
    - [0, 0] = sun on horizon to north
    - [180, 0] = sun on horizon to south
  - `atmosphere_sun_intensity`: brightness of sun (typically 5-15)
  - `atmosphere_color`: base sky color
  - `atmosphere_halo_color`: glow around sun

  ## Best Practices

  - Use with pitched views for best effect
  - Combine with terrain for realistic landscapes
  - Adjust sun position to match time of day
  - Use gradient type for simpler, less realistic sky
  """
  attr :map_id, :string, required: true
  attr :type, :string, default: "atmosphere"
  attr :atmosphere_sun, :list, default: [0.0, 90.0]
  attr :atmosphere_sun_intensity, :integer, default: 10
  attr :atmosphere_color, :string, default: "rgba(135, 206, 235, 1)"
  attr :atmosphere_halo_color, :string, default: "rgba(255, 255, 255, 1)"
  attr :gradient_center, :list, default: [0, 0]
  attr :gradient_radius, :integer, default: 90
  attr :gradient, :list, default: ["#87CEEB", "#E0F6FF", "#98D3E8"]
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def sky(assigns) do
    # Validate sky type
    valid_types = ["atmosphere", "gradient"]

    unless assigns.type in valid_types do
      raise ArgumentError,
            "Invalid sky type '#{assigns.type}'. Must be one of: #{Enum.join(valid_types, ", ")}"
    end

    # Build paint configuration based on type
    paint =
      case assigns.type do
        "atmosphere" ->
          %{
            "sky-type" => "atmosphere",
            "sky-atmosphere-sun" => assigns.atmosphere_sun,
            "sky-atmosphere-sun-intensity" => assigns.atmosphere_sun_intensity,
            "sky-atmosphere-color" => assigns.atmosphere_color,
            "sky-atmosphere-halo-color" => assigns.atmosphere_halo_color
          }

        "gradient" ->
          %{
            "sky-type" => "gradient",
            "sky-gradient-center" => assigns.gradient_center,
            "sky-gradient-radius" => assigns.gradient_radius,
            "sky-gradient" => assigns.gradient
          }
      end

    config = %{
      mapId: assigns.map_id,
      paint: paint
    }

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={"sky-#{@map_id}"}
      phx-hook="SkyHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end
end
