defmodule MaplibreX.Components.TerrainControl do
  @moduledoc """
  Terrain Control component for toggling 3D terrain on/off in MapLibre maps.

  This component provides a UI control button that allows users to easily
  enable or disable 3D terrain visualization. It requires a RasterDEMSource
  to be configured on the map.

  Switched on, at mount or later, the terrain goes on as soon as the map's
  style and the DEM source can take it, whatever the order of the components
  in the template, and comes back after a map style change (it goes off
  just before the change, as with `MaplibreX.Components.Terrain`, so that
  MapLibre can diff the new style in). Switched off, or with the control
  removed, the terrain it turned on goes off.

  ## With a `<.terrain>` on the same map

  While a terrain control is on a map, it decides that map's terrain: on,
  with its `terrain_source_id` and `exaggeration`, or off. A
  `MaplibreX.Components.Terrain` on the same map stands by meanwhile (its
  terrain goes off, even while the control is off), and its terrain comes
  back when the last terrain control leaves the map. Give the control
  `enabled={true}` to start with the terrain on.

  ## Examples

  Basic terrain control with Mapbox terrain:

      <.raster_dem_source
        id="mapbox-dem"
        map_id="my-map"
        url="mapbox://mapbox.terrain-rgb"
        tile_size={512}
      />

      <.terrain_control
        id="terrain-toggle"
        map_id="my-map"
        position="top-right"
        terrain_source_id="mapbox-dem"
        exaggeration={1.5}
      />

  Custom styling:

      <.terrain_control
        id="terrain-toggle"
        map_id="my-map"
        position="bottom-left"
        terrain_source_id="mapbox-dem"
        exaggeration={2.0}
        enabled={true}
      />

  ## Events

  The terrain control pushes only the events its `events` attribute names, none
  without it. With `events={["terrain_control:toggled"]}`,
  the LiveView handles them like this:

      def handle_event("terrain_control:toggled", %{"enabled" => enabled}, socket) do
        IO.inspect(enabled, label: "Terrain toggled")
        {:noreply, socket}
      end

  ## Notes

  - Requires a RasterDEMSource on the map; the source can come before or
    after the control
  - Shows a 3D/terrain icon button, pressed (`aria-pressed`) while the
    terrain is switched on
  - Toggles between enabled/disabled states
  - Can be positioned like other map controls
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(terrain_control:toggled terrain_control:error)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a terrain control component.

  ## Attributes

  After mount, the control follows a change to any of these attributes
  except `id` and `map_id`, which are read when it mounts only; each entry
  says what a change does.

  * `id` (required) - Unique identifier for the control
  * `map_id` (required) - ID of the map
  * `position` - Position on map: "top-left", "top-right", "bottom-left", "bottom-right" (default: "top-right").
    A new value moves the control to that corner, terrain state and all
  * `terrain_source_id` (required) - ID of the RasterDEMSource to use. A new
    value applies to the terrain at once while it is on
  * `exaggeration` - Terrain exaggeration factor when enabled (default: 1.5).
    A new value applies as `terrain_source_id` does
  * `enabled` - Initial terrain state (default: false). A new value after
    mount switches the terrain on or off, as a click on the button does but
    with no `terrain_control:toggled`; a render that leaves it as it was
    keeps the state the user chose
  * `events` - #{Events.doc(@events)}

  The control appears once its map is on the page, whether the map is
  rendered before or after it, and comes back on a map rendered again with
  the same id. Several controls in one corner are stacked in the order they
  come in the template, the first nearest the corner, also after one of
  them changes or moves. A map style change leaves the control alone.

  ## Events

  * `terrain_control:toggled` - Fired when the user switches the terrain on
    or off with the button, once the terrain is on (or off): with `enabled`,
    `source_id` and `exaggeration`. A terrain waiting for its DEM source is
    not on yet. A change MapLibre refuses fires no `toggled`, and neither
    does a change of `enabled` from the LiveView
  * `terrain_control:error` - Fired when MapLibre refuses to set or remove the
    terrain, with `error`; a terrain that cannot be set leaves the control off

  ## Styling

  The control uses standard MapLibre control styling and can be customized
  with CSS targeting the `.maplibregl-ctrl-terrain` class.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :position, :string, default: "top-right"
  attr :terrain_source_id, :string, required: true
  attr :exaggeration, :float, default: 1.5
  attr :enabled, :boolean, default: false
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def terrain_control(assigns) do
    # Validate position
    valid_positions = ["top-left", "top-right", "bottom-left", "bottom-right"]

    unless assigns.position in valid_positions do
      raise ArgumentError,
            "Invalid position '#{assigns.position}'. Must be one of: #{Enum.join(valid_positions, ", ")}"
    end

    # Validate exaggeration
    if assigns.exaggeration < 0 do
      raise ArgumentError, "Terrain exaggeration must be >= 0"
    end

    # Build configuration
    config = %{
      id: assigns.id,
      mapId: assigns.map_id,
      position: assigns.position,
      terrainSourceId: assigns.terrain_source_id,
      exaggeration: assigns.exaggeration,
      enabled: assigns.enabled
    }

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="TerrainControlHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end
end
