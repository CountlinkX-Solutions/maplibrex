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

  Marker drawn as its own content, turned to a heading:

      <.marker
        :for={v <- @vehicles}
        id={"vehicle-\#{v.id}"}
        map_id="my-map"
        lng_lat={v.lng_lat}
        rotation={v.heading}
      >
        <img src="/images/truck.svg" alt={v.name} width="32" height="32" />
      </.marker>

  ## Content

  A marker with a slot is drawn as the slot's content instead of MapLibre's
  default pin: any HEEx, such as an `<img>`, an inline `<svg>`, or elements
  styled and animated with CSS classes. Without a slot it is the default
  pin, drawn from `color` and `scale`, as before.

  The content is the slot's own elements, shown on the map, not a copy:
  they exist once in the page, and LiveView patches them where they are, so
  a class or a child that changes with an assign shows at once, without the
  marker being rebuilt. They stay on the map as the marker moves, through a
  map style change and a rebuild for a new `anchor`, and come back on a map
  rendered again with the same id.

  The attributes apply to content as follows:

  * `color` and `scale` draw the default pin, so a marker with content
    ignores them, and a change to them does not rebuild it: give the content
    its size and colours with CSS;
  * MapLibre centres the content on `lng_lat`; `anchor` and `offset` place
    it otherwise, `rotation` turns all of it, and `pitch_alignment` and
    `rotation_alignment` apply to it as to the pin;
  * with `draggable`, any part of the content drags the marker;
  * a click anywhere on the content pushes `marker:clicked` and opens or
    closes the popup of `popup_text` or `popup_html`. MapLibre puts that
    popup's tip at the marker's position, moved by `offset`, so the popup
    covers part of the content, where on the default pin it opens above
    the pin. `popup_offset` moves it off the content: `popup_offset={18}`
    puts its tip 18 pixels from the position, above it when the popup opens
    above, so content 32 pixels tall, centred there, stays clear of it.

  A click on the content stays with the marker, as one on the pin does: it
  reaches neither the map nor LiveView bindings such as `phx-click` on
  elements in the content. Handle `marker:clicked` instead.

  On the page, MapLibre positions an element of its own, with the class
  `maplibregl-marker`; in it, the content is wrapped in a
  `<maplibrex-marker-body>` element and the component's
  `[data-marker-content]` element, both `display: contents`, so the
  content's elements are laid out as the marker's own. While the marker is
  on the map, a `<maplibrex-marker-placeholder>` takes the content's place
  in the component's element. The content comes back into that element for
  each re-render, so with a slot the element is hidden without
  `display: none` (zero size, clipped and `visibility: hidden`), which keeps
  CSS animations in the content running through re-renders in browsers
  with `Node.moveBefore`; in the others, an animation starts over each time
  LiveView re-renders the marker. `Phoenix.LiveViewTest` runs no JavaScript
  and finds the content where the component renders it.

  Each marker with content is a few elements on the page, which suits tens
  or a few hundred markers. For thousands of points, draw them with a layer,
  such as a `MaplibreX.Components.CircleLayer`.

  ### A pulsing marker, with CSS only

  A dot with a ring that grows and fades, for a live position or an alert.
  For visitors who ask their system for less motion, the ring stays still.
  The CSS goes in the application's stylesheet:

  ```css
  .pulse {
    position: relative;
    width: 14px;
    height: 14px;
  }

  .pulse-dot,
  .pulse-ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: #ef4444;
  }

  .pulse-ring {
    animation: pulse 1.5s ease-out infinite;
  }

  @keyframes pulse {
    from { transform: scale(1); opacity: 0.6; }
    to { transform: scale(3); opacity: 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    .pulse-ring {
      animation: none;
      transform: scale(2);
      opacity: 0.3;
    }
  }
  ```

      <.marker :for={v <- @vehicles} id={"vehicle-\#{v.id}"} map_id="my-map" lng_lat={v.lng_lat}>
        <div class="pulse">
          <div :if={v.alert} class="pulse-ring"></div>
          <div class="pulse-dot"></div>
        </div>
      </.marker>

  The ring comes and goes with `v.alert`, and the marker stays as it is.
  With Tailwind, `motion-safe:animate-ping` on the ring animates it only
  for visitors who have not asked for less motion.
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(marker:clicked marker:drag_start marker:dragging marker:drag_end)

  @doc false
  def __events__, do: @events

  # How the component's element is hidden: without a slot, and with one,
  # where the content must stay rendered while it is in the element (#122).
  @hidden "display: none;"
  @hidden_laid_out "position: absolute; width: 0; height: 0; overflow: hidden; visibility: hidden;"

  @doc """
  Renders a marker on the map.

  ## Attributes

  * `id` (required) - Unique identifier for the marker
  * `map_id` (required) - ID of the map to add the marker to
  * `lng_lat` (required) - Marker position as `[longitude, latitude]`
  * `color` - Color of the default pin (hex or named color). Defaults to
    `"#3FB1CE"`. A marker with a slot ignores it
  * `scale` - Scale of the default pin. Defaults to `1`. A marker with a
    slot ignores it
  * `rotation` - Marker rotation in degrees. Defaults to `0`
  * `draggable` - Whether the marker can be dragged. Defaults to `false`
  * `anchor` - Marker anchor point. One of: `"center"`, `"top"`, `"bottom"`, `"left"`, `"right"`, etc.
  * `offset` - Pixel offset as `[x, y]`
  * `pitch_alignment` - How marker is aligned to pitch. One of: `"map"`, `"viewport"`, `"auto"`
  * `rotation_alignment` - How marker is aligned to rotation. One of: `"map"`, `"viewport"`, `"auto"`
  * `popup_text` - Text of a popup that a click on the marker opens and
    closes, above the pin (at the position of a marker with a slot; see
    Content in the module docs). Shown as plain text: HTML in it is not
    interpreted
  * `popup_html` - HTML of that popup, used when `popup_text` is not given.
    It is inserted as is, so sanitise anything that comes from users. For
    popup content written in HEEx, render a `<.popup>` at the marker's
    position instead
  * `popup_focus_after_open` - Whether that popup moves the keyboard focus
    to its first focusable element (its close button, or a link or button
    in `popup_html`) as it opens, MapLibre's `focusAfterOpen`. Defaults to
    `true`; `false` leaves the focus where it is. A change rebuilds the
    popup, open if it was
  * `popup_offset` - How far from the marker's position that popup's tip
    sits, in pixels, as MapLibre's Popup `offset` takes it: a number, the
    distance in the direction the popup opens; a point `[x, y]`; or a map
    of anchor to point, such as `%{"bottom" => [0, -24], "top" => [0, 24]}`
    (string keys, or atoms like `:top_left`), for each side the popup may
    open on. Without it (or `nil`), MapLibre places the popup as before:
    above the default pin, or at the marker's position for content (see
    Content in the module docs). A change rebuilds the popup, open if it
    was; the marker stays. Anything else raises an `ArgumentError`
  * `events` - #{Events.doc(@events)}

  ## Slots

  * `inner_block` - The marker's content, drawn instead of MapLibre's
    default pin: any HEEx, which LiveView keeps patching on the map (see
    Content in the module docs). Without it, the marker is the default pin

  ## Events

  The marker emits the following events, each with the marker's id as
  `markerId` and its position as `lngLat` (`[longitude, latitude]`):

  * `marker:clicked` - Fired when the marker is clicked
  * `marker:drag_start` - Fired when drag starts (if draggable)
  * `marker:dragging` - Fired while dragging, at most once every 50 ms
  * `marker:drag_end` - Fired when drag ends, always with the final position

  Attributes are reactive: changing `anchor`, or `color` or `scale` of a
  marker without a slot, rebuilds the marker in place (position, popup,
  content and drag state are kept), and `draggable`, `offset`, `rotation`,
  `pitch_alignment` and `rotation_alignment` update live. The slot's
  content follows its assigns without a rebuild.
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
  since), with its popup open if it was, and its content. A map style
  change leaves markers, their content and their popups alone.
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

  attr :popup_offset, :any,
    default: nil,
    doc:
      "the offset of the popup's tip from the marker's position: a number, [x, y], or a map of anchor to [x, y]"

  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  slot :inner_block

  def marker(assigns) do
    popup_offset = popup_offset!(assigns)

    # A popup only for text or HTML that is given and not empty (#36)
    popup_config =
      cond do
        present?(assigns.popup_text) -> popup_config(assigns, :text, assigns.popup_text)
        present?(assigns.popup_html) -> popup_config(assigns, :html, assigns.popup_html)
        true -> nil
      end

    # An `offset` key only for an offset that is given: MapLibre gives a
    # popup without one the marker's own offset, and one with an undefined
    # offset covers the pin (#35).
    popup_config = popup_config && maybe_put(popup_config, :offset, popup_offset)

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

    assigns =
      assigns
      |> assign(:config, Jason.encode!(Events.put(config, assigns, @events)))
      |> assign(:hidden, if(assigns.inner_block == [], do: @hidden, else: @hidden_laid_out))

    ~H"""
    <%!--
      The slot, when given, is what MarkerHook draws as the marker, in place
      of the default pin (#122); see core/slot-content.ts. The hook brings it
      back into this element for every patch, so with a slot the element is
      hidden but laid out: an element moved into a `display: none` one loses
      its CSS animations, even with `moveBefore`. Without a slot the element
      is empty and `display: none`, as before.
    --%>
    <div
      id={@id}
      phx-hook="MarkerHook"
      data-config={@config}
      style={@hidden}
      {@rest}
    ><div :if={@inner_block != []} id={"#{@id}-content"} data-marker-content style="display: contents;"><%= render_slot(@inner_block) %></div></div>
    """
  end

  # Private helper to conditionally add keys to a map
  defp maybe_put(map, _key, nil), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)

  defp present?(value), do: value not in [nil, false, ""]

  # The anchors MapLibre's Popup `offset` takes a point for.
  @popup_anchors ~w(center top bottom left right top-left top-right bottom-left bottom-right)

  # `popup_offset` as MapLibre's Popup takes it (#125): a number, a point, or
  # a map of anchor to point, its anchors as strings (`:top_left` is
  # "top-left"); nil for none.
  defp popup_offset!(%{popup_offset: nil}), do: nil
  defp popup_offset!(%{popup_offset: offset}) when is_number(offset), do: offset

  defp popup_offset!(%{popup_offset: [x, y] = point}) when is_number(x) and is_number(y),
    do: point

  defp popup_offset!(%{popup_offset: offsets} = assigns)
       when is_map(offsets) and map_size(offsets) > 0 do
    Map.new(offsets, fn {anchor, point} ->
      name = anchor |> to_string() |> String.replace("_", "-")

      case point do
        [x, y] when name in @popup_anchors and is_number(x) and is_number(y) -> {name, point}
        _ -> raise_popup_offset!(assigns)
      end
    end)
  end

  defp popup_offset!(assigns), do: raise_popup_offset!(assigns)

  defp raise_popup_offset!(assigns) do
    raise ArgumentError,
          ~s(<.marker id="#{assigns[:id]}">: popup_offset must be a number, a point [x, y], ) <>
            "or a map of anchor (#{Enum.join(@popup_anchors, ", ")}) to [x, y], " <>
            "got: #{inspect(assigns.popup_offset)}"
  end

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
