defmodule MaplibreX.Components.MapTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.Map

  # The map element's data-config, decoded.
  defp config_of(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&#39;", "'")
    |> String.replace("&lt;", "<")
    |> String.replace("&gt;", ">")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  # The attributes of the map element `<div id="m">` that `html` is, after
  # its id, and what the element holds.
  defp map_element(html) do
    [_, attributes, inside] = Regex.run(~r{\A<div id="m"([^>]*)>(.*)</div>\z}s, html)

    {attributes, inside}
  end

  describe "map/1 defaults (#25)" do
    test "a map without a style gets the configured default style" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' />"))

      assert config["style"] == MaplibreX.default_style()
    end

    test "a nil style gets the configured default style too" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' style={nil} />"))

      assert config["style"] == MaplibreX.default_style()
    end

    test "a given style is sent as given" do
      assigns = %{style: %{"version" => 8, "sources" => %{}, "layers" => []}}

      config = config_of(rendered_to_string(~H"<.map id='m' style={@style} />"))

      assert config["style"] == %{"version" => 8, "sources" => %{}, "layers" => []}
    end

    test "a map without a center or zoom sends the configured defaults for the map to open at" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' />"))

      # `center` and `zoom` stay null: after mount, a camera value the app
      # does not give leaves the map where it is (see MapHook.updated()).
      assert config["center"] == nil
      assert config["zoom"] == nil
      assert config["defaultCenter"] == MaplibreX.default_center()
      assert config["defaultZoom"] == MaplibreX.default_zoom()
    end

    test "a nil center or zoom sends the configured defaults too" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' center={nil} zoom={nil} />"))

      assert config["defaultCenter"] == MaplibreX.default_center()
      assert config["defaultZoom"] == MaplibreX.default_zoom()
    end

    test "a given center and zoom send no default" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' center={[2.35, 48.85]} zoom={6} />"))

      assert config["center"] == [2.35, 48.85]
      assert config["zoom"] == 6
      refute Map.has_key?(config, "defaultCenter")
      refute Map.has_key?(config, "defaultZoom")
    end

    test "a map with bounds and no center or zoom still sends its bounds, which the map opens on" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' bounds={[[-10, 35], [5, 44]]} />"))

      assert config["bounds"] == [[-10, 35], [5, 44]]
      assert config["defaultCenter"] == MaplibreX.default_center()
    end
  end

  describe "map/1 debug (#21)" do
    test "debug={true} asks MapHook for debug output, in the config" do
      assigns = %{}

      html = rendered_to_string(~H"<.map id='m' debug={true} />")

      assert config_of(html)["debug"] == true
      # Not a stray HTML attribute on the map element any more.
      {attributes, _inside} = map_element(html)
      refute attributes =~ ~r/\sdebug(=|\s|>|$)/
    end

    test "a map without debug, or with debug false, sends no debug key" do
      assigns = %{}

      without = config_of(rendered_to_string(~H"<.map id='m' />"))
      off = config_of(rendered_to_string(~H"<.map id='m' debug={false} />"))

      refute Map.has_key?(without, "debug")
      refute Map.has_key?(off, "debug")
    end
  end

  describe "map/1 fly (#56)" do
    @default_from %{"center" => [80, -20], "zoom" => 0.8, "bearing" => 0, "pitch" => 0}

    test "a map without fly, or with fly false or nil, renders exactly as before" do
      assigns = %{}

      plain = rendered_to_string(~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} />")

      refute Map.has_key?(config_of(plain), "fly")

      assert rendered_to_string(~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} fly={false} />") ==
               plain

      assert rendered_to_string(~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} fly={nil} />") ==
               plain
    end

    test "fly alone starts from the default camera and flies for 2800 ms" do
      assigns = %{}

      config =
        config_of(rendered_to_string(~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} fly />"))

      assert config["fly"] == %{"from" => @default_from, "duration" => 2800}
      # The destination is the map's own camera, sent as before.
      assert config["center"] == [-9.14, 38.72]
      assert config["zoom"] == 11
    end

    test "a starting camera given in part takes the defaults for the rest" do
      assigns = %{}

      config =
        config_of(
          rendered_to_string(~H"""
          <.map id="m" fly={%{from: %{center: [10, 20], pitch: 30}, duration: 4000}} />
          """)
        )

      assert config["fly"] == %{
               "from" => %{"center" => [10, 20], "zoom" => 0.8, "bearing" => 0, "pitch" => 30},
               "duration" => 4000
             }
    end

    test "string keys work as atom keys" do
      assigns = %{fly: %{"from" => %{"zoom" => 2, "bearing" => -15}, "curve" => 1.6}}

      config = config_of(rendered_to_string(~H"<.map id='m' fly={@fly} />"))

      assert config["fly"] == %{
               "from" => %{"center" => [80, -20], "zoom" => 2, "bearing" => -15, "pitch" => 0},
               "duration" => 2800,
               "curve" => 1.6
             }
    end

    test "speed, with or without curve, is sent without a duration, so that MapLibre uses it" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' fly={%{speed: 0.8, curve: 1.6}} />"))

      assert config["fly"] == %{"from" => @default_from, "speed" => 0.8, "curve" => 1.6}
    end

    test "an empty map or nil values take the defaults" do
      assigns = %{}

      empty = config_of(rendered_to_string(~H"<.map id='m' fly={%{}} />"))

      nils =
        config_of(
          rendered_to_string(~H"""
          <.map id="m" fly={%{from: nil, duration: nil, speed: nil}} />
          """)
        )

      from_nils = config_of(rendered_to_string(~H"<.map id='m' fly={%{from: %{zoom: nil}}} />"))

      assert empty["fly"] == %{"from" => @default_from, "duration" => 2800}
      assert nils["fly"] == empty["fly"]
      assert from_nils["fly"] == empty["fly"]
    end

    test "duration and speed together raise: MapLibre ignores speed when a duration is given" do
      assigns = %{}

      assert_raise ArgumentError, ~r/give either :duration or :speed, not both/, fn ->
        rendered_to_string(~H"<.map id='m' fly={%{duration: 2000, speed: 1.2}} />")
      end
    end

    test "unknown options raise, naming the map and the accepted keys" do
      assigns = %{}

      assert_raise ArgumentError,
                   ~s(<.map id="m">: unknown fly option :zoom; expected :from, :duration, :speed or :curve),
                   fn -> rendered_to_string(~H"<.map id='m' fly={%{zoom: 3}} />") end

      assigns = %{fly: %{from: %{"roll" => 3}}}

      assert_raise ArgumentError,
                   ~s(<.map id="m">: unknown fly :from option "roll"; expected :center, :zoom, :bearing or :pitch),
                   fn -> rendered_to_string(~H"<.map id='m' fly={@fly} />") end
    end

    test "invalid values raise with what was expected" do
      assigns = %{}

      for {fly, message} <- [
            {"yes", ~r/fly must be true, false, nil or a map, got: "yes"/},
            {%{from: [1, 2]}, ~r/fly :from must be a map/},
            {%{from: %{center: [1]}}, ~r/fly :from :center must be \[longitude, latitude\]/},
            {%{from: %{center: [1, 95]}}, ~r/fly :from :center must be \[longitude, latitude\]/},
            {%{from: %{zoom: "1"}}, ~r/fly :from :zoom must be a number/},
            {%{from: %{bearing: "north"}}, ~r/fly :from :bearing must be a number/},
            {%{duration: -1}, ~r/fly :duration must be a number >= 0/},
            {%{speed: 0}, ~r/fly :speed must be a number > 0/},
            {%{curve: "1"}, ~r/fly :curve must be a number > 0/}
          ] do
        assigns = Map.put(assigns, :fly, fly)

        assert_raise ArgumentError, message, fn ->
          rendered_to_string(~H"<.map id='m' fly={@fly} />")
        end
      end
    end
  end

  describe "map/1 follow (#139)" do
    test "a map without follow, or with nil or false, renders exactly as before" do
      assigns = %{}

      plain = rendered_to_string(~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} />")

      refute Map.has_key?(config_of(plain), "follow")

      for follow <- [nil, false] do
        assigns = %{follow: follow}

        assert rendered_to_string(
                 ~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} follow={@follow} />"
               ) == plain
      end
    end

    test "the id of the marker to follow is sent as given" do
      assigns = %{followed: 7}

      html = rendered_to_string(~H|<.map id='m' follow={@followed && "vehicle-#{@followed}"} />|)

      assert config_of(html)["follow"] == "vehicle-7"
    end

    test "map:follow_ended is one of the events the map pushes" do
      assigns = %{}

      html = rendered_to_string(~H|<.map id='m' follow="truck" events={["map:follow_ended"]} />|)

      assert config_of(html)["events"] == ["map:follow_ended"]
      assert "map:follow_ended" in MaplibreX.Components.Map.__events__()
    end

    test "a feature of a layer, the layer's id and the feature's, is sent as the layer and the feature (#172)" do
      for {follow, feature_id} <- [
            {{"fleet", 21}, 21},
            {{"fleet", "V-21"}, "V-21"},
            {{"fleet", 0}, 0}
          ] do
        assigns = %{follow: follow}

        html = rendered_to_string(~H"<.map id='m' follow={@follow} />")

        assert config_of(html)["follow"] == %{"layerId" => "fleet", "featureId" => feature_id}
      end
    end

    test "other values raise, naming the map" do
      for follow <- [
            true,
            7,
            :truck,
            ["truck"],
            "",
            {"", 1},
            {:fleet, 1},
            {"fleet", nil},
            {"fleet", ""},
            {"fleet", 1.5},
            {"fleet", :v1},
            {"fleet", 1, 2},
            {"fleet"}
          ] do
        assigns = %{follow: follow}

        message =
          ~s|<.map id="m">: follow must be the id of a marker on the map, a non-empty string, | <>
            ~s|or a tuple of the id of a <.geojson_layer> on the map and the id of one of its features, | <>
            ~s|a non-empty string or an integer, or nil or false, got: #{inspect(follow)}|

        assert_raise ArgumentError, message, fn ->
          rendered_to_string(~H"<.map id='m' follow={@follow} />")
        end
      end
    end
  end

  describe "map/1 projection (#68)" do
    @interpolated %{
      "type" => ["interpolate", ["linear"], ["zoom"], 10, "vertical-perspective", 12, "mercator"]
    }

    test "a map without projection, or with nil or false, renders exactly as before: the style decides" do
      assigns = %{}

      plain = rendered_to_string(~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} />")

      refute Map.has_key?(config_of(plain), "projection")

      for projection <- [nil, false] do
        assigns = %{projection: projection}

        assert rendered_to_string(
                 ~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} projection={@projection} />"
               ) == plain
      end
    end

    test "a name is sent as given, a string or an atom" do
      assigns = %{}

      assert config_of(rendered_to_string(~H"<.map id='m' projection='globe' />"))["projection"] ==
               "globe"

      assert config_of(rendered_to_string(~H"<.map id='m' projection={:globe} />"))["projection"] ==
               "globe"

      assert config_of(rendered_to_string(~H"<.map id='m' projection={:mercator} />"))[
               "projection"
             ] ==
               "mercator"
    end

    test "names are not checked: MapLibre decides, and may know more than these" do
      for name <- ["vertical-perspective", "a-projection-of-a-later-maplibre"] do
        assigns = %{projection: name}

        assert config_of(rendered_to_string(~H"<.map id='m' projection={@projection} />"))[
                 "projection"
               ] == name
      end
    end

    test "a map is sent as MapLibre's projection specification, with atom or string keys" do
      atom_keys = %{type: @interpolated["type"]}

      for projection <- [@interpolated, atom_keys] do
        assigns = %{projection: projection}

        assert config_of(rendered_to_string(~H"<.map id='m' projection={@projection} />"))[
                 "projection"
               ] == @interpolated
      end
    end

    test "other values raise, naming the map" do
      for projection <- [true, 3, ["globe"], ~D[2026-11-28]] do
        assigns = %{projection: projection}

        message =
          ~s|<.map id="m">: projection must be a name, as a string or an atom, | <>
            ~s|or a map (MapLibre's projection specification), got: #{inspect(projection)}|

        assert_raise ArgumentError, message, fn ->
          rendered_to_string(~H"<.map id='m' projection={@projection} />")
        end
      end
    end
  end

  describe "map/1 curtain (#57)" do
    # The map element as it renders without a curtain: these attributes, in
    # this order, and nothing inside it.
    @plain_map ~r{\A<div id="m" phx-hook="MapHook" phx-update="ignore" data-config="[^"]*" data-testid="maplibrex-map-m" class="maplibrex-map"></div>\z}

    test "a map without curtain, or with curtain false or nil, renders exactly as before" do
      assigns = %{}

      plain = rendered_to_string(~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} />")

      assert plain =~ @plain_map
      refute Map.has_key?(config_of(plain), "curtain")

      for curtain <- [nil, false] do
        assigns = %{curtain: curtain}

        assert rendered_to_string(
                 ~H"<.map id='m' center={[-9.14, 38.72]} zoom={11} curtain={@curtain} />"
               ) == plain
      end
    end

    test "a loader slot without curtain renders nothing" do
      assigns = %{}

      plain = rendered_to_string(~H"<.map id='m' />")

      with_loader =
        rendered_to_string(~H"""
        <.map id="m"><:loader><span class="my-spinner"></span></:loader></.map>
        """)

      assert String.trim(with_loader) == plain
    end

    test "curtain renders the curtain inside the map element, which keeps its id, hook, ignore and class" do
      assigns = %{}

      html = rendered_to_string(~H"<.map id='m' curtain />")
      {attributes, inside} = map_element(html)

      assert attributes =~
               ~r{\A phx-hook="MapHook" phx-update="ignore" data-config="[^"]*" data-testid="maplibrex-map-m" class="maplibrex-map" aria-busy="true"\z}

      assert inside ==
               ~s(<div class="maplibrex-curtain" role="status">) <>
                 ~s(<span class="maplibrex-loader" aria-hidden="true"></span>) <>
                 ~s(<span class="maplibrex-curtain-label">Loading map</span>) <>
                 ~s(</div>)
    end

    test "curtain alone lifts after 8000 ms at the latest; the label stays on the server" do
      assigns = %{}

      config = config_of(rendered_to_string(~H"<.map id='m' curtain />"))

      assert config["curtain"] == %{"timeout" => 8000}
    end

    test "curtain takes a timeout and a label, with atom or string keys; nil counts as not given" do
      assigns = %{curtain: %{"timeout" => 3000, "label" => "Cargando el mapa"}}

      html = rendered_to_string(~H"<.map id='m' curtain={@curtain} />")

      assert config_of(html)["curtain"] == %{"timeout" => 3000}
      assert html =~ ~s(<span class="maplibrex-curtain-label">Cargando el mapa</span>)

      for curtain <- [%{}, %{timeout: nil, label: nil}] do
        assigns = %{curtain: curtain}

        assert rendered_to_string(~H"<.map id='m' curtain={@curtain} />") ==
                 rendered_to_string(~H"<.map id='m' curtain />")
      end
    end

    test "the label is escaped" do
      assigns = %{curtain: %{label: "<b>Maps & more</b>"}}

      html = rendered_to_string(~H"<.map id='m' curtain={@curtain} />")

      assert html =~ "&lt;b&gt;Maps &amp; more&lt;/b&gt;"
    end

    test "the loader slot replaces the built-in loader; the label stays for assistive technology" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.map id="m" curtain><:loader><span class="my-spinner" aria-hidden="true"></span></:loader></.map>
        """)

      {_attributes, inside} = map_element(String.trim(html))

      assert inside ==
               ~s(<div class="maplibrex-curtain" role="status">) <>
                 ~s(<span class="my-spinner" aria-hidden="true"></span>) <>
                 ~s(<span class="maplibrex-curtain-label">Loading map</span>) <>
                 ~s(</div>)
    end

    test "the default slot is still rendered after the map element, as its sibling (#15)" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.map id="m" curtain>
          <div id="legend">Legend</div>
        </.map>
        """)

      assert html =~
               ~r{\A<div id="m"[^>]*><div class="maplibrex-curtain" role="status">.*?</div></div>\s*<div id="legend">Legend</div>\s*\z}s
    end

    test "unknown options raise, naming the map and the accepted keys" do
      assigns = %{}

      assert_raise ArgumentError,
                   ~s(<.map id="m">: unknown curtain option :fade; expected :timeout or :label),
                   fn -> rendered_to_string(~H"<.map id='m' curtain={%{fade: 300}} />") end
    end

    test "invalid values raise with what was expected" do
      for {curtain, message} <- [
            {"yes", ~r/curtain must be true, false, nil or a map, got: "yes"/},
            {[timeout: 3000],
             ~r/curtain must be true, false, nil or a map, got: \[timeout: 3000\]/},
            {%{timeout: 0}, ~r/curtain :timeout must be a number > 0 \(milliseconds\), got: 0/},
            {%{timeout: -5}, ~r/curtain :timeout must be a number > 0/},
            {%{timeout: "8000"}, ~r/curtain :timeout must be a number > 0/},
            {%{label: ""}, ~r/curtain :label must be a non-empty string, got: ""/},
            {%{label: :loading}, ~r/curtain :label must be a non-empty string, got: :loading/}
          ] do
        assigns = %{curtain: curtain}

        assert_raise ArgumentError, message, fn ->
          rendered_to_string(~H"<.map id='m' curtain={@curtain} />")
        end
      end
    end
  end

  describe "map/1 component" do
    test "renders map with required attributes" do
      assigns = %{
        id: "test-map",
        center: [-74.5, 40],
        zoom: 9,
        style: "https://demotiles.maplibre.org/style.json"
      }

      html =
        rendered_to_string(~H"""
        <.map
          id={@id}
          center={@center}
          zoom={@zoom}
          style={@style}
        />
        """)

      assert html =~ ~s(id="test-map")
      assert html =~ ~s(phx-hook="MapHook")
      assert html =~ ~s(data-config=)
    end

    test "passes pitch limits through so a steep 3D camera is not clamped" do
      assigns = %{id: "test-map"}

      html =
        rendered_to_string(~H"""
        <.map id={@id} pitch={70} max_pitch={85} min_pitch={10} />
        """)

      # MapLibre caps pitch at 60 by default, so a terrain view asking for 70
      # is silently flattened unless maxPitch travels with it.
      assert html =~ "maxPitch&quot;:85"
      assert html =~ "minPitch&quot;:10"
    end

    test "omits pitch limits when they are not given" do
      assigns = %{id: "test-map"}

      html =
        rendered_to_string(~H"""
        <.map id={@id} />
        """)

      refute html =~ "maxPitch"
      refute html =~ "minPitch"
    end

    test "marks the container phx-update=ignore so LiveView cannot patch away the map" do
      assigns = %{id: "test-map"}

      html =
        rendered_to_string(~H"""
        <.map id={@id} />
        """)

      # MapLibre owns this container's DOM. Without phx-update="ignore", any
      # re-render that touches the element's dynamics patches the container and
      # leaves MapLibre rendering into a detached node.
      assert html =~ ~s(phx-update="ignore")
    end

    test "renders nested components right after the map element, not inside it (#15)" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.map id="test-map">
          <MaplibreX.Components.Marker.marker id="pin" map_id="test-map" lng_lat={[-3.7, 40.4]} />
          <MaplibreX.Components.CircleLayer.circle_layer
            id="points"
            map_id="test-map"
            source_id="places"
          />
        </.map>
        """)

      # LiveView never patches inside a phx-update="ignore" element, so a
      # component rendered there would never follow its assigns, mount or
      # unmount. The slot is the map element's next sibling, with no wrapper.
      assert html =~
               ~r{\A<div id="test-map"[^>]*phx-update="ignore"[^>]*></div>\s*<div id="pin"[^>]*phx-hook="MarkerHook"}

      assert html =~ ~r{<div id="points"[^>]*phx-hook="CircleLayerHook"[^>]*></div>\s*\z}
    end

    test "renders other slot content after the map element too" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.map id="test-map" class="relative h-96">
          <div id="legend">Legend</div>
        </.map>
        """)

      assert html =~
               ~r{\A<div id="test-map"[^>]*class="relative h-96"[^>]*></div>\s*<div id="legend">Legend</div>\s*\z}
    end

    test "renders only the map element when the slot is empty" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.map id="test-map" />
        """)

      assert html =~ ~r{\A<div id="test-map"[^>]*phx-hook="MapHook"[^>]*>\s*</div>\z}
    end

    test "includes correct configuration in data-config" do
      assigns = %{
        id: "test-map",
        center: [-74.5, 40],
        zoom: 9,
        style: "https://demotiles.maplibre.org/style.json"
      }

      html =
        rendered_to_string(~H"""
        <.map
          id={@id}
          center={@center}
          zoom={@zoom}
          style={@style}
        />
        """)

      # The config is JSON, its quotes escaped as &quot;
      assert html =~ ~s(&quot;id&quot;:&quot;test-map&quot;)
      assert html =~ ~s(&quot;center&quot;:[-74.5,40])
      assert html =~ ~s(&quot;zoom&quot;:9)
    end

    test "renders map with optional attributes" do
      assigns = %{
        id: "test-map",
        center: [-74.5, 40],
        zoom: 9,
        style: "https://demotiles.maplibre.org/style.json",
        min_zoom: 5,
        max_zoom: 15,
        bearing: 45,
        pitch: 30
      }

      html =
        rendered_to_string(~H"""
        <.map
          id={@id}
          center={@center}
          zoom={@zoom}
          style={@style}
          min_zoom={@min_zoom}
          max_zoom={@max_zoom}
          bearing={@bearing}
          pitch={@pitch}
        />
        """)

      assert html =~ ~s(&quot;minZoom&quot;:5)
      assert html =~ ~s(&quot;maxZoom&quot;:15)
      assert html =~ ~s(&quot;bearing&quot;:45)
      assert html =~ ~s(&quot;pitch&quot;:30)
    end

    test "renders map with bounds" do
      assigns = %{
        id: "test-map",
        center: [-74.5, 40],
        zoom: 9,
        style: "https://demotiles.maplibre.org/style.json",
        bounds: [[-75, 39], [-74, 41]]
      }

      html =
        rendered_to_string(~H"""
        <.map
          id={@id}
          center={@center}
          zoom={@zoom}
          style={@style}
          bounds={@bounds}
        />
        """)

      assert html =~ ~s(&quot;bounds&quot;:[[-75,39],[-74,41]])
    end

    test "renders map with custom class" do
      assigns = %{
        id: "test-map",
        center: [-74.5, 40],
        zoom: 9,
        style: "https://demotiles.maplibre.org/style.json"
      }

      html =
        rendered_to_string(~H"""
        <.map
          id={@id}
          center={@center}
          zoom={@zoom}
          style={@style}
          class="h-96 w-full"
        />
        """)

      assert html =~ ~s(class="h-96 w-full")
    end

    test "fly_to/4 generates correct JS command" do
      command = MaplibreX.Components.Map.fly_to("test-map", [-73.98, 40.75], 12)

      assert %Phoenix.LiveView.JS{} = command

      assert [["dispatch", %{event: "maplibrex:fly_to", to: "#test-map", detail: detail}]] =
               command.ops

      assert detail.center == [-73.98, 40.75]
      assert detail.zoom == 12
    end

    test "jump_to/4 generates correct JS command" do
      command = MaplibreX.Components.Map.jump_to("test-map", [-73.98, 40.75], 12)

      assert %Phoenix.LiveView.JS{} = command

      assert [["dispatch", %{event: "maplibrex:jump_to", to: "#test-map", detail: detail}]] =
               command.ops

      assert detail.center == [-73.98, 40.75]
      assert detail.zoom == 12
    end

    test "fit_bounds/3 generates correct JS command" do
      bounds = [[-75, 39], [-74, 41]]
      command = MaplibreX.Components.Map.fit_bounds("test-map", bounds)

      assert %Phoenix.LiveView.JS{} = command

      assert [["dispatch", %{event: "maplibrex:fit_bounds", to: "#test-map", detail: detail}]] =
               command.ops

      assert detail.bounds == bounds
    end

    # Without `essential`, MapLibre turns the animation into a jump when the
    # visitor asks for reduced motion (#61); `essential: true` keeps it.
    test "fly_to/4 and fit_bounds/3 send essential only when asked for" do
      bounds = [[-75, 39], [-74, 41]]

      detail = fn %Phoenix.LiveView.JS{ops: [["dispatch", %{detail: detail}]]} -> detail end

      refute Map.has_key?(detail.(MaplibreX.Components.Map.fly_to("m", [1, 2], 3)), :essential)
      refute Map.has_key?(detail.(MaplibreX.Components.Map.fit_bounds("m", bounds)), :essential)

      assert detail.(MaplibreX.Components.Map.fly_to("m", [1, 2], 3, essential: true)).essential ==
               true

      assert detail.(MaplibreX.Components.Map.fit_bounds("m", bounds, essential: true)).essential ==
               true

      refute Map.has_key?(
               detail.(MaplibreX.Components.Map.fly_to("m", [1, 2], 3, essential: false)),
               :essential
             )
    end

    test "set_style/2 generates correct JS command" do
      style = ~s(mapbox://styles/mapbox/dark-v11)
      command = MaplibreX.Components.Map.set_style("test-map", style)

      assert %Phoenix.LiveView.JS{} = command

      assert [["dispatch", %{event: "maplibrex:set_style", to: "#test-map", detail: detail}]] =
               command.ops

      assert detail.style == style
    end

    test "zoom_in/1 generates correct JS command" do
      command = MaplibreX.Components.Map.zoom_in("test-map")

      assert %Phoenix.LiveView.JS{} = command
      assert [["dispatch", %{event: "maplibrex:zoom_in", to: "#test-map"}]] = command.ops
    end

    test "zoom_out/1 generates correct JS command" do
      command = MaplibreX.Components.Map.zoom_out("test-map")

      assert %Phoenix.LiveView.JS{} = command
      assert [["dispatch", %{event: "maplibrex:zoom_out", to: "#test-map"}]] = command.ops
    end

    test "reset_north/1 generates correct JS command" do
      command = MaplibreX.Components.Map.reset_north("test-map")

      assert %Phoenix.LiveView.JS{} = command
      assert [["dispatch", %{event: "maplibrex:reset_north", to: "#test-map"}]] = command.ops
    end
  end
end
