defmodule MaplibreX.Components.Map do
  @moduledoc """
  Map component for rendering MapLibre GL JS maps in Phoenix LiveView.

  ## Examples

  Basic map:

      <.map
        id="my-map"
        center={[-74.5, 40]}
        zoom={9}
        style="https://demotiles.maplibre.org/style.json"
        class="h-96"
      />

  Map with all options:

      <.map
        id="detailed-map"
        center={[-74.5, 40]}
        zoom={9}
        style="https://demotiles.maplibre.org/style.json"
        min_zoom={5}
        max_zoom={15}
        bearing={0}
        pitch={0}
        interactive={true}
        attribution_control={true}
        class="h-screen w-full"
      />

  Map with event handling:

      def render(assigns) do
        ~H\"\"\"
        <.map
          id="interactive-map"
          center={@center}
          zoom={@zoom}
          style={@map_style}
          phx-click="map_clicked"
          class="h-96"
        />
        \"\"\"
      end

      def handle_event("map:clicked", %{"lngLat" => lngLat}, socket) do
        IO.inspect(lngLat, label: "Map clicked at")
        {:noreply, socket}
      end

      def handle_event("map:moved", %{"center" => center, "zoom" => zoom}, socket) do
        {:noreply, assign(socket, center: center, zoom: zoom)}
      end

      # Without an `events` list, the components push every event they emit
      # (`map:loaded`, for example); ignore the ones you do not use, or pass
      # `events={["map:moved", "map:clicked"]}` to push only those.
      def handle_event(_event, _params, socket), do: {:noreply, socket}

  ## Nesting components

  Components can be nested in the map. They behave exactly as they do when
  rendered right after it:

      <.map id="my-map" center={@center} zoom={@zoom} class="h-96">
        <.vector_tile_source id="places" map_id="my-map" url={@tiles_url} />
        <.circle_layer
          :if={@show_places}
          id="places-points"
          map_id="my-map"
          source_id="places"
          source_layer="place"
          paint={@places_paint}
        />
        <.marker :for={pin <- @pins} id={pin.id} map_id="my-map" lng_lat={pin.coords} />
      </.map>

  Every nested component still names its map with `map_id`.

  The slot is rendered right after the map element, as its sibling, not
  inside it. The map element is `phx-update="ignore"`, because MapLibre owns
  its DOM, so LiveView never patches anything inside it; next to it, nested
  components follow their assigns and mount and unmount with `:if` and `:for`
  like any other component.

  Visible slot content is therefore laid out after the map, not on top of it,
  and is not part of the map in fullscreen. To show your own content on the
  map, use the `control`, `control_button` and `control_group` components:
  MapLibre places them in its control corners, inside the map. Or position it
  yourself in a wrapper of your own (give the wrapper's id to
  `fullscreen_control` as `container_id` to take it into fullscreen):

      <div class="relative">
        <.map id="my-map" class="h-96" />
        <div class="absolute bottom-8 left-2 rounded bg-white p-2 shadow">Legend</div>
      </div>
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events
  alias Phoenix.LiveView.JS

  @type center :: {float(), float()} | list(float())
  @type bounds :: {center(), center()} | list(center())

  @doc """
  Renders a MapLibre GL JS map component.

  ## Attributes

  After mount, the map follows a change to any of these attributes except
  `id` and `class`; each entry says what a change does. A value that did not
  change between two renders is never re-applied.

  * `id` (required) - Unique identifier for the map
  * `center` - Map center coordinates as `[longitude, latitude]`. Without it,
    or with `nil`, the map opens at the configured `default_center`, `[0, 0]`
    unless configured (see `MaplibreX`). A new value after mount moves the
    map there at once; `nil` after mount leaves the map where it is. A
    centre the map itself has just reported in `map:moved`, rendered back by
    the LiveView, is not applied to it again
  * `zoom` - Zoom level, fractional values allowed. Without it, or with `nil`,
    the map opens at the configured `default_zoom`, `10` unless configured.
    After mount it behaves as `center`
  * `style` - Map style URL or style object. Without it, or with `nil`, the
    configured `default_style`. A new value after mount replaces the style;
    the layers, sources and terrain of the map's components come back on the
    new style, and changes to them that arrive while it loads (in the same
    update, say) are applied once it is in place
  * `min_zoom` - Minimum zoom level. Optional. A new value after mount
    applies at once and, when the map is outside the new range, zooms it
    into the range (which pushes `map:moved`); no longer giving it restores
    MapLibre's default, -2 (a map created without `min_zoom` starts at 0)
  * `max_zoom` - Maximum zoom level. Optional. After mount as `min_zoom`; no
    longer giving it restores MapLibre's default, 22
  * `min_pitch` - Minimum pitch in degrees. Optional. After mount as
    `min_zoom`, for the pitch; no longer giving it restores MapLibre's
    default, 0
  * `max_pitch` - Maximum pitch in degrees, 0-85. Optional. MapLibre caps pitch
    at 60 by default and silently clamps anything above it, so a 3D terrain
    view that wants a steeper camera has to raise this. After mount as
    `min_pitch`; no longer giving it restores the default, 60
  * `bearing` - Bearing (rotation). Defaults to `0`. After mount it behaves
    as `center`
  * `pitch` - Pitch (tilt). Defaults to `0`. After mount it behaves as
    `center`
  * `bounds` - Fit map to bounds `[[west, south], [east, north]]`. Optional.
    The map opens on them, whatever `center` and `zoom` say. New bounds after
    mount fit the map to them at once, with no animation and no padding, as
    when it opens, and win over a `center` or `zoom` changed in the same
    render; no longer giving them leaves the map where it is. For an
    animated fit, use `fit_bounds/3`
  * `max_bounds` - Maximum bounds the map can be panned to. Optional. A new
    value after mount applies at once; no longer giving it lifts the limit
  * `interactive` - Whether the user can move the map with the mouse, touch
    and the keyboard. Defaults to `true`. After mount, `false` turns off
    every one of MapLibre's interaction handlers and `true` turns them all
    on again, also on a map created with `false`. The JS and server-pushed
    commands move the map either way
  * `attribution_control` - Show MapLibre's attribution control, in the
    bottom-right corner. Defaults to `true`. After mount, `false` removes it
    and `true` adds it back
  * `class` - CSS classes for the map container. Read when the map mounts
    only: LiveView does not patch the attributes of the map element, which is
    `phx-update="ignore"`, except its `data-*` ones. Put classes that change
    on a wrapper element
  * `testid` - Test ID for the map element (`data-testid`), patched like
    any `data-*` attribute
  * `events` - List of the events to push to the LiveView, e.g.
    `["map:moved"]`. Optional: without it, every event listed under Events
    is pushed. A new list applies from the next event on

  ## Events

  The map emits the following events to LiveView:

  * `map:moved` - Fired when the map is moved (pan, zoom, rotate, pitch)
  * `map:clicked` - Fired when the map is clicked
  * `map:loaded` - Fired when the map finishes loading
  * `map:zoom_changed` - Fired when zoom level changes
  * `map:error` - Fired when an error occurs

  ## Slots

  * `inner_block` - Optional content, typically other MaplibreX components
    for this map. It is rendered right after the map element, as its
    sibling, not inside the map container: see "Nesting components" in the
    module documentation
  """
  attr :id, :string, required: true
  attr :center, :list, default: nil
  attr :zoom, :any, default: nil, doc: "number"
  attr :style, :any, default: nil
  attr :min_zoom, :any, default: nil, doc: "number"
  attr :max_zoom, :any, default: nil, doc: "number"
  attr :min_pitch, :any, default: nil, doc: "number, degrees"
  attr :max_pitch, :any, default: nil, doc: "number, degrees 0-85"
  attr :bearing, :any, default: 0, doc: "number, degrees"
  attr :pitch, :any, default: 0, doc: "number, degrees"
  attr :bounds, :list, default: nil
  attr :max_bounds, :list, default: nil
  attr :interactive, :boolean, default: true
  attr :attribution_control, :boolean, default: true
  attr :class, :string, default: "maplibrex-map"
  attr :testid, :string, default: nil
  attr :rest, :global
  attr :events, :list, default: nil

  slot :inner_block, required: false

  def map(assigns) do
    # The attributes default to nil, so the configured defaults are filled in
    # here (#25). The style is resolved at once. The camera defaults travel in
    # their own keys: MapHook opens the map at them, while `center` and `zoom`
    # stay nil, so that after mount a camera value the app does not give
    # leaves the map where the user put it.
    config =
      %{
        id: assigns.id,
        center: assigns.center,
        zoom: assigns.zoom,
        style: if(is_nil(assigns.style), do: MaplibreX.default_style(), else: assigns.style),
        bearing: assigns.bearing,
        pitch: assigns.pitch,
        interactive: assigns.interactive,
        attributionControl: assigns.attribution_control
      }
      |> put_default(:defaultCenter, assigns.center, &MaplibreX.default_center/0)
      |> put_default(:defaultZoom, assigns.zoom, &MaplibreX.default_zoom/0)
      |> maybe_put(:minZoom, assigns.min_zoom)
      |> maybe_put(:maxZoom, assigns.max_zoom)
      |> maybe_put(:minPitch, assigns.min_pitch)
      |> maybe_put(:maxPitch, assigns.max_pitch)
      |> maybe_put(:bounds, assigns.bounds)
      |> maybe_put(:maxBounds, assigns.max_bounds)

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns.events)))

    ~H"""
    <%!--
      phx-update="ignore" is required, not optional. MapLibre GL JS builds its
      canvas inside this container and adds its own classes to it. Without it,
      any LiveView re-render that touches this element's dynamics patches the
      container and destroys the map — leaving a blank div and a live Map
      instance rendering into a detached node.

      LiveView still merges `data-*` attributes onto ignored elements, so
      `data-config` keeps flowing and MapHook.updated/0 stays reactive.

      The same rule means LiveView never patches anything inside the map
      element, so the slot is rendered right after it, as its sibling: nested
      components follow their assigns, mount and unmount like any other (#15).
    --%>
    <div
      id={@id}
      phx-hook="MapHook"
      phx-update="ignore"
      data-config={@config}
      data-testid={@testid || "maplibrex-map-#{@id}"}
      class={@class}
      {@rest}
    ></div><%= render_slot(@inner_block) %>
    """
  end

  @doc """
  Creates a JS command to fly the map to a specific location.

  ## Examples

      <button phx-click={MaplibreX.Components.Map.fly_to("my-map", [-74.5, 40], 12)}>
        Fly to NYC
      </button>

  With custom duration:

      fly_to("my-map", [-74.5, 40], 12, duration: 3000)
  """
  @spec fly_to(String.t(), center(), integer(), keyword()) :: Phoenix.LiveView.JS.t()
  def fly_to(map_id, center, zoom, opts \\ []) do
    duration = Keyword.get(opts, :duration, 1000)
    bearing = Keyword.get(opts, :bearing)
    pitch = Keyword.get(opts, :pitch)

    payload =
      %{center: center, zoom: zoom, duration: duration}
      |> maybe_put(:bearing, bearing)
      |> maybe_put(:pitch, pitch)

    JS.dispatch("maplibrex:fly_to", to: "##{map_id}", detail: payload)
  end

  @doc """
  Creates a JS command to jump the map to a specific location (no animation).

  ## Examples

      <button phx-click={MaplibreX.Components.Map.jump_to("my-map", [-74.5, 40], 12)}>
        Jump to NYC
      </button>
  """
  @spec jump_to(String.t(), center(), integer(), keyword()) :: Phoenix.LiveView.JS.t()
  def jump_to(map_id, center, zoom, opts \\ []) do
    bearing = Keyword.get(opts, :bearing)
    pitch = Keyword.get(opts, :pitch)

    payload =
      %{center: center, zoom: zoom}
      |> maybe_put(:bearing, bearing)
      |> maybe_put(:pitch, pitch)

    JS.dispatch("maplibrex:jump_to", to: "##{map_id}", detail: payload)
  end

  @doc """
  Creates a JS command to fit the map to specific bounds.

  ## Examples

      bounds = [[-74, 40], [-73, 41]]
      <button phx-click={MaplibreX.Components.Map.fit_bounds("my-map", bounds)}>
        Fit to bounds
      </button>

  With padding and max zoom:

      fit_bounds("my-map", bounds, padding: 50, max_zoom: 15)
  """
  @spec fit_bounds(String.t(), bounds(), keyword()) :: Phoenix.LiveView.JS.t()
  def fit_bounds(map_id, bounds, opts \\ []) do
    padding = Keyword.get(opts, :padding, 50)
    max_zoom = Keyword.get(opts, :max_zoom)
    duration = Keyword.get(opts, :duration, 1000)

    payload =
      %{bounds: bounds, padding: padding, duration: duration}
      |> maybe_put(:maxZoom, max_zoom)

    JS.dispatch("maplibrex:fit_bounds", to: "##{map_id}", detail: payload)
  end

  @doc """
  Creates a JS command to set the map style.

  ## Examples

      <button phx-click={MaplibreX.Components.Map.set_style("my-map", "new-style-url")}>
        Change Style
      </button>
  """
  @spec set_style(String.t(), String.t() | map()) :: Phoenix.LiveView.JS.t()
  def set_style(map_id, style) do
    JS.dispatch("maplibrex:set_style", to: "##{map_id}", detail: %{style: style})
  end

  @doc """
  Creates a JS command to zoom in.
  """
  @spec zoom_in(String.t()) :: Phoenix.LiveView.JS.t()
  def zoom_in(map_id) do
    JS.dispatch("maplibrex:zoom_in", to: "##{map_id}")
  end

  @doc """
  Creates a JS command to zoom out.
  """
  @spec zoom_out(String.t()) :: Phoenix.LiveView.JS.t()
  def zoom_out(map_id) do
    JS.dispatch("maplibrex:zoom_out", to: "##{map_id}")
  end

  @doc """
  Creates a JS command to reset the map's bearing to north.
  """
  @spec reset_north(String.t()) :: Phoenix.LiveView.JS.t()
  def reset_north(map_id) do
    JS.dispatch("maplibrex:reset_north", to: "##{map_id}")
  end

  # Private helper to conditionally add keys to a map
  defp maybe_put(map, _key, nil), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)

  # The configured default under `key`, only when the attribute is not given.
  defp put_default(config, key, nil, default), do: maybe_put(config, key, default.())
  defp put_default(config, _key, _given, _default), do: config
end
