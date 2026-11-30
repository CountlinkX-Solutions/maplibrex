defmodule MaplibreX.Components.FlowLayerTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components

  # What every flow layer needs: a field image and the ranges of its channels.
  @required %{
    id: "wind",
    map_id: "map",
    field: "/fields/wind.png",
    u_range: [-20, 20],
    v_range: [-20, 20]
  }

  # The element's data-config, decoded.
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

  # `<.flow_layer>` with the required attributes and `attrs` over them.
  defp render_flow(attrs) do
    assigns = @required |> Map.merge(Map.new(attrs)) |> Map.put(:__changed__, nil)
    rendered_to_string(flow_layer(assigns))
  end

  defp config(attrs \\ %{}), do: config_of(render_flow(attrs))

  # The ArgumentError message rendering `attrs` raises.
  defp error(attrs) do
    assert_raise(ArgumentError, fn -> render_flow(attrs) end).message
  end

  describe "flow_layer/1" do
    test "renders a hidden element for its hook" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.flow_layer id="wind" map_id="map" field="/fields/wind.png" u_range={[-20, 20]} v_range={[-20, 20]} />
        """)

      assert html =~ ~s(id="wind")
      assert html =~ ~s(phx-hook="FlowLayerHook")
      assert html =~ "display:none"
    end

    test "renders the field, its bounds and ranges, and the defaults of a layer without a preset" do
      assert config() == %{
               "id" => "wind",
               "mapId" => "map",
               "field" => "/fields/wind.png",
               "bounds" => [-180, -90, 180, 90],
               "uRange" => [-20, 20],
               "vRange" => [-20, 20],
               "particles" => 5000,
               "speedFactor" => 4.0,
               "trail" => 0.96,
               "particleSize" => 1.5,
               "opacity" => 0.9,
               "colorRamp" => [[0, "#ffffff"]],
               "events" => []
             }
    end

    test "renders every attribute given, the colour ramp's stops as pairs" do
      assert config(
               bounds: [-30.5, 10, 40, 60.25],
               particles: 12_000,
               speed_factor: 2,
               trail: 0.9,
               particle_size: 3,
               opacity: 0.5,
               color_ramp: [{0, "#3288bd"}, {10.5, "#FEE08B"}, {30, "#d53e4f80"}],
               before_id: "labels",
               min_zoom: 2,
               max_zoom: 9,
               events: ["flow:error"]
             ) == %{
               "id" => "wind",
               "mapId" => "map",
               "field" => "/fields/wind.png",
               "bounds" => [-30.5, 10, 40, 60.25],
               "uRange" => [-20, 20],
               "vRange" => [-20, 20],
               "particles" => 12_000,
               "speedFactor" => 2,
               "trail" => 0.9,
               "particleSize" => 3,
               "opacity" => 0.5,
               "colorRamp" => [[0, "#3288bd"], [10.5, "#FEE08B"], [30, "#d53e4f80"]],
               "beforeId" => "labels",
               "minZoom" => 2,
               "maxZoom" => 9,
               "events" => ["flow:error"]
             }
    end

    test "takes a field across the antimeridian, east of 180" do
      assert config(bounds: [120, -60, 300, 60])["bounds"] == [120, -60, 300, 60]
    end

    # `bounds` are the outer edges of the pixels: those of a grid with points
    # on the poles and at 180°W lie half a cell beyond them (#111).
    test "takes the edges of a grid with points on the poles and at 180°W, up to 5 degrees out" do
      for bounds <- [
            # 1° (GFS): 360 by 181 points
            [-180.5, -90.5, 179.5, 90.5],
            # 0.25° (GFS, ERA5): 1440 by 721 points
            [-180.125, -90.125, 179.875, 90.125],
            # 2.5° (NCEP/NCAR reanalysis): 144 by 73 points
            [-181.25, -91.25, 178.75, 91.25],
            # the margin's limits
            [-185, -95, 175, 95]
          ] do
        assert config(bounds: bounds)["bounds"] == bounds
      end
    end

    test "takes every bounds its docs give" do
      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
        Code.fetch_docs(MaplibreX.Components.FlowLayer)

      [function_doc] =
        for {{:function, :flow_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc

      number = ~S"-?\d+(?:\.\d+)?"

      documented =
        ~r/\[(#{number}), (#{number}), (#{number}), (#{number})\]/
        |> Regex.scan(moduledoc <> function_doc, capture: :all_but_first)
        |> Enum.map(fn values -> Enum.map(values, &elem(Float.parse(&1), 0)) end)

      assert [-180.5, -90.5, 179.5, 90.5] in documented

      for bounds <- documented do
        assert config(bounds: bounds)["bounds"] == bounds
      end
    end

    test "renders the class on the element" do
      assert render_flow(class: "wind-layer") =~ ~s(class="wind-layer")
    end
  end

  describe "presets" do
    test "wind_flow: a ramp over 0 to 30 (m/s), 8000 particles" do
      assert %{
               "particles" => 8000,
               "speedFactor" => 4.0,
               "trail" => 0.97,
               "particleSize" => 1.5,
               "opacity" => 0.9,
               "colorRamp" => [
                 [0, "#3288bd"],
                 [3, "#66c2a5"],
                 [6, "#abdda4"],
                 [9, "#e6f598"],
                 [12, "#fee08b"],
                 [15, "#fdae61"],
                 [20, "#f46d43"],
                 [30, "#d53e4f"]
               ]
             } = config(preset: "wind_flow")
    end

    test "ocean_currents: a ramp over 0 to 2 (m/s), 10000 faster-drawn particles" do
      rendered = config(preset: "ocean_currents")

      assert Map.take(rendered, ~w(particles speedFactor trail particleSize opacity)) == %{
               "particles" => 10_000,
               "speedFactor" => 40.0,
               "trail" => 0.97,
               "particleSize" => 1.5,
               "opacity" => 0.9
             }

      assert rendered["colorRamp"] == [
               [0.0, "#253494"],
               [0.25, "#2c7fb8"],
               [0.5, "#41b6c4"],
               [1.0, "#a1dab4"],
               [2.0, "#ffffcc"]
             ]
    end

    test "an attribute given overrides the preset's value, the others keep it" do
      rendered = config(preset: "wind_flow", particles: 2000, color_ramp: [{0, "#000"}])

      assert rendered["particles"] == 2000
      assert rendered["colorRamp"] == [[0, "#000"]]
      assert rendered["trail"] == 0.97
    end

    test "a preset is not rendered: the hook gets its values" do
      refute Map.has_key?(config(preset: "ocean_currents"), "preset")
    end

    test "an unknown preset raises, naming the presets there are" do
      message = error(preset: "jet_stream")

      assert message =~ ~s(<.flow_layer id="wind">)
      assert message =~ ~s("jet_stream")
      assert message =~ ~s("wind_flow")
      assert message =~ ~s("ocean_currents")
    end
  end

  describe "invalid attributes raise when the component renders" do
    test "a field that is not a non-empty string" do
      assert error(field: "") =~ "field must be the URL of the field image"
      assert error(field: :wind) =~ "field must be the URL of the field image"
    end

    test "bounds that are not [west, south, east, north]" do
      for bounds <- [
            [0, 0, 10],
            [0, 0, 10, "60"],
            [10, 0, 0, 60],
            [0, 60, 10, 0],
            [-190, 0, 10, 60],
            [-185.01, 0, 10, 60],
            [0, -95.01, 10, 60],
            [0, 0, 10, 95.01],
            [-180, -90, 190, 90],
            # longitude and latitude swapped
            [-90, -180, 90, 180]
          ] do
        assert error(bounds: bounds) =~ "bounds must be [west, south, east, north]",
               "#{inspect(bounds)} did not raise"
      end
    end

    test "ranges that are not [min, max] with min under max" do
      assert error(u_range: [10, -10]) =~ "u_range must be [min, max]"
      assert error(v_range: [0]) =~ "v_range must be [min, max]"
      assert error(v_range: [1, 1]) =~ "v_range must be [min, max]"
    end

    test "a particle count that is not an integer from 1 to 1000000" do
      for particles <- [0, 1_000_001, 10.5, "100"] do
        assert error(particles: particles) =~ "particles must be an integer from 1 to 1000000"
      end
    end

    test "numbers out of their ranges" do
      assert error(speed_factor: -1) =~ "speed_factor must be a number of 0 or more"
      assert error(trail: 1) =~ "trail must be a number from 0 to under 1"
      assert error(trail: -0.1) =~ "trail must be a number from 0 to under 1"
      assert error(particle_size: 0) =~ "particle_size must be a number over 0, up to 64"
      assert error(particle_size: 65) =~ "particle_size must be a number over 0, up to 64"
      assert error(opacity: 1.5) =~ "opacity must be a number from 0 to 1"
    end

    test "a colour ramp that is not stops of {speed, hex colour}, by increasing speed" do
      for ramp <- [
            [],
            [{0, "red"}],
            [[0, "#fff"]],
            [{"0", "#fff"}],
            [{0, "#fff"}, {0, "#000"}],
            [{5, "#fff"}, {1, "#000"}],
            "#fff"
          ] do
        assert error(color_ramp: ramp) =~ "color_ramp must be a list of {speed, color} stops",
               "#{inspect(ramp)} did not raise"
      end
    end

    test "the error names the component and the value" do
      message = error(opacity: 2)

      assert message =~ ~s(<.flow_layer id="wind">)
      assert message =~ "got: 2"
    end
  end
end
