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

  ## Opening flight

  A map given `fly` opens far out and, once its first render is complete
  (MapLibre's first `idle` event), flies to its camera, the opening known
  from Google Earth. It is off by default:

      <.map id="map" center={[-9.14, 38.72]} zoom={11} fly />

  `fly` is `true`, or a map of these options, each optional, with atom or
  string keys (`nil` counts as not given, an unknown key raises):

    * `from` - the camera the flight starts from: `center`
      (`[longitude, latitude]`), `zoom`, `bearing` and `pitch`. Any of them
      not given takes its default: `[80, -20]`, a point over the Indian Ocean
      from which Africa and South Asia are in view, zoom `0.8`, bearing and
      pitch `0`
    * `duration` - how long the flight takes, in milliseconds. Defaults to
      `2800` when `speed` is not given
    * `speed` - MapLibre's flight speed instead, `1.2` unless given: the
      flight then takes as long as its length needs at that speed. MapLibre
      ignores the speed when a duration is given, so `duration` and `speed`
      together raise an `ArgumentError`
    * `curve` - MapLibre's flight curve, `1.42` unless given: how far the map
      zooms out on the way. Goes with either `duration` or `speed`

  For example:

      <.map
        id="map"
        center={[-9.14, 38.72]}
        zoom={11}
        fly={%{from: %{center: [80, -20], zoom: 0.8}, duration: 2800}}
      />

  The flight lands where the map would have opened without `fly`: on its
  `center`, `zoom`, `bearing` and `pitch`, or the configured `default_center`
  and `default_zoom` when it has no `center` or `zoom`, or on its `bounds`,
  fitted as the map opens on them. The starting camera is kept within
  `min_zoom`, `max_zoom`, `min_pitch`, `max_pitch` and `max_bounds`. A map
  that has no camera of its own and none configured (`default_center: nil`
  and `default_zoom: nil`) opens at the camera of its style and does not fly.
  The flight pushes no event of its own: like any move, it ends with one
  `map:moved` where the map lands.

  The flight runs once, when the map mounts, and gives way to everything
  else:

    * When the user's system asks for reduced motion
      (`prefers-reduced-motion: reduce`), the map opens at its camera and
      does not fly.
    * The user moving the map, or a camera command (`fly_to/4`, `jump_to/4`,
      `fit_bounds/3`, `zoom_in/1`, `zoom_out/1`, `reset_north/1`, or one
      pushed from the server), stops the flight, or keeps it from starting,
      and the map stays where they put it. It does not resume.
    * A `center`, `zoom`, `bearing`, `pitch` or `bounds` the LiveView changes
      before or during the flight wins: the flight is abandoned, and the map
      goes at once where it would be without `fly`, with the new value. A
      re-render that changes another attribute, or that renders back the
      camera the map reported in `map:moved`, leaves the flight alone, and so
      does a style change. A value that differs from the one before only by
      float noise, or by the rounding of `map:moved`, is not a change: a map
      replaced by one with the same `id` and `fly` keeps its flight when the
      LiveView renders it the camera the old map reported.
    * `fly` is read when the map mounts only: changing it, adding it or
      removing it later does nothing.

  The flight looks best on a globe. Give the map `projection="globe"` (see
  "Projection"): the globe is in place before the flight starts, with any
  style:

      <.map id="map" center={[-9.14, 38.72]} zoom={11} projection="globe" fly />

  ## Projection

  Without `projection`, the style decides the projection: the one it
  declares in its own `projection`, or mercator, the flat map. With it, the
  map is drawn in that projection, whatever its style declares (MapLibre GL
  JS 5 and later):

      <.map id="map" center={[-9.14, 38.72]} zoom={2} projection="globe" />

  `projection` is the name of one of MapLibre's projections, as a string or
  an atom: `"mercator"`; `"globe"`, which draws the Earth as a sphere when
  zoomed out and turns into mercator as the map zooms in, between zoom 11
  and 12; `"vertical-perspective"`, the sphere at every zoom. Names are not
  checked here, so that a projection a later MapLibre adds works as well:
  MapLibre logs a warning for a name it does not know and draws mercator.
  For anything beyond a name, `projection` is a map, passed to MapLibre as
  its projection specification, such as a globe that turns flat at other
  zoom levels:

      projection={%{type: ["interpolate", ["linear"], ["zoom"], 4, "vertical-perspective", 6, "mercator"]}}

  The map sets its projection once its style has loaded, and again on every
  new style, whether it comes from a new `style`, `set_style/2` or a pushed
  `map:set_style`: each style brings its own projection, or none. A new
  `projection` after mount applies at once, or once the style that is
  loading has loaded. Without `projection` again, the map goes back to the
  projection its current style declares, or mercator.

  3D terrain is drawn on a globe too, with one limit of MapLibre 5 and 6:
  while the globe is drawn as a sphere, MapLibre logs once "terrain is not
  fully supported on vertical perspective projection" and, when the map has
  moved, does not bring the centre of the map onto the terrain's surface,
  as it does on a flat map.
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
  * `fly` - Open the map with a camera flight: it starts far out and flies
    to the map's camera once its first render is complete. `true`, or a map
    of `from` (the starting camera), `duration` or `speed`, and `curve`; see
    "Opening flight" in the module documentation. Off by default. Read when
    the map mounts only: a change after mount does nothing
  * `projection` - The map's projection: a name, `"globe"`, `"mercator"`,
    `"vertical-perspective"` or any other MapLibre knows, as a string or an
    atom, or a map, MapLibre's projection specification. Without it, or with
    `nil` or `false`, the style decides. Any other value raises an
    `ArgumentError`. The map keeps it through style changes. A new value
    after mount applies at once; no longer giving it goes back to the
    projection the style declares, or mercator. See "Projection" in the
    module documentation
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

  attr :fly, :any,
    default: nil,
    doc: "`true`, or a map of `:from`, `:duration` or `:speed`, and `:curve`; read at mount only"

  attr :projection, :any,
    default: nil,
    doc:
      "a projection name, such as `\"globe\"` or `:globe`, or MapLibre's projection specification as a map"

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
      |> maybe_put(:fly, fly_config(assigns.fly, assigns.id))
      |> maybe_put(:projection, projection_config(assigns.projection, assigns.id))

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

  # `projection` as MapHook takes it (#68): nil for none, which leaves the
  # projection to the style; a name as a string; a map as given, MapLibre's
  # projection specification. Names are not checked: MapLibre decides, warns
  # about one it does not know and draws mercator, and a later MapLibre may
  # know more than this version does.
  defp projection_config(projection, _id) when projection in [nil, false], do: nil
  defp projection_config(name, _id) when is_binary(name), do: name

  defp projection_config(name, _id) when is_atom(name) and not is_boolean(name),
    do: Atom.to_string(name)

  defp projection_config(specification, _id)
       when is_map(specification) and not is_struct(specification),
       do: specification

  defp projection_config(other, id) do
    raise ArgumentError,
          "#{tag(id)}: projection must be a name, as a string or an atom, " <>
            "or a map (MapLibre's projection specification), got: #{inspect(other)}"
  end

  # The opening flight (#56): the camera it starts from, a point over the
  # Indian Ocean from which Africa and South Asia are in view (the values of
  # the original proposal in #1), and how long it takes when neither a
  # duration nor a speed is given.
  @fly_from %{center: [80, -20], zoom: 0.8, bearing: 0, pitch: 0}
  @fly_duration 2800

  # `fly` as MapHook takes it: nil for no flight; otherwise the starting
  # camera, with the defaults for what is not given, and either a duration or
  # a speed (MapLibre ignores a speed given with a duration), plus the curve
  # when given. Keys may be atoms or strings; a nil value counts as not given.
  defp fly_config(fly, _id) when fly in [nil, false], do: nil
  defp fly_config(true, id), do: fly_config(%{}, id)

  defp fly_config(fly, id) when is_map(fly) and not is_struct(fly) do
    options = take_options!(fly, [:from, :duration, :speed, :curve], "fly option", id)

    timing =
      options
      |> Map.take([:duration, :speed, :curve])
      |> Map.new(fn {key, value} -> {key, check_timing!(key, value, id)} end)

    if Map.has_key?(timing, :duration) and Map.has_key?(timing, :speed) do
      raise ArgumentError,
            "#{tag(id)}: give either :duration or :speed, not both, in fly; " <>
              "MapLibre ignores :speed when a :duration is given"
    end

    timing
    |> default_duration()
    |> Map.put(:from, fly_from(options[:from], id))
  end

  defp fly_config(other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly must be true, false, nil or a map, got: #{inspect(other)}"
  end

  # A flight given neither a duration nor a speed takes the default duration.
  defp default_duration(%{speed: _} = timing), do: timing
  defp default_duration(timing), do: Map.put_new(timing, :duration, @fly_duration)

  defp fly_from(nil, _id), do: @fly_from

  defp fly_from(from, id) when is_map(from) and not is_struct(from) do
    given =
      from
      |> take_options!([:center, :zoom, :bearing, :pitch], "fly :from option", id)
      |> Map.new(fn {key, value} -> {key, check_from!(key, value, id)} end)

    Map.merge(@fly_from, given)
  end

  defp fly_from(other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :from must be a map of :center, :zoom, :bearing and :pitch, got: #{inspect(other)}"
  end

  defp check_from!(:center, [lng, lat] = center, _id)
       when is_number(lng) and is_number(lat) and lat >= -90 and lat <= 90,
       do: center

  defp check_from!(:center, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :from :center must be [longitude, latitude], " <>
            "with the latitude between -90 and 90, got: #{inspect(other)}"
  end

  defp check_from!(_key, value, _id) when is_number(value), do: value

  defp check_from!(key, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :from #{inspect(key)} must be a number, got: #{inspect(other)}"
  end

  defp check_timing!(:duration, value, _id) when is_number(value) and value >= 0, do: value

  defp check_timing!(:duration, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :duration must be a number >= 0 (milliseconds), got: #{inspect(other)}"
  end

  defp check_timing!(_key, value, _id) when is_number(value) and value > 0, do: value

  defp check_timing!(key, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly #{inspect(key)} must be a number > 0, got: #{inspect(other)}"
  end

  # The entries of `map` under `keys`, given as atoms or strings, with atom
  # keys; nil values are left out, and any other key raises.
  defp take_options!(map, keys, what, id) do
    Enum.reduce(map, %{}, fn {key, value}, options ->
      case Enum.find(keys, &(&1 == key or Atom.to_string(&1) == key)) do
        nil ->
          raise ArgumentError,
                "#{tag(id)}: unknown #{what} #{inspect(key)}; expected #{expected(keys)}"

        _known when is_nil(value) ->
          options

        known ->
          Map.put(options, known, value)
      end
    end)
  end

  defp expected(keys) do
    {init, [last]} = keys |> Enum.map(&inspect/1) |> Enum.split(-1)
    Enum.join(init, ", ") <> " or " <> last
  end

  defp tag(id), do: ~s(<.map id="#{id}">)
end
