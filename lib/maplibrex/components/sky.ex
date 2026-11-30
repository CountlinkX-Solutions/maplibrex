defmodule MaplibreX.Components.Sky do
  @moduledoc """
  Sky component: MapLibre's sky, the color above the horizon of a pitched
  map, with the fog over 3D terrain and the atmosphere around a globe.

  The sky is a property of the map's style, not a layer: the component sets
  it with MapLibre's `map.setSky()`, with the properties of the MapLibre
  sky specification as attributes, in snake_case (`sky-color` is
  `sky_color`). It sets every one of them: an attribute not given, or
  `nil`, has MapLibre's default.

  The sky is set as soon as the map exists and its style can take it,
  whatever the order of the components in the template, and follows changes
  to its attributes in place. A style change (a new `style`, `set_style/2`
  or `map:set_style`) replaces the sky with the new style's own, usually
  none, so the component sets its sky again once the new style is in place;
  it does the same on a map rendered again with the same id. Its events are
  not pushed again for either. When the component is removed it takes its
  sky off and leaves the map with no sky, as the terrain component leaves it
  with no terrain, whatever sky the style had before. A sky that is no
  longer the component's own (other code set another one since) stays.

  ## Seeing the sky

  The sky is drawn above the horizon only, so it shows only on a map pitched
  far enough for the horizon to come into view: on a flat map, from a pitch
  of about 69 degrees with MapLibre's default field of view (maplibre-gl 5
  and 6). MapLibre's maximum pitch is 60 unless the map is given another,
  so give the map a `max_pitch` too. With no pitch, a flat map shows no sky.

  The fog (`fog_color`, `fog_ground_blend`) is drawn over 3D terrain only,
  and the atmosphere (`atmosphere_blend`) around a globe
  (`projection="globe"`).

  ## Examples

  A sky over the Alps, with terrain and its fog:

      <.map id="alps" center={[11.39, 47.27]} zoom={12} pitch={75} max_pitch={85}>
        <.raster_dem_source
          id="dem"
          map_id="alps"
          url="https://demotiles.maplibre.org/terrain-tiles/tiles.json"
          tile_size={256}
        />
        <.terrain map_id="alps" source_id="dem" exaggeration={1.5} />
        <.sky
          map_id="alps"
          sky_color="#199EF3"
          horizon_color="#ffffff"
          sky_horizon_blend={0.5}
          fog_color="#d6e4f0"
          fog_ground_blend={0.5}
        />
      </.map>

  An atmosphere around a globe that fades out as the map zooms in, with an
  expression, as MapLibre suggests for a globe:

      <.map id="globe" projection="globe" zoom={1.5}>
        <.sky
          map_id="globe"
          atmosphere_blend={["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0]}
        />
      </.map>

  ## Events

  The sky component pushes only the events its `events` attribute names,
  none without it. With `events={["sky:enabled", "sky:disabled"]}`, the
  LiveView handles them like this:

      def handle_event("sky:enabled", _params, socket) do
        IO.puts("Sky set")
        {:noreply, socket}
      end

      def handle_event("sky:disabled", _params, socket) do
        IO.puts("Sky removed")
        {:noreply, socket}
      end

  ## Notes

  - The component checks every value but expressions, which MapLibre checks
    when the sky is set: it reports one it refuses in the browser console
    only, with no `map:error`, and keeps drawing the sky it had
  - A map has one sky, and one sky component: its element's id is
    `"sky-" <> map_id`
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(sky:enabled sky:disabled)

  # MapLibre's sky properties (style specification `sky`, maplibre-gl 5 and
  # 6): the attribute, the property, the values it takes and MapLibre's
  # default. Each is rendered, its default for an attribute not given, so
  # that `setSky` replaces the whole sky (see assets/js/maplibrex/core/managed-sky.ts).
  @properties [
    {:sky_color, "sky-color", :color, "#88C6FC"},
    {:horizon_color, "horizon-color", :color, "#ffffff"},
    {:fog_color, "fog-color", :color, "#ffffff"},
    {:fog_ground_blend, "fog-ground-blend", :blend, 0.5},
    {:horizon_fog_blend, "horizon-fog-blend", :blend, 0.8},
    {:sky_horizon_blend, "sky-horizon-blend", :blend, 0.8},
    {:atmosphere_blend, "atmosphere-blend", :blend, 0.8}
  ]

  @doc false
  def __events__, do: @events

  @doc """
  Renders a sky component, which sets the sky of the map `map_id`.

  ## Attributes

  * `map_id` (required) - ID of the map
  * `sky_color` - The base color of the sky (default: `"#88C6FC"`)
  * `horizon_color` - The base color at the horizon (default: `"#ffffff"`)
  * `fog_color` - The base color of the fog, over 3D terrain (default:
    `"#ffffff"`)
  * `fog_ground_blend` - How the fog blends over the 3D terrain, from 0, at
    the map center, to 1, at the horizon (default: `0.5`)
  * `horizon_fog_blend` - How the fog color and the horizon color blend,
    from 0, the horizon color only, to 1, the fog color only (default:
    `0.8`)
  * `sky_horizon_blend` - How the sky color and the horizon color blend,
    from 0, the sky color only, to 1, blended up to the middle of the sky
    (default: `0.8`)
  * `atmosphere_blend` - How the atmosphere blends, from 0, hidden, to 1,
    visible (default: `0.8`). MapLibre draws it around a globe, and
    suggests interpolating it over the zoom there
  * `events` - #{Events.doc(@events)}

  A color is a CSS color string (`"#199EF3"`, `"rgba(25, 158, 243, 0.8)"`,
  `"skyblue"`), and a blend a number from 0 to 1. Each also takes a
  MapLibre expression, as a list, such as one that interpolates over the
  zoom: `["interpolate", ["linear"], ["zoom"], 0, 1, 12, 0]`. MapLibre's defaults
  apply to an attribute not given, or given `nil`. Any other value raises an
  `ArgumentError`.

  ## Events

  * `sky:enabled` - Fired once, the first time the component sets its sky,
    with no payload keys (`%{}`). Not fired again when a style change, a map
    rendered again or a new assign sets it again, nor when the map's sky
    already had the component's settings, which it then leaves to the map
  * `sky:disabled` - Fired when the component is removed and takes its sky
    off, with no payload keys (`%{}`). A sky that is no longer the
    component's own is left on, and the event is not fired
  """
  attr :map_id, :string, required: true
  attr :sky_color, :any, default: nil, doc: "a color string, or an expression"
  attr :horizon_color, :any, default: nil, doc: "a color string, or an expression"
  attr :fog_color, :any, default: nil, doc: "a color string, or an expression"
  attr :fog_ground_blend, :any, default: nil, doc: "a number from 0 to 1, or an expression"
  attr :horizon_fog_blend, :any, default: nil, doc: "a number from 0 to 1, or an expression"
  attr :sky_horizon_blend, :any, default: nil, doc: "a number from 0 to 1, or an expression"
  attr :atmosphere_blend, :any, default: nil, doc: "a number from 0 to 1, or an expression"
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def sky(assigns) do
    sky =
      Map.new(@properties, fn {attr, property, kind, default} ->
        {property, value!(assigns.map_id, attr, kind, Map.get(assigns, attr), default)}
      end)

    config = %{mapId: assigns.map_id, sky: sky}
    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={"sky-#{@map_id}"}
      phx-hook="SkyHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end

  defp value!(_map_id, _attr, _kind, nil, default), do: default

  defp value!(_map_id, _attr, _kind, expression, _default) when is_list(expression),
    do: expression

  defp value!(_map_id, _attr, :color, color, _default) when is_binary(color), do: color

  defp value!(_map_id, _attr, :blend, blend, _default)
       when is_number(blend) and blend >= 0 and blend <= 1,
       do: blend

  defp value!(map_id, attr, kind, other, _default) do
    raise ArgumentError,
          ~s(<.sky map_id="#{map_id}">: #{attr} must be #{expected(kind)}, ) <>
            "or an expression, as a list, got: #{inspect(other)}"
  end

  defp expected(:color), do: "a color, as a string"
  defp expected(:blend), do: "a number from 0 to 1"
end
