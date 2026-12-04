defmodule MaplibreX do
  @moduledoc """
  MapLibre GL JS components for Phoenix LiveView.

  MaplibreX exposes MapLibre GL JS as declarative LiveView components: the map
  follows your assigns, and map interactions arrive as ordinary
  `handle_event/3` callbacks. See the [README](readme.html) for installation and
  the full component list.

  ## Quick start

      defmodule MyAppWeb.MapLive do
        use MyAppWeb, :live_view
        import MaplibreX.Components

        def mount(_params, _session, socket) do
          {:ok, assign(socket, center: [-74.5, 40], zoom: 9)}
        end

        def render(assigns) do
          ~H\"\"\"
          <.map id="my-map" center={@center} zoom={@zoom} class="h-96 w-full" events={["map:moved"]} />
          <.navigation_control id="nav" map_id="my-map" position="top-left" />
          \"\"\"
        end

        def handle_event("map:moved", %{"center" => center, "zoom" => zoom}, socket) do
          {:noreply, assign(socket, center: center, zoom: zoom)}
        end
      end

  ## Configuration

  Every value is optional; these are the defaults:

      config :maplibrex,
        default_style: "https://demotiles.maplibre.org/style.json",
        default_center: [0, 0],
        default_zoom: 10

  A `<.map>` given no `style`, `center` or `zoom`, or `nil`, uses these. With
  `default_center: nil` and `default_zoom: nil`, such a map opens at the camera
  of its style instead, or at MapLibre's own default (`[0, 0]`, zoom 0) when
  the style has none.

  ## Events

  Components push these to your LiveView, when asked to:

    * `map:loaded` - the map finished loading
    * `map:moved` - the map was panned, zoomed, rotated or pitched (debounced 150ms)
    * `map:clicked` - the map was clicked
    * `map:zoom_changed` - the zoom level changed
    * `map:error` - MapLibre reported an error
    * `marker:clicked`, `marker:drag_start`, `marker:dragging`, `marker:drag_end`
    * `layer:feature_clicked`, `layer:feature_mouseenter`, `layer:feature_mouseleave`
    * `layer:cluster_leaves_loaded` - the points of a cluster of a
      `<.geojson_layer>`, which the LiveView asked for with
      `layer:cluster_leaves`: pushed whatever `events` says
    * `draw:created`, `draw:updated`, `draw:deleted` - a shape of a
      `<.draw>` drawn, edited or deleted
    * `draw:started`, `draw:cancelled` - a shape of a `<.draw>` begun, at
      its first point, or given up before it was finished
    * `draw:mode_changed` - a button of the toolbar of a `<.draw>` set the
      mode, or asks for it
    * `legend:layer_toggled` - the user pressed an item of a `<.legend>`
      that hides and shows layers
    * `layer_switcher:base_changed`, `layer_switcher:overlay_toggled` - the
      user chose a base, or turned an overlay on or off, in a
      `<.layer_switcher>`

  A component pushes only the events its `events` attribute names, such as
  `events={["map:moved"]}` above, and none without it, so a LiveView needs a
  `handle_event/3` clause only for the events it asks for
  ([#45](https://github.com/CountlinkX-Solutions/maplibrex/issues/45)).
  `events={:all}` pushes every event the component emits, as components did
  before 0.4.0; a LiveView that uses it needs a clause for each of them, or it
  crashes on the first one it has none for. A name the component does not
  push raises an `ArgumentError` when it renders. Each component's docs list
  the events it can push.

  Every `layer:*` event names its layer with `"layer_id"` (the canonical key).
  The same value is also sent as `"layerId"`, kept for compatibility.

  ## Controlling the map

  Map commands are `Phoenix.LiveView.JS` structs, so they execute on the client
  with no server round-trip:

      alias MaplibreX.Components.Map

      <button phx-click={Map.fly_to("my-map", [-74.5, 40], 12)}>Fly to NYC</button>
      <button phx-click={Map.zoom_in("my-map")}>Zoom in</button>

  See `MaplibreX.Components.Map` for the full command set.

  The same commands can be pushed from the server (`map:fly_to`, `map:jump_to`,
  `map:fit_bounds`, `map:set_style`, `map:set_bearing`, `map:set_pitch`,
  `map:reset_north`, `map:zoom_in`, `map:zoom_out`). Every map reacts unless the
  payload carries the optional `id` of one map; the others then ignore it:

      push_event(socket, "map:fly_to", %{id: "detail", center: [-3.7, 40.4], zoom: 12})

  The animated ones, `map:fly_to` and `map:fit_bounds`, respect the visitor's
  `prefers-reduced-motion` setting, as `fly_to/4` and `fit_bounds/3` do,
  unless the payload carries `essential: true`.

  ## Controlling a layer

  A `<.geojson_layer>` takes commands of its own, as `Phoenix.LiveView.JS`
  structs from `MaplibreX.Components.GeoJSONLayer` and pushed from the
  server with the layer's id as `layer_id`:

    * paint, layout, filter and data: `set_paint_property/3`,
      `set_layout_property/3`, `set_filter/2`, `set_data/2`, `show/1` and
      `hide/1` (`layer:set_paint_property`, `layer:set_layout_property`,
      `layer:set_filter`, `layer:set_data`), and, from the server only,
      `layer:update_data`, for the features that changed;
    * feature state, which paint properties read with
      `["feature-state", "<key>"]`: `set_feature_state/3` and
      `remove_feature_state/2` (`layer:set_feature_state`,
      `layer:remove_feature_state`), and the layer's `feature_state`
      attribute;
    * hover, the feature state `hover` in the browser with no round trip:
      the layer's `hover` attribute lights the feature under the pointer,
      and `hover/2` and `unhover/1` (`layer:hover`, `layer:unhover`) one
      feature from outside the map;
    * clusters: the layer's `cluster_expand_on_click` attribute opens a
      cluster on a click, in the browser, and `cluster_leaves/2,3`
      (`layer:cluster_leaves`) asks for the points of a cluster, which
      the layer answers with the event `layer:cluster_leaves_loaded`.

  See "JavaScript Commands", "Feature state", "Hover" and "Clusters" in
  `MaplibreX.Components.GeoJSONLayer`.

  The layers over a source they name whose paint can read feature state,
  `<.circle_layer>`, `<.line_layer>`, `<.fill_layer>`, `<.symbol_layer>`,
  `<.fill_extrusion_layer>` and `<.heatmap_layer>`, take the same
  `feature_state` attribute, pushes and commands, and set the state on
  their `source_id`, and `source_layer` for a vector tile source: see
  "Feature state" in `MaplibreX.Components.FillLayer`. All of them but
  `<.heatmap_layer>`, which reports no features, take `hover` and its
  commands too: see "Hover" in `MaplibreX.Components.FillLayer`.

  Those layers and `<.geojson_layer>` take `hit_width` too: they answer
  the pointer within that many pixels of what they draw, for a thin line
  that can be clicked, or tapped, without aiming at it. See "Pointer
  target" in `MaplibreX.Components.LineLayer`, and "Hollow polygons" there
  for a polygon that answers in its whole area.
  """

  @default_style "https://demotiles.maplibre.org/style.json"
  @default_center [0, 0]
  @default_zoom 10

  @doc """
  Returns every configured value for `:maplibrex`.
  """
  @spec config() :: keyword()
  def config do
    Application.get_all_env(:maplibrex)
  end

  @doc """
  Returns the configured default map style URL.

  Defaults to `#{@default_style}`.
  """
  @spec default_style() :: String.t() | map()
  def default_style do
    Application.get_env(:maplibrex, :default_style, @default_style)
  end

  @doc """
  Returns the configured default map center as `[longitude, latitude]`.

  Defaults to `#{inspect(@default_center)}`.
  """
  @spec default_center() :: [number()] | nil
  def default_center do
    Application.get_env(:maplibrex, :default_center, @default_center)
  end

  @doc """
  Returns the configured default zoom level.

  Defaults to `#{@default_zoom}`.
  """
  @spec default_zoom() :: number() | nil
  def default_zoom do
    Application.get_env(:maplibrex, :default_zoom, @default_zoom)
  end

  @doc """
  Returns the installed MaplibreX version.
  """
  @spec version() :: String.t()
  def version do
    Application.spec(:maplibrex, :vsn) |> to_string()
  end
end
