defmodule MaplibreX.Components.AttributionControl do
  @moduledoc """
  Attribution control component for MapLibre maps in Phoenix LiveView.

  This component adds an attribution control that displays map attribution information
  in a customizable format.

  ## Examples

  Basic attribution control:

      <.attribution_control
        id="attribution-1"
        map_id="my-map"
        position="bottom-right"
      />

  With compact mode disabled:

      <.attribution_control
        id="attribution-1"
        map_id="my-map"
        position="bottom-left"
        compact={false}
      />

  With custom attribution:

      <.attribution_control
        id="attribution-1"
        map_id="my-map"
        position="bottom-right"
        custom_attribution="© My Company 2024 | Custom Data Provider"
      />

  ## One attribution control per map

  `<.map>` shows MapLibre's attribution control of its own unless its
  `attribution_control` is `false`. This component takes its place for as
  long as it is on the page, so the map shows one attribution control,
  whichever of the two is rendered first; the map's own comes back when the
  component goes, if the map's `attribution_control` is still `true`. There
  is no need to pass `attribution_control={false}` to the map. Of two
  `attribution_control` components on one map, the one mounted first is
  shown, and the other once it goes (the browser console says so).

  ## Notes

  - The attribution control automatically displays attribution from the map style and sources
  - Custom attribution can be added to supplement the automatic attribution
  - In compact mode, the attribution is collapsed to an info icon that expands on hover/click
  - This is a display-only control with no user events

  ## Position

  The control can be positioned in any corner of the map:
  - `"top-left"`
  - `"top-right"`
  - `"bottom-left"`
  - `"bottom-right"` (default)
  """

  use Phoenix.Component

  @valid_positions ~w(top-left top-right bottom-left bottom-right)

  @doc """
  Renders an attribution control component.

  ## Attributes

  After mount, the control follows a change to any of these attributes
  except `id` and `map_id`, which are read when it mounts only; each entry
  says what a change does.

  * `id` (required) - Unique identifier for the control
  * `map_id` (required) - ID of the map to attach to
  * `position` - Position of the control. One of: `#{inspect(@valid_positions)}`. Defaults to `"bottom-right"`.
    A new value moves the control to that corner
  * `compact` - If true, displays attribution in compact mode (collapsed). Defaults to `true`.
    MapLibre reads it only when it creates the control, so a new value
    replaces the control with a new one, in the same place
  * `custom_attribution` - Additional custom attribution text to display (optional).
    A new value replaces the control, as `compact` does

  The control appears once its map is on the page, whether the map is
  rendered before or after it, and comes back on a map rendered again with
  the same id. Several controls in one corner are stacked in the order they
  come in the template, the first nearest the corner, also after one of
  them changes or moves. A map style change leaves the control alone.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :position, :string, default: "bottom-right", values: @valid_positions
  attr :compact, :boolean, default: true
  attr :custom_attribution, :string, default: nil

  def attribution_control(assigns) do
    # Validate position
    unless assigns.position in @valid_positions do
      raise ArgumentError,
            "Invalid position #{inspect(assigns.position)}. Must be one of: #{inspect(@valid_positions)}"
    end

    # Build configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        position: assigns.position,
        compact: assigns.compact,
        customAttribution: assigns.custom_attribution
      }

    assigns = assign(assigns, :config, Jason.encode!(config))

    ~H"""
    <div
      id={@id}
      phx-hook="AttributionControlHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end
end
