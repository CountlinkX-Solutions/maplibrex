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

  ## Moving over a time

  A marker given `transition` moves to a new `lng_lat` over that many
  milliseconds instead of jumping there, and turns to a new `rotation` the
  short way (from 350° to 10° it turns through 0°) over the same time. For
  a live fleet whose vehicles report their position every few seconds,
  make `transition` the reporting interval: each marker reaches a report as
  the next one arrives, so it keeps moving, one report behind its vehicle.

      <.marker
        :for={v <- @vehicles}
        id={"vehicle-\#{v.id}"}
        map_id="my-map"
        lng_lat={v.lng_lat}
        rotation={v.heading}
        transition={5_000}
        transition_max_distance={2_000}
      >
        <img src="/images/truck.svg" alt={v.name} width="32" height="32" />
      </.marker>

  * The path is a straight line on the map between two reports, at a
    steady speed, the short way round across the antimeridian: the browser
    knows only the positions it is given, so a vehicle that turns a corner
    between two reports cuts it. Following the road is map matching, which
    is the server's work: send the matched positions.
  * A position that arrives during a move starts a new move from where the
    marker is then: no jump, and no waiting for the move in progress.
  * A move longer than `transition_max_distance` metres on the ground is a
    jump, so that a vehicle that reappears far away, after a tunnel or a
    lost signal, does not fly across the map. Without it, every move is
    animated.
  * For visitors who ask their system for less motion
    (`prefers-reduced-motion: reduce`), markers jump, as without
    `transition`. A change to that setting applies while the page is open:
    turning it on ends the moves in progress at their positions.
  * The first position of a marker, and its position on a map rendered
    again with the same id, are set at once. A map style change does not
    interrupt a move.
  * The marker is not rebuilt to move: its popup moves with it, and a
    marker with content moves as the pin does.
  * A drag by the user stops a move. A `lng_lat` that arrives during the
    drag is not applied, as without `transition`; the next one moves the
    marker from where it was dropped.
  * The moves run on the browser's animation frames, one loop for all the
    markers of the page, and nothing runs while no marker moves. A hidden
    tab draws no frames; once it is shown again, each marker is where the
    time elapsed puts it.

  The [Tracking a fleet](fleet-tracking.md) guide puts moving markers in a
  complete LiveView, with following and trails.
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
  * `rotation` - Marker rotation in degrees, clockwise. Defaults to `0`.
    With `transition`, a new rotation turns the short way over that time
  * `transition` - How long the marker takes to move to a new `lng_lat`,
    in milliseconds: instead of jumping, it goes from where it is drawn to
    the new position in a straight line, and turns to a new `rotation`
    the short way, over that time (see Moving over a time in the module
    docs). `nil` (the default) or `0` jumps, as before. Anything but a
    non-negative integer raises an `ArgumentError`
  * `transition_max_distance` - The longest move, in metres on the ground:
    a marker sent further than this jumps there, so that a vehicle that
    reappears far away does not fly across the map. `nil` (the default)
    for no limit. Anything but a positive number raises an `ArgumentError`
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
  content follows its assigns without a rebuild. A new `lng_lat` or
  `rotation` applies at once, or over `transition`; a rebuild during a
  move goes on with it, from where the marker was.
  While the user drags the marker, a rebuild waits until the drag ends and a
  new `lng_lat` is not applied: the drop position arrives with
  `marker:drag_end`. A drag stops a move in progress, and the marker turns
  at once to its `rotation`.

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

  attr :transition, :integer,
    default: nil,
    doc: "how long a move to a new lng_lat or rotation takes, in milliseconds; nil or 0 jumps"

  attr :transition_max_distance, :any,
    default: nil,
    doc: "the longest move, in metres on the ground: a longer one jumps; nil for no limit"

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
      |> maybe_put(:transition, transition!(assigns))
      |> maybe_put(:transitionMaxDistance, transition_max_distance!(assigns))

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

  # `transition` (#136): how long a move takes, in milliseconds, a
  # non-negative integer; nil for none. `attr` checks the type of a literal
  # only.
  defp transition!(%{transition: nil}), do: nil
  defp transition!(%{transition: ms}) when is_integer(ms) and ms >= 0, do: ms

  defp transition!(assigns) do
    raise ArgumentError,
          ~s(<.marker id="#{assigns[:id]}">: transition must be a non-negative integer of milliseconds, ) <>
            "or nil, got: #{inspect(assigns.transition)}"
  end

  # `transition_max_distance` (#136): the longest move, in metres on the
  # ground, a positive number; nil for no limit.
  defp transition_max_distance!(%{transition_max_distance: nil}), do: nil

  defp transition_max_distance!(%{transition_max_distance: metres})
       when is_number(metres) and metres > 0,
       do: metres

  defp transition_max_distance!(assigns) do
    raise ArgumentError,
          ~s(<.marker id="#{assigns[:id]}">: transition_max_distance must be a positive number of metres, ) <>
            "or nil, got: #{inspect(assigns.transition_max_distance)}"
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
