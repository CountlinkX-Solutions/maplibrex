defmodule MaplibreX.Components.Marker do
  @moduledoc """
  Marker component for adding markers to MapLibre maps.

  ## Examples

  Basic marker:

      <.marker
        id="marker-1"
        map_id="my-map"
        lng_lat={[-74.5, 40]}
      />

  Styled marker with popup:

      <.marker
        id="marker-nyc"
        map_id="my-map"
        lng_lat={[-74.5, 40]}
        color="red"
        scale={1.2}
        popup_text="New York City - The Big Apple"
      />

  Draggable marker with events:

      <.marker
        id="draggable-marker"
        map_id="my-map"
        lng_lat={@marker_position}
        draggable
        events={["marker:drag_end"]}
      />

      def handle_event("marker:drag_end", %{"markerId" => id, "lngLat" => lngLat}, socket) do
        {:noreply, assign(socket, marker_position: lngLat)}
      end
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(marker:clicked marker:drag_start marker:dragging marker:drag_end)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a marker on the map.

  ## Attributes

  * `id` (required) - Unique identifier for the marker
  * `map_id` (required) - ID of the map to add the marker to
  * `lng_lat` (required) - Marker position as `[longitude, latitude]`
  * `color` - Marker color (hex or named color). Defaults to `"#3FB1CE"`
  * `scale` - Marker scale. Defaults to `1`
  * `rotation` - Marker rotation in degrees. Defaults to `0`
  * `draggable` - Whether the marker can be dragged. Defaults to `false`
  * `anchor` - Marker anchor point. One of: `"center"`, `"top"`, `"bottom"`, `"left"`, `"right"`, etc.
  * `offset` - Pixel offset as `[x, y]`
  * `pitch_alignment` - How marker is aligned to pitch. One of: `"map"`, `"viewport"`, `"auto"`
  * `rotation_alignment` - How marker is aligned to rotation. One of: `"map"`, `"viewport"`, `"auto"`
  * `popup_text` - Text of a popup that a click on the marker opens and
    closes, above the pin. Shown as plain text: HTML in it is not interpreted
  * `popup_html` - HTML of that popup, used when `popup_text` is not given.
    It is inserted as is, so sanitise anything that comes from users. For
    popup content written in HEEx, render a `<.popup>` at the marker's
    position instead
  * `popup_focus_after_open` - Whether that popup moves the keyboard focus
    to its first focusable element (its close button, or a link or button
    in `popup_html`) as it opens, MapLibre's `focusAfterOpen`. Defaults to
    `true`; `false` leaves the focus where it is. A change rebuilds the
    popup, open if it was
  * `events` - #{Events.doc(@events)}

  ## Events

  The marker emits the following events, each with the marker's id as
  `markerId` and its position as `lngLat` (`[longitude, latitude]`):

  * `marker:clicked` - Fired when the marker is clicked
  * `marker:drag_start` - Fired when drag starts (if draggable)
  * `marker:dragging` - Fired while dragging, at most once every 50 ms
  * `marker:drag_end` - Fired when drag ends, always with the final position

  Attributes are reactive: changing `color`, `scale` or `anchor` rebuilds the
  marker in place (position, popup and drag state are kept), and `draggable`,
  `offset`, `rotation`, `pitch_alignment` and `rotation_alignment` update live.
  While the user drags the marker, a rebuild waits until the drag ends and a
  new `lng_lat` is not applied: the drop position arrives with
  `marker:drag_end`.

  The popup follows `popup_text` and `popup_html` too: giving one after mount
  adds the popup, a new value replaces its content (an open popup stays open,
  and the two can be swapped), and `nil` or `""` for both removes it, closing
  it if it is open.

  The marker is added once its map is on the page, so it may be rendered
  before the map, and it comes back on a map rendered again with the same
  id: where it was (where the user dropped it, unless `lng_lat` has changed
  since), with its popup open if it was. A map style change leaves markers
  and their popups alone.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :lng_lat, :list, required: true
  attr :color, :string, default: "#3FB1CE"
  attr :scale, :float, default: 1.0
  attr :rotation, :integer, default: 0
  attr :draggable, :boolean, default: false
  attr :anchor, :string, default: nil
  attr :offset, :list, default: nil
  attr :pitch_alignment, :string, default: "auto"
  attr :rotation_alignment, :string, default: "auto"
  attr :rest, :global

  attr :popup_text, :string, default: nil
  attr :popup_html, :string, default: nil
  attr :popup_focus_after_open, :boolean, default: true
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def marker(assigns) do
    # A popup only for text or HTML that is given and not empty (#36)
    popup_config =
      cond do
        present?(assigns.popup_text) -> popup_config(assigns, :text, assigns.popup_text)
        present?(assigns.popup_html) -> popup_config(assigns, :html, assigns.popup_html)
        true -> nil
      end

    # Build marker configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        lngLat: assigns.lng_lat,
        color: assigns.color,
        scale: assigns.scale,
        rotation: assigns.rotation,
        draggable: assigns.draggable,
        pitchAlignment: assigns.pitch_alignment,
        rotationAlignment: assigns.rotation_alignment
      }
      |> maybe_put(:anchor, assigns.anchor)
      |> maybe_put(:offset, assigns.offset)
      |> maybe_put(:popup, popup_config)

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="MarkerHook"
      data-config={@config}
      style="display: none;"
      {@rest}
    />
    """
  end

  # Private helper to conditionally add keys to a map
  defp maybe_put(map, _key, nil), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)

  defp present?(value), do: value not in [nil, false, ""]

  # The marker's popup, with `content` as its `text` or `html`.
  defp popup_config(assigns, content_key, content) do
    %{
      :id => "#{assigns.id}-popup",
      content_key => content,
      :closeButton => true,
      :closeOnClick => true,
      :focusAfterOpen => assigns.popup_focus_after_open,
      :maxWidth => "240px"
    }
  end
end
