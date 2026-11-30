defmodule MaplibreX.Components.SkyTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components

  # MapLibre's sky properties, with the defaults of its style specification
  # (maplibre-gl 5 and 6): what the component renders for each attribute not
  # given (#14).
  @defaults %{
    "sky-color" => "#88C6FC",
    "horizon-color" => "#ffffff",
    "fog-color" => "#ffffff",
    "fog-ground-blend" => 0.5,
    "horizon-fog-blend" => 0.8,
    "sky-horizon-blend" => 0.8,
    "atmosphere-blend" => 0.8
  }

  @colors [:sky_color, :horizon_color, :fog_color]
  @blends [:fog_ground_blend, :horizon_fog_blend, :sky_horizon_blend, :atmosphere_blend]

  # The sky element's data-config, decoded.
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

  # `<.sky map_id="map" />` with `attrs` as its attributes.
  defp render_sky(attrs) do
    assigns = Map.merge(%{map_id: "map", __changed__: nil}, Map.new(attrs))
    rendered_to_string(sky(assigns))
  end

  describe "sky/1" do
    test "renders a hidden element for SkyHook, one per map" do
      assigns = %{map_id: "test-map"}

      html =
        rendered_to_string(~H"""
        <.sky map_id={@map_id} />
        """)

      assert html =~ ~s(id="sky-test-map")
      assert html =~ ~s(phx-hook="SkyHook")
      assert html =~ ~s(style="display: none;")
    end

    test "declares MapLibre's sky properties as its attributes, and none of Mapbox's" do
      attrs = MaplibreX.Components.Sky.__components__().sky.attrs |> Enum.map(& &1.name)

      assert Enum.sort(attrs) ==
               Enum.sort([:map_id, :events] ++ @colors ++ @blends)
    end

    test "renders every MapLibre sky property, with MapLibre's default for each attribute not given" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.sky map_id="map" />
        """)

      assert config_of(html) == %{"mapId" => "map", "sky" => @defaults, "events" => []}
    end

    test "renders each attribute as its MapLibre property" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.sky
          map_id="map"
          sky_color="#199EF3"
          horizon_color="rgba(255, 255, 255, 0.9)"
          fog_color="#0000ff"
          fog_ground_blend={0.25}
          horizon_fog_blend={0.4}
          sky_horizon_blend={0.6}
          atmosphere_blend={0.9}
        />
        """)

      assert config_of(html)["sky"] == %{
               "sky-color" => "#199EF3",
               "horizon-color" => "rgba(255, 255, 255, 0.9)",
               "fog-color" => "#0000ff",
               "fog-ground-blend" => 0.25,
               "horizon-fog-blend" => 0.4,
               "sky-horizon-blend" => 0.6,
               "atmosphere-blend" => 0.9
             }
    end

    test "renders MapLibre's default for an attribute given nil" do
      nils = Map.new(@colors ++ @blends, &{&1, nil})

      assert config_of(render_sky(nils))["sky"] == @defaults
    end

    test "takes the blends 0 and 1, as integers too" do
      sky =
        config_of(render_sky(fog_ground_blend: 0, horizon_fog_blend: 1, atmosphere_blend: 1.0))[
          "sky"
        ]

      assert sky["fog-ground-blend"] == 0
      assert sky["horizon-fog-blend"] == 1
      assert sky["atmosphere-blend"] == 1.0
    end

    test "passes expressions to MapLibre as they are" do
      fade = ["interpolate", ["linear"], ["zoom"], 0, 1, 10, 1, 12, 0]
      color = ["interpolate", ["linear"], ["zoom"], 0, "#88C6FC", 10, "#199EF3"]

      sky = config_of(render_sky(atmosphere_blend: fade, sky_color: color))["sky"]

      assert sky["atmosphere-blend"] == fade
      assert sky["sky-color"] == color
    end

    test "raises for a color that is neither a string nor an expression" do
      for attr <- @colors, value <- [12, :blue, %{"stops" => []}, false] do
        error = assert_raise ArgumentError, fn -> render_sky([{attr, value}]) end

        assert error.message ==
                 ~s(<.sky map_id="map">: #{attr} must be a color, as a string, ) <>
                   "or an expression, as a list, got: #{inspect(value)}"
      end
    end

    test "raises for a blend that is not a number from 0 to 1 or an expression" do
      for attr <- @blends, value <- [-0.1, 1.5, 2, "0.5", :half, false] do
        error = assert_raise ArgumentError, fn -> render_sky([{attr, value}]) end

        assert error.message ==
                 ~s(<.sky map_id="map">: #{attr} must be a number from 0 to 1, ) <>
                   "or an expression, as a list, got: #{inspect(value)}"
      end
    end
  end
end
