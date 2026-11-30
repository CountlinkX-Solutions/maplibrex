defmodule MaplibreX.Components.Popup do
  @moduledoc """
  Popup component for displaying information on MapLibre maps.

  Popups are independent overlays positioned at specific coordinates. Their
  content is the component's slot: text, HTML, other components, LiveView
  bindings (see Content). For a popup that a click on a marker opens, see
  the `popup_text` and `popup_html` attributes of
  `MaplibreX.Components.Marker.marker/1`.

  ## Examples

  Basic popup with text:

      <.popup
        id="info-popup"
        map_id="my-map"
        lng_lat={[-74.5, 40]}
      >
        <p>New York City</p>
      </.popup>

  Popup with custom styling and options:

      <.popup
        id="styled-popup"
        map_id="my-map"
        lng_lat={[-122.4, 37.8]}
        max_width="300px"
        close_button
        close_on_click
        anchor="bottom"
        class="custom-popup"
      >
        <div>
          <h3>San Francisco</h3>
          <p>The Golden Gate City</p>
        </div>
      </.popup>

  Popup controlled by LiveView state:

      def render(assigns) do
        ~H\"\"\"
        <.map id="my-map" events={["map:clicked"]} class="h-96" />
        <.popup
          id="dynamic-popup"
          map_id="my-map"
          lng_lat={@popup_location}
          open={@show_popup}
        >
          <%= @popup_content %>
        </.popup>
        \"\"\"
      end

      def handle_event("map:clicked", %{"lngLat" => [lng, lat]}, socket) do
        {:noreply,
         assign(socket,
           show_popup: true,
           popup_location: [lng, lat],
           popup_content: "Clicked at coordinates"
         )}
      end
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events
  alias Phoenix.LiveView.JS

  # The events this component can push; `events` takes these names (#45).
  @events ~w(popup:opened popup:closed)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a popup on the map.

  ## Attributes

  * `id` (required) - Unique identifier for the popup
  * `map_id` (required) - ID of the map to add the popup to
  * `lng_lat` - Popup position as `[longitude, latitude]`. If not provided, popup will be created but not displayed until positioned
  * `max_width` - Maximum width of the popup. Defaults to `"240px"`
  * `close_button` - Show close button. Defaults to `true`
  * `close_on_click` - Close popup when clicking on the map. Defaults to `true`
  * `close_on_move` - Close popup when moving the map. Defaults to `false`
  * `anchor` - Popup anchor point. One of: `"center"`, `"top"`, `"bottom"`, `"left"`, `"right"`, `"top-left"`, `"top-right"`, `"bottom-left"`, `"bottom-right"`, `"auto"`. Defaults to `"auto"`, which, like `nil`, lets MapLibre choose the anchor that keeps the popup in view
  * `offset` - Pixel offset as `[x, y]` or single number for all sides
  * `class_name` - CSS class name for the popup container
  * `focus_after_open` - Whether the popup moves the keyboard focus to its
    first focusable element (a link, a button, a field; else the close
    button) as it opens, MapLibre's `focusAfterOpen`. Defaults to `true`.
    `false` leaves the focus where it is: for a popup the server opens
    while the visitor may be typing in a field elsewhere on the page, or
    one a page control opens, whose next Space or Enter should stay with
    that control
  * `open` - Whether the popup should be open. Defaults to `true` when `lng_lat` is provided.
    A popup without a position stays closed even with `open={true}`, and the
    browser console warns; it opens once it gets a position
  * `events` - #{Events.doc(@events)}

  ## Slots

  * `inner_block` (required) - The content to display in the popup (see
    Content)

  ## Content

  The slot is the popup's content, and it exists once in the page: while
  the popup is open, the elements LiveView rendered in the slot are shown
  in the MapLibre popup, moved there rather than copied, and they go back
  into the component's element when it closes. So ids inside are unique, a
  `<label for>` finds its input, and `phx-click`, forms (`phx-change`,
  `phx-submit`), `phx-hook` elements and `Phoenix.LiveView.JS` commands
  aimed at them work, and keep working through re-renders: LiveView patches
  the content where it is, open or closed. An input being typed in keeps
  its focus when the popup re-renders.

      <.popup id="place" map_id="map" lng_lat={@place.lng_lat}>
        <h3>{@place.name}</h3>
        <button id="place-save" phx-click="save" phx-value-id={@place.id}>Save</button>
      </.popup>

  The popup shows it inside the map's element, in MapLibre's
  `.maplibregl-popup-content`, wrapped in a `<maplibrex-popup-body>`
  element and the component's `[data-popup-content]` element, both
  `display: contents`, so the popup lays out the slot's children as its
  own. `Phoenix.LiveViewTest` runs no JavaScript and finds the content where
  the component renders it, so `element/3` and `render_click/1` reach it as
  before.

  In a LiveComponent, a binding without `phx-target` goes to the closest
  component around the element where the popup shows it, inside the map's
  element: give bindings in the popup `phx-target={@myself}` unless the map
  is in the same component.

  ## Events

  The popup emits the following events:

  * `popup:opened` - Fired when the popup is opened
  * `popup:closed` - Fired when the popup is closed

  Both fire whenever the popup opens or closes after mount: by a change to
  `open` or `lng_lat`, by a command, or by the user (the close button, a
  click on the map with `close_on_click`, a map move with `close_on_move`).
  The popup opening as rendered, when it mounts or when its map arrives, a
  rebuild (see below), the popup's removal and its map's removal push
  nothing.

  ## Updates

  Every attribute other than `id` and `map_id` follows its assigns after
  mount:

  * a new `lng_lat` moves the popup, and new slot content replaces its
    content; `max_width` and `offset` change in place (an `offset` no longer
    given goes back to none);
  * `anchor`, `close_button`, `close_on_click`, `close_on_move`,
    `class_name` and `focus_after_open` are read by MapLibre only when a
    popup is created or opened, so a change to one of them replaces the
    popup with a new one, with the same content and position, open if the
    old one was;
  * the open state is applied when `open` or `lng_lat` changes: the popup
    opens if `open` is not `false` and it has a position, and closes
    otherwise. A popup the user closed stays closed through re-renders that
    change neither, and a new `lng_lat` with `open` still `true` opens it
    there. Its position is the last `lng_lat`, or the last one a command
    gave it; a `lng_lat` no longer given takes it away.

  The popup waits for its map, so it may be rendered before the map. On a
  map rendered again with the same id, it opens again if it was open when
  the old map went, with its content. A map style change leaves it alone.

  ## JavaScript Commands

  These functions return `Phoenix.LiveView.JS` commands that act on the
  popup in the browser, with no round trip to the server, like the map's
  `MaplibreX.Components.Map.fly_to/4`. Use them in `phx-click` and the other
  bindings:

      # Open popup at specific location
      MaplibreX.Components.Popup.open("popup-id", [-74.5, 40])

      # Close popup
      MaplibreX.Components.Popup.close("popup-id")

      # Toggle popup
      MaplibreX.Components.Popup.toggle("popup-id")

      # Move popup without opening it
      MaplibreX.Components.Popup.set_location("popup-id", [-74.5, 40])

  Each one dispatches a DOM event to the popup's element, which its hook
  handles: `maplibrex:popup_open`, `maplibrex:popup_close`,
  `maplibrex:popup_toggle` or `maplibrex:popup_set_location`, with the
  payload of the server command of the same name below as its `detail`. Your
  own JavaScript can dispatch them too.

  From the server, push the same commands with `Phoenix.LiveView.push_event/3`:
  `popup:open` (`popup_id`, optional `lng_lat`), `popup:close`,
  `popup:toggle` (`popup_id`) and `popup:set_location` (`popup_id`,
  `lng_lat`).

  A popup that has no position (no `lng_lat`, and none given by `open/2` or
  `set_location/2`) cannot open: `toggle/1`, or `popup:open` without
  `lng_lat`, leaves it closed and pushes nothing, and the browser console
  warns, naming the popup.

  What a command does, from either side, holds until a re-render changes
  `open` or `lng_lat` (see Updates). The content follows the slot: to change
  it, change the assigns the slot renders.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :lng_lat, :list, default: nil
  attr :max_width, :string, default: "240px"
  attr :close_button, :boolean, default: true
  attr :close_on_click, :boolean, default: true
  attr :close_on_move, :boolean, default: false
  attr :anchor, :string, default: "auto"
  attr :offset, :any, default: nil
  attr :class_name, :string, default: nil
  attr :focus_after_open, :boolean, default: true
  attr :open, :boolean, default: nil
  attr :rest, :global
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  slot :inner_block, required: true

  def popup(assigns) do
    # Determine if popup should be open by default
    open =
      cond do
        assigns.open != nil -> assigns.open
        assigns.lng_lat != nil -> true
        true -> false
      end

    # Build popup configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        maxWidth: assigns.max_width,
        closeButton: assigns.close_button,
        closeOnClick: assigns.close_on_click,
        closeOnMove: assigns.close_on_move,
        focusAfterOpen: assigns.focus_after_open,
        anchor: assigns.anchor,
        open: open
      }
      |> maybe_put(:lngLat, assigns.lng_lat)
      |> maybe_put(:offset, assigns.offset)
      |> maybe_put(:className, assigns.class_name)

    assigns =
      assigns
      |> assign(:config, Jason.encode!(Events.put(config, assigns, @events)))
      |> assign(:open, open)

    ~H"""
    <div
      id={@id}
      phx-hook="PopupHook"
      data-config={@config}
      style="display: none;"
      {@rest}
    >
      <div id={"#{@id}-content"} data-popup-content style="display: contents;">
        <%= render_slot(@inner_block) %>
      </div>
    </div>
    """
  end

  # Private helper to conditionally add keys to a map
  defp maybe_put(map, _key, nil), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)

  @doc """
  Opens a popup at the specified coordinates, in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.Popup.open("my-popup", [-74.5, 40])}>
        Show Popup
      </button>
  """
  @spec open(String.t(), [number()]) :: JS.t()
  def open(popup_id, lng_lat) when is_list(lng_lat) do
    command(popup_id, "open", %{lng_lat: lng_lat})
  end

  @doc """
  Closes a popup, in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.Popup.close("my-popup")}>
        Hide Popup
      </button>
  """
  @spec close(String.t()) :: JS.t()
  def close(popup_id) do
    command(popup_id, "close", %{})
  end

  @doc """
  Toggles a popup's visibility, in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.Popup.toggle("my-popup")}>
        Toggle Popup
      </button>
  """
  @spec toggle(String.t()) :: JS.t()
  def toggle(popup_id) do
    command(popup_id, "toggle", %{})
  end

  @doc """
  Sets the popup location without opening it, in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.Popup.set_location("my-popup", [-74.5, 40])}>
        Move Popup
      </button>
  """
  @spec set_location(String.t(), [number()]) :: JS.t()
  def set_location(popup_id, lng_lat) when is_list(lng_lat) do
    command(popup_id, "set_location", %{lng_lat: lng_lat})
  end

  # The DOM event the popup's hook takes for `name`, dispatched to its
  # element with the payload of the `popup:<name>` server command (#22).
  defp command(popup_id, name, payload) do
    JS.dispatch("maplibrex:popup_#{name}",
      to: "##{popup_id}",
      detail: Map.put(payload, :popup_id, popup_id)
    )
  end
end
