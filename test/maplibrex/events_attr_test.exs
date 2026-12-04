defmodule MaplibreX.EventsAttrTest do
  use ExUnit.Case, async: true

  import Phoenix.LiveViewTest, only: [rendered_to_string: 1]

  # Every component that pushes events to the LiveView takes an `events`
  # attribute (#45): the events to push, or `:all`. It renders it into
  # `data-config` (`[]` by default, `"all"` for `:all`), and its hook pushes
  # only the events named there, so that a component sends nothing unless
  # asked. A name the component does not push raises.

  alias MaplibreX.Components, as: C

  @corners [[-80.4, 46.4], [-71.5, 46.4], [-71.5, 37.9], [-80.4, 37.9]]
  # The events of the components that share a hook (assets/test/event-push.test.ts).
  @feature_layer ~w(layer:added layer:feature_clicked layer:feature_mouseenter layer:feature_mouseleave layer:removed)
  @layer ~w(layer:added layer:removed)
  @tile_source ~w(source:added source:removed source:data source:error)
  @media_source ~w(source:added source:removed source:error)
  # {module, function, the least each needs to render, the events its hook pushes}
  @components [
    {C.Map, :map, %{id: "map"},
     ~w(map:loaded map:moved map:clicked map:zoom_changed map:error map:follow_ended)},
    {C.Marker, :marker, %{id: "pin", map_id: "map", lng_lat: [0, 0]},
     ~w(marker:clicked marker:drag_start marker:dragging marker:drag_end)},
    {C.Popup, :popup, %{id: "tip", map_id: "map", inner_block: :slot},
     ~w(popup:opened popup:closed)},
    {C.GeolocateControl, :geolocate_control, %{id: "geo", map_id: "map"},
     ~w(geolocate:tracking_started geolocate:location_found geolocate:user_location_updated geolocate:tracking_stopped geolocate:location_error)},
    {C.FullscreenControl, :fullscreen_control, %{id: "fs", map_id: "map"},
     ~w(fullscreen:entered fullscreen:exited)},
    {C.TerrainControl, :terrain_control, %{id: "tc", map_id: "map", terrain_source_id: "dem"},
     ~w(terrain_control:toggled terrain_control:error)},
    {C.Terrain, :terrain, %{map_id: "map", source_id: "dem"},
     ~w(terrain:enabled terrain:error terrain:disabled)},
    {C.Sky, :sky, %{map_id: "map"}, ~w(sky:enabled sky:disabled)},
    {C.DeckGlLayer, :deckgl_layer,
     %{id: "arcs", map_id: "map", layer_type: "ScatterplotLayer", data: []},
     ~w(deckgl:layer_loaded deckgl:click deckgl:hover deckgl:drag_start deckgl:drag deckgl:drag_end deckgl:error)},
    {C.Draw, :draw, %{id: "geofences", map_id: "map"},
     ~w(draw:created draw:updated draw:deleted draw:started draw:cancelled draw:mode_changed)},
    {C.CircleLayer, :circle_layer, %{id: "l", map_id: "map", source_id: "s"}, @feature_layer},
    {C.LineLayer, :line_layer, %{id: "l", map_id: "map", source_id: "s"}, @feature_layer},
    {C.FillLayer, :fill_layer, %{id: "l", map_id: "map", source_id: "s"}, @feature_layer},
    {C.SymbolLayer, :symbol_layer, %{id: "l", map_id: "map", source_id: "s"}, @feature_layer},
    {C.FillExtrusionLayer, :fill_extrusion_layer, %{id: "l", map_id: "map", source_id: "s"},
     @feature_layer},
    {C.HeatmapLayer, :heatmap_layer, %{id: "l", map_id: "map", source_id: "s"}, @layer},
    {C.HillshadeLayer, :hillshade_layer, %{id: "l", map_id: "map", source_id: "s"}, @layer},
    {C.RasterLayer, :raster_layer, %{id: "l", map_id: "map", source_id: "s"}, @layer},
    {C.BackgroundLayer, :background_layer, %{id: "l", map_id: "map"}, @layer},
    {C.FlowLayer, :flow_layer,
     %{id: "wind", map_id: "map", field: "/wind.png", u_range: [-1, 1], v_range: [-1, 1]},
     ~w(flow:clicked flow:error)},
    {C.GeoJSONLayer, :geojson_layer,
     %{
       id: "points",
       map_id: "map",
       type: "circle",
       data: %{"type" => "FeatureCollection", "features" => []}
     },
     ~w(layer:source_loaded layer:feature_clicked layer:feature_mouseenter layer:feature_mouseleave layer:cluster_leaves_loaded)},
    {C.VectorTileSource, :vector_tile_source,
     %{id: "s", map_id: "map", url: "https://tiles.example.com/a.json"}, @tile_source},
    {C.RasterTileSource, :raster_tile_source,
     %{id: "s", map_id: "map", tiles: ["https://a.example.com/{z}/{x}/{y}.png"]}, @tile_source},
    {C.RasterDEMSource, :raster_dem_source,
     %{id: "s", map_id: "map", url: "https://dem.example.com/a.json"}, @tile_source},
    {C.ImageSource, :image_source,
     %{id: "s", map_id: "map", url: "https://img.example.com/a.png", coordinates: @corners},
     @media_source},
    {C.VideoSource, :video_source,
     %{id: "s", map_id: "map", urls: ["https://video.example.com/a.mp4"], coordinates: @corners},
     @media_source},
    {C.Image, :image, %{id: "truck", map_id: "map", url: "/images/truck.png"}, ~w(image:error)},
    {C.Legend, :legend, %{id: "legend", map_id: "map"}, ~w(legend:layer_toggled)},
    {C.LayerSwitcher, :layer_switcher, %{id: "layers", map_id: "map"},
     ~w(layer_switcher:base_changed layer_switcher:overlay_toggled)}
  ]

  # The `data-config` of the first element in `html`, decoded.
  defp config(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&#39;", "'")
    |> String.replace("&lt;", "<")
    |> String.replace("&gt;", ">")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  # `inner_block: :slot` in the table stands for slot content, which a module
  # attribute cannot hold.
  defp render(module, fun, assigns) do
    assigns =
      case assigns do
        %{inner_block: :slot} ->
          %{assigns | inner_block: [%{__slot__: :inner_block, inner_block: fn _, _ -> "Hi" end}]}

        _ ->
          assigns
      end

    module
    |> apply(fun, [Map.put(assigns, :__changed__, nil)])
    |> rendered_to_string()
  end

  # The event names listed in the "## Events" sections of `module`'s docs.
  defp documented_events(module) do
    {:docs_v1, _, _, _, moduledoc, _, docs} = Code.fetch_docs(module)
    texts = [moduledoc | Enum.map(docs, fn {_, _, _, doc, _} -> doc end)]

    for %{"en" => text} <- texts,
        section <- String.split(text, ~r/^## /m),
        String.starts_with?(section, "Events"),
        [_, event] <- Regex.scan(~r/[`"]([a-z_]+:[a-z_]+)[`"]/, section),
        uniq: true,
        do: event
  end

  test "every component whose docs list events is in the table, and no other" do
    {:ok, modules} = :application.get_key(:maplibrex, :modules)

    documenting =
      for module <- modules,
          String.starts_with?(inspect(module), "MaplibreX.Components."),
          documented_events(module) != [],
          do: module

    assert Enum.sort(documenting) == Enum.sort(Enum.map(@components, &elem(&1, 0)))
  end

  for {module, fun, assigns, events} <- @components do
    describe "#{inspect(module)}.#{fun}/1" do
      test "declares events as an attribute that defaults to no events" do
        attr =
          unquote(module).__components__()
          |> Map.fetch!(unquote(fun))
          |> Map.fetch!(:attrs)
          |> Enum.find(&(&1.name == :events))

        assert %{type: :any, required: false, opts: opts} = attr
        assert Keyword.fetch!(opts, :default) == []
      end

      test "renders an empty list without events, so that its hook pushes none" do
        assigns = unquote(Macro.escape(assigns))

        assert config(render(unquote(module), unquote(fun), assigns))["events"] == []

        assert config(render(unquote(module), unquote(fun), Map.put(assigns, :events, nil)))[
                 "events"
               ] == []
      end

      test "renders :all as \"all\", so that its hook pushes every event it can send" do
        given = Map.put(unquote(Macro.escape(assigns)), :events, :all)

        assert config(render(unquote(module), unquote(fun), given))["events"] == "all"
      end

      test "renders a list of the events it pushes as given" do
        events = unquote(events)
        given = Map.put(unquote(Macro.escape(assigns)), :events, events)

        assert config(render(unquote(module), unquote(fun), given))["events"] == events
      end

      test "raises for an event it does not push, naming it and the ones it does" do
        given =
          Map.put(unquote(Macro.escape(assigns)), :events, [hd(unquote(events)), "no:such_event"])

        error =
          assert_raise ArgumentError, fn -> render(unquote(module), unquote(fun), given) end

        assert error.message =~ ~s("no:such_event")
        for event <- unquote(events), do: assert(error.message =~ event)
      end

      test "raises for events that are neither :all nor a list" do
        for value <- ["map:moved", :none, %{}] do
          given = Map.put(unquote(Macro.escape(assigns)), :events, value)

          assert_raise ArgumentError, ~r/events must be :all or a list/, fn ->
            render(unquote(module), unquote(fun), given)
          end
        end
      end

      test "checks the names against the events it lists in its docs" do
        assert Enum.sort(unquote(module).__events__()) == Enum.sort(unquote(events))
        assert Enum.sort(documented_events(unquote(module))) == Enum.sort(unquote(events))
      end
    end
  end
end
