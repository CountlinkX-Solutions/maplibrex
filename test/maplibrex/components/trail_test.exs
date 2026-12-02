defmodule MaplibreX.Components.TrailTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components

  # `<.trail>` (#140): the last positions of a marker, kept in the browser
  # and drawn as a line. The component renders the hook's config; the hook
  # keeps the positions (assets/test/trail-hook.test.ts).

  defp config(assigns) do
    html =
      %{id: "truck-trail", map_id: "map", marker: "truck"}
      |> Map.merge(assigns)
      |> Map.put(:__changed__, nil)
      |> MaplibreX.Components.Trail.trail()
      |> rendered_to_string()

    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  describe "trail/1" do
    test "renders a hidden element with the TrailHook" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.trail id="truck-trail" map_id="map" marker="truck" />
        """)

      assert html =~ ~s(id="truck-trail")
      assert html =~ ~s(phx-hook="TrailHook")
      assert html =~ ~s(style="display: none;")
    end

    test "gives the hook its id, map, marker and 100 points by default" do
      assert config(%{}) == %{
               "id" => "truck-trail",
               "mapId" => "map",
               "marker" => "truck",
               "maxPoints" => 100,
               "paint" => %{},
               "layout" => %{}
             }
    end

    test "gives the hook its bounds, paint and layer attributes" do
      assert config(%{
               max_points: 50,
               max_age: 30,
               max_distance: 2_000.5,
               paint: %{"line-color" => "#2563eb", "line-width" => 3},
               layout: %{"line-cap" => "round"},
               filter: ["==", ["id"], "truck"],
               min_zoom: 4,
               max_zoom: 18,
               before_id: "labels"
             }) == %{
               "id" => "truck-trail",
               "mapId" => "map",
               "marker" => "truck",
               "maxPoints" => 50,
               "maxAge" => 30,
               "maxDistance" => 2_000.5,
               "paint" => %{"line-color" => "#2563eb", "line-width" => 3},
               "layout" => %{"line-cap" => "round"},
               "filter" => ["==", ["id"], "truck"],
               "minZoom" => 4,
               "maxZoom" => 18,
               "beforeId" => "labels"
             }
    end

    test "follows the points of a geojson layer instead, with layer" do
      config = config(%{marker: nil, layer: "fleet"})
      assert config["layer"] == "fleet"
      refute Map.has_key?(config, "marker")
    end

    test "raises without a marker or a layer to follow" do
      for {marker, layer} <- [{nil, nil}, {"", nil}, {nil, ""}] do
        error = assert_raise ArgumentError, fn -> config(%{marker: marker, layer: layer}) end

        assert error.message =~
                 ~s(<.trail id="truck-trail">: give it marker, the id of the <.marker> to follow, ) <>
                   "or layer, the id of the <.geojson_layer> whose points to follow"
      end
    end

    test "raises with both a marker and a layer" do
      error = assert_raise ArgumentError, fn -> config(%{marker: "truck", layer: "fleet"}) end

      assert error.message =~
               ~s(<.trail id="truck-trail">: give it marker or layer, not both, ) <>
                 ~s(got: marker="truck" and layer="fleet")
    end

    test "raises for max_points that is not an integer of 2 or more" do
      for max_points <- [1, 0, -3, 50.0, "50", nil] do
        error = assert_raise ArgumentError, fn -> config(%{max_points: max_points}) end

        assert error.message =~
                 ~s(<.trail id="truck-trail">: max_points must be an integer of 2 or more)

        assert error.message =~ inspect(max_points)
      end
    end

    test "raises for max_age or max_distance that is not a positive number" do
      for {attribute, unit} <- [max_age: "seconds", max_distance: "metres"],
          value <- [0, -5, "100", [100]] do
        error = assert_raise ArgumentError, fn -> config(%{attribute => value}) end

        assert error.message =~
                 ~s(<.trail id="truck-trail">: #{attribute} must be a positive number of #{unit}, or nil)

        assert error.message =~ inspect(value)
      end
    end

    test "the docs describe every attribute" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(MaplibreX.Components.Trail)
      [doc] = for {{:function, :trail, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc

      for attribute <-
            ~w(id map_id marker layer max_points max_age max_distance paint layout filter min_zoom max_zoom before_id) do
        assert doc =~ "`#{attribute}`"
      end
    end
  end
end
