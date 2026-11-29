defmodule MaplibreX.Components.ControlButton do
  @moduledoc """
  Reusable button control for MapLibre maps.

  This component provides a standardized button control with optional icons,
  tooltips, and active state styling. It can display either a text icon name
  or custom HTML/SVG content via slot.

  ## Examples

  Button with text icon:

      <.control_button
        id="layers-btn"
        map_id="my-map"
        icon="layers"
        tooltip="Toggle Layers"
        phx-click="toggle_layers"
      />

  Button with custom SVG icon:

      <.control_button
        id="custom-btn"
        map_id="my-map"
        tooltip="Custom Action"
        phx-click="custom_action"
      >
        <svg width="20" height="20" viewBox="0 0 20 20">
          <path d="M10 0 L20 10 L10 20 L0 10 Z" fill="currentColor"/>
        </svg>
      </.control_button>

  Button with active state:

      <.control_button
        id="filter-btn"
        map_id="my-map"
        icon="filter"
        tooltip="Filter"
        active={@filter_active}
        phx-click="toggle_filter"
      />

  Multiple buttons at different positions:

      def render(assigns) do
        ~H\"\"\"
        <.map id="my-map" center={[-74.5, 40]} zoom={9} style={@style} class="h-96" />

        <.control_button
          id="zoom-in"
          map_id="my-map"
          position="top-right"
          icon="+"
          tooltip="Zoom In"
          phx-click="zoom_in"
        />

        <.control_button
          id="zoom-out"
          map_id="my-map"
          position="top-right"
          icon="-"
          tooltip="Zoom Out"
          phx-click="zoom_out"
        />

        <.control_button
          id="my-location"
          map_id="my-map"
          position="bottom-right"
          icon="📍"
          tooltip="My Location"
          phx-click="go_to_location"
        />
        \"\"\"
      end

  Button with Heroicons (if using heroicons library):

      <.control_button
        id="settings"
        map_id="my-map"
        tooltip="Settings"
        phx-click="open_settings"
      >
        <.icon name="hero-cog" class="w-5 h-5" />
      </.control_button>
  """

  use Phoenix.Component

  @valid_positions ~w(top-left top-right bottom-left bottom-right)

  @doc """
  Renders a button control on the map.

  ## Attributes

  After mount, the button follows a change to any of these attributes
  except `id` and `map_id`, which are read when it mounts only; each entry
  says what a change does.

  * `id` (required) - Unique identifier for the control button
  * `map_id` (required) - ID of the map to add the control to
  * `position` - Control position: `"top-left"`, `"top-right"`, `"bottom-left"`, `"bottom-right"`. Defaults to `"top-right"`.
    A new value moves the button to that corner
  * `icon` - Text icon or emoji to display (if no slot provided). A new
    value, or new slot content, is shown at once
  * `tooltip` - Tooltip text shown on hover, also the button's accessible
    name. A new value applies at once
  * `active` - Whether the button is in active state, for a button that
    toggles something. Given (`true` or `false`), it makes the button a
    toggle button: the `<button>` has `aria-pressed="true"` or
    `aria-pressed="false"`, as `terrain_control`'s has. Left out (or `nil`),
    the button is not a toggle and has no `aria-pressed`; it looks inactive.
    An active button gets the `maplibregl-ctrl-active` class, which `maplibrex.css`
    gives a tinted background, kept while the button is hovered or pressed
    (`--maplibrex-control-active-background` sets it, and
    `--maplibrex-control-active-hover-background` its hover shade). A new
    value applies at once
  * `class` - Additional CSS classes to apply to the button. A new value
    applies at once

  The `phx-*` event bindings given to the component (`phx-click`,
  `phx-value-*`, `phx-target`, ...) apply to the button, and follow the
  component's attributes too.

  The button appears once its map is on the page, whether the map is
  rendered before or after it, and comes back on a map rendered again with
  the same id. Several controls in one corner are stacked in the order they
  come in the template, the first nearest the corner, also after one of
  them changes or moves. A map style change leaves the button alone.

  ## Slots

  * `inner_block` - Custom HTML/SVG icon content (alternative to `icon` attribute)

  ## Events

  This component does not emit custom events. Use standard Phoenix event bindings
  (`phx-click`, etc.) on the component itself.

  ## In a control group

  A button placed inside a `MaplibreX.Components.ControlGroup` (or a
  `MaplibreX.Components.Control`) is shown inside that group, in the order of
  the template, instead of as a control of its own; it moves with the group,
  and follows its attributes and bindings as on its own. Its `position` does
  not count there. Whether a button is in a group is read at mount.

  ## Notes

  - Either `icon` attribute OR slot content should be provided (not both)
  - If both are provided, slot content takes precedence
  - The button integrates with MapLibre's control system
  - Active state adds visual styling to indicate button state, and
    `aria-pressed` for assistive technology
  - Compatible with any icon library (Heroicons, FontAwesome, etc.)
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :position, :string, default: "top-right"
  attr :icon, :string, default: nil
  attr :tooltip, :string, default: nil
  # nil, not false: a button given no `active` is not a toggle.
  attr :active, :boolean, default: nil
  attr :class, :string, default: ""
  attr :rest, :global

  slot :inner_block

  def control_button(assigns) do
    # Validate position
    unless assigns.position in @valid_positions do
      raise ArgumentError,
            "Invalid position: #{assigns.position}. Must be one of: #{Enum.join(@valid_positions, ", ")}"
    end

    # Warn if neither icon nor slot provided
    has_icon = !is_nil(assigns.icon) && assigns.icon != ""
    has_slot = assigns[:inner_block] not in [nil, []]

    if !has_icon && !has_slot do
      IO.warn(
        "ControlButton #{assigns.id} has neither icon attribute nor slot content. " <>
          "The button will be empty. Consider providing an icon or custom content."
      )
    end

    # Build configuration
    config = %{
      id: assigns.id,
      mapId: assigns.map_id,
      position: assigns.position,
      tooltip: assigns.tooltip,
      active: assigns.active == true,
      hasSlot: has_slot,
      icon: assigns.icon
    }

    assigns =
      assigns
      |> assign(:config, Jason.encode!(config))
      |> assign(:pressed, if(is_boolean(assigns.active), do: to_string(assigns.active)))

    ~H"""
    <div
      id={@id}
      phx-hook="ControlButtonHook"
      class="maplibrex-control-button"
      data-config={@config}
      style="display: none;"
      {@rest}
    >
      <button
        id={"#{@id}-button"}
        type="button"
        class={"maplibregl-ctrl-icon #{@class}"}
        title={@tooltip}
        aria-label={@tooltip}
        aria-pressed={@pressed}
      >
        <%= if @inner_block != nil && length(@inner_block) > 0 do %>
          <%= render_slot(@inner_block) %>
        <% else %>
          <%= @icon %>
        <% end %>
      </button>
    </div>
    """
  end
end
