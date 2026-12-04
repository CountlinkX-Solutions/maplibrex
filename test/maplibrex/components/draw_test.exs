defmodule MaplibreX.Components.DrawTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components

  # `<.draw>` (#121) renders an element for DrawHook, which draws with Terra
  # Draw, and its config: the mode to draw in and the modes to set up, as
  # strings, which the hook passes to Terra Draw as mode names. A mode the
  # component does not have raises when it renders, as the other attributes
  # with invalid values do.

  @all ~w(polygon rectangle circle line point select)

  defp render_draw(assigns) do
    assigns
    |> Map.put(:__changed__, nil)
    |> draw()
    |> rendered_to_string()
  end

  # The `data-config` of `html`, decoded.
  defp config(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  defp base(extra \\ %{}), do: Map.merge(%{id: "geofences", map_id: "map"}, extra)

  describe "draw/1" do
    test "renders a hidden element for DrawHook" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.draw id="geofences" map_id="map" />
        """)

      assert html =~ ~s(id="geofences")
      assert html =~ ~s(phx-hook="DrawHook")
      assert html =~ ~s(style="display: none;")
    end

    test "draws in no mode and sets up every mode, in their order, by default" do
      assert config(render_draw(base())) == %{
               "id" => "geofences",
               "mapId" => "map",
               "mode" => nil,
               "modes" => @all,
               "styles" => %{},
               "events" => []
             }
    end

    test "takes the mode and the modes as atoms or strings, and renders them as strings" do
      html = render_draw(base(%{mode: :circle, modes: [:polygon, "circle", :select]}))
      assert %{"mode" => "circle", "modes" => ["polygon", "circle", "select"]} = config(html)

      html = render_draw(base(%{mode: "select", modes: ["polygon", :select]}))
      assert %{"mode" => "select", "modes" => ["polygon", "select"]} = config(html)
    end

    test "draws in no mode with mode nil" do
      assert %{"mode" => nil} = config(render_draw(base(%{mode: nil, modes: [:polygon]})))
    end

    test "sets up a mode given twice once" do
      assert %{"modes" => ["polygon", "select"]} =
               config(render_draw(base(%{modes: [:polygon, :select, "polygon"]})))
    end

    test "renders the events to push" do
      html = render_draw(base(%{events: ["draw:created", "draw:deleted"]}))
      assert %{"events" => ["draw:created", "draw:deleted"]} = config(html)
    end

    test "takes draw:started and draw:cancelled in a list (#176)" do
      html = render_draw(base(%{events: ["draw:started", "draw:cancelled", "draw:created"]}))
      assert %{"events" => ["draw:started", "draw:cancelled", "draw:created"]} = config(html)
    end

    test "raises for a mode it does not have, naming those it has" do
      error = assert_raise ArgumentError, fn -> render_draw(base(%{mode: :freehand})) end

      assert error.message =~ ~s(<.draw id="geofences">)
      assert error.message =~ "mode must be nil or one of its modes"
      assert error.message =~ ":freehand"
      assert error.message =~ ":polygon, :rectangle, :circle, :line, :point, :select"
    end

    test "raises for a mode it has that is not in modes" do
      error =
        assert_raise ArgumentError, fn ->
          render_draw(base(%{mode: :circle, modes: [:polygon, :select]}))
        end

      assert error.message =~ ~s(<.draw id="geofences">)
      assert error.message =~ ":circle"
      assert error.message =~ ":polygon, :select"
    end

    test "raises for modes with a mode it does not have" do
      error =
        assert_raise ArgumentError, fn -> render_draw(base(%{modes: [:polygon, "lasso"]})) end

      assert error.message =~ ~s(<.draw id="geofences">)
      assert error.message =~ "modes must be a non-empty list of"
      assert error.message =~ ~s("lasso")
    end

    test "raises for modes that are not a non-empty list" do
      for modes <- [[], :polygon, nil] do
        error = assert_raise ArgumentError, fn -> render_draw(base(%{modes: modes})) end
        assert error.message =~ "modes must be a non-empty list of"
      end
    end

    test "raises for an event it does not push" do
      assert_raise ArgumentError, ~r/draw:drawn/, fn ->
        render_draw(base(%{events: ["draw:drawn"]}))
      end
    end
  end

  describe "draw/1 features" do
    # `features` (#121): the shapes the LiveView gives the drawing to show
    # and edit, rendered in `data-features`, apart from `data-config`, so that
    # LiveView sends them again only when they change. Each is a GeoJSON
    # Feature with an id of the LiveView's (an integer or a string) and a
    # geometry its mode can draw; anything else raises when it renders.

    @square [[[0, 0], [1, 0], [1, 1], [0, 0]]]

    defp features(html) do
      [_, attribute] = Regex.run(~r/data-features="([^"]*)"/, html)

      attribute
      |> String.replace("&quot;", "\"")
      |> String.replace("&amp;", "&")
      |> Jason.decode!()
    end

    defp fence(id, extra \\ %{}) do
      Map.merge(
        %{
          "type" => "Feature",
          "id" => id,
          "geometry" => %{"type" => "Polygon", "coordinates" => @square},
          "properties" => %{"mode" => "polygon"}
        },
        extra
      )
    end

    defp raises(features, message) do
      error = assert_raise ArgumentError, fn -> render_draw(base(%{features: features})) end
      assert error.message =~ ~s(<.draw id="geofences">)
      assert error.message =~ message
      error
    end

    test "renders none by default, apart from the config" do
      html = render_draw(base())
      assert features(html) == []
      refute config(html) |> Map.has_key?("features")
    end

    test "renders the features as given, the LiveView's ids with them" do
      depot = %{
        "type" => "Feature",
        "id" => "depot",
        "geometry" => %{"type" => "Point", "coordinates" => [-3.7038, 40.4168]},
        "properties" => %{"mode" => "circle", "radius" => 500}
      }

      assert features(render_draw(base(%{features: [fence(42), depot]}))) == [fence(42), depot]
    end

    test "takes features with atom keys, as an application builds them, and without properties" do
      feature = %{
        type: "Feature",
        id: 7,
        geometry: %{type: "LineString", coordinates: [[0, 0], [1, 1]]}
      }

      assert features(render_draw(base(%{features: [feature]}))) == [
               %{
                 "type" => "Feature",
                 "id" => 7,
                 "geometry" => %{"type" => "LineString", "coordinates" => [[0, 0], [1, 1]]}
               }
             ]
    end

    test "takes a feature of a mode that is not in modes: it is shown, not edited" do
      html =
        render_draw(
          base(%{
            modes: [:polygon, :select],
            features: [fence(1, %{"properties" => %{"mode" => "rectangle"}})]
          })
        )

      assert [%{"id" => 1}] = features(html)
    end

    test "raises for features that is not a list" do
      raises(
        %{"type" => "FeatureCollection", "features" => []},
        "features must be a list of GeoJSON Features"
      )
    end

    test "raises for an item that is not a Feature" do
      raises([%{"type" => "Polygon", "coordinates" => @square}], "a GeoJSON Feature")
    end

    test "raises for a feature without an id, naming what to give" do
      raises([Map.delete(fence(nil), "id")], "has no id")
      raises([fence(nil)], "has no id")
    end

    test "raises for an id that is neither an integer nor a non-empty string" do
      raises([fence(1.5)], "an integer or a non-empty string, got: 1.5")
      raises([fence("")], ~s(got: ""))
    end

    test "raises for an id given twice, as an integer and as a string too" do
      raises([fence(42), fence(42)], "the id 42 more than once")
      raises([fence(42), fence("42")], ~s(the id "42" more than once))
    end

    test "raises for a geometry it cannot draw" do
      raises(
        [fence(1, %{"geometry" => %{"type" => "MultiPolygon", "coordinates" => [@square]}})],
        "a Polygon, a LineString or a Point"
      )

      raises([fence(1, %{"geometry" => nil})], "a Polygon, a LineString or a Point")

      raises(
        [fence(1, %{"geometry" => %{"type" => "Polygon", "coordinates" => @square ++ @square}})],
        "one ring, without holes"
      )
    end

    test "raises for a mode it does not have, or one that cannot draw the geometry" do
      raises([fence(1, %{"properties" => %{"mode" => "freehand"}})], ~s(mode "freehand"))

      raises(
        [fence(1, %{"properties" => %{"mode" => "line"}})],
        ~s(a Polygon, which mode "line" cannot draw)
      )
    end

    test "raises for a circle given as a Point without a radius in metres" do
      point = %{"type" => "Point", "coordinates" => [0, 0]}
      raises([fence(1, %{"geometry" => point, "properties" => %{"mode" => "circle"}})], "radius")

      raises(
        [fence(1, %{"geometry" => point, "properties" => %{"mode" => "circle", "radius" => -5}})],
        "radius"
      )
    end
  end

  describe "draw/1 styles" do
    # The styling attributes (#121), rendered in `data-config` as `styles`,
    # which the hook gives Terra Draw's modes; each one not given is left
    # out, so Terra Draw draws with its own default.

    @styles %{
      fill_color: "#ff0000",
      fill_opacity: 0.5,
      outline_color: "#880000",
      outline_width: 3,
      point_color: "#0000ff",
      point_radius: 8,
      selected_color: "#ffaa00",
      handle_color: "#222222"
    }

    test "renders none by default" do
      assert %{"styles" => %{}} = config(render_draw(base()))
    end

    test "renders the styles given, and leaves out those not given" do
      assert config(render_draw(base(@styles)))["styles"] == %{
               "fillColor" => "#ff0000",
               "fillOpacity" => 0.5,
               "outlineColor" => "#880000",
               "outlineWidth" => 3,
               "pointColor" => "#0000ff",
               "pointRadius" => 8,
               "selectedColor" => "#ffaa00",
               "handleColor" => "#222222"
             }

      assert config(render_draw(base(%{fill_color: "teal", point_radius: 6.5})))["styles"] ==
               %{"fillColor" => "teal", "pointRadius" => 6.5}
    end

    test "raises for a colour that is not a non-empty string" do
      for {attr, value} <- [fill_color: "", outline_color: 123, selected_color: :red] do
        error = assert_raise ArgumentError, fn -> render_draw(base(%{attr => value})) end
        assert error.message =~ ~s(<.draw id="geofences">: #{attr} must be a CSS colour)
      end
    end

    test "raises for an opacity outside 0 to 1, or that is not a number" do
      for value <- [-0.1, 1.5, "0.5"] do
        assert_raise ArgumentError, ~r/fill_opacity must be a number from 0 to 1/, fn ->
          render_draw(base(%{fill_opacity: value}))
        end
      end
    end

    test "raises for a width or a radius that is negative, or not a number" do
      for {attr, value} <- [outline_width: -1, point_radius: "8px"] do
        error = assert_raise ArgumentError, fn -> render_draw(base(%{attr => value})) end
        assert error.message =~ "#{attr} must be a number of pixels, 0 or more"
      end
    end
  end

  describe "draw/1 toolbar (#175)" do
    # `toolbar` puts a toolbar on the map, in the corner it names: a button
    # for each mode of `modes`, and one that cancels the shape under way.
    # Its labels are rendered in the config, in English unless
    # `toolbar_labels` gives others. Without `mode`, the toolbar sets the
    # mode in the browser (`setsMode`); with it, the LiveView does, and the
    # toolbar asks it with draw:mode_changed.

    @english %{
      "polygon" => "Draw a polygon",
      "rectangle" => "Draw a rectangle",
      "circle" => "Draw a circle",
      "line" => "Draw a line",
      "point" => "Draw a point",
      "select" => "Select, move and delete shapes",
      "cancel" => "Cancel the shape being drawn"
    }

    test "renders no toolbar by default: the config is as before" do
      refute Map.has_key?(config(render_draw(base())), "toolbar")
      refute Map.has_key?(config(render_draw(base(%{mode: :polygon}))), "toolbar")
    end

    test "renders its corner, the labels of its modes and of cancel, in English, and that it sets the mode" do
      html = render_draw(base(%{modes: [:polygon, :circle, :select], toolbar: "top-left"}))

      assert config(html)["mode"] == nil

      assert config(html)["toolbar"] == %{
               "position" => "top-left",
               "setsMode" => true,
               "labels" => Map.take(@english, ~w(polygon circle select cancel))
             }
    end

    test "takes each of the four corners" do
      for corner <- ~w(top-left top-right bottom-left bottom-right) do
        assert %{"position" => ^corner} = config(render_draw(base(%{toolbar: corner})))["toolbar"]
      end
    end

    test "has an English label for every mode" do
      assert config(render_draw(base(%{toolbar: "top-right"})))["toolbar"]["labels"] == @english
    end

    test "takes other labels, by mode or cancel, as atoms or strings: the others stay English" do
      labels = %{:polygon => "Dibujar un polígono", "cancel" => "Cancelar", select: "Seleccionar"}

      html =
        render_draw(
          base(%{modes: [:polygon, :select], toolbar: "top-left", toolbar_labels: labels})
        )

      assert config(html)["toolbar"]["labels"] == %{
               "polygon" => "Dibujar un polígono",
               "select" => "Seleccionar",
               "cancel" => "Cancelar"
             }
    end

    test "with mode, even nil, leaves the mode to the LiveView: the toolbar asks for it" do
      for mode <- [nil, :polygon] do
        html =
          render_draw(base(%{mode: mode, toolbar: "top-left", events: ["draw:mode_changed"]}))

        assert %{"setsMode" => false} = config(html)["toolbar"]
      end
    end

    test "takes draw:mode_changed in events" do
      html = render_draw(base(%{events: ["draw:mode_changed", "draw:created"]}))
      assert %{"events" => ["draw:mode_changed", "draw:created"]} = config(html)
    end

    test "with mode, a toolbar and events={:all}, renders: :all pushes draw:mode_changed (#202)" do
      html = render_draw(base(%{mode: :polygon, toolbar: "top-left", events: :all}))

      assert %{"events" => "all", "toolbar" => %{"setsMode" => false}} = config(html)
    end

    test "raises with mode and a toolbar when events does not name draw:mode_changed" do
      for events <- [nil, [], ["draw:created"]] do
        error =
          assert_raise ArgumentError, fn ->
            render_draw(base(%{mode: nil, toolbar: "top-left", events: events}))
          end

        assert error.message =~ ~s(<.draw id="geofences">)
        assert error.message =~ ~s(add "draw:mode_changed" to events)
        assert error.message =~ "leave mode out"
      end
    end

    test "raises for a toolbar that is not one of the four corners" do
      for value <- ["middle", :top_left, true, ""] do
        error = assert_raise ArgumentError, fn -> render_draw(base(%{toolbar: value})) end
        assert error.message =~ ~s(<.draw id="geofences">: toolbar must be nil or one of)
        assert error.message =~ ~s("top-left", "top-right", "bottom-left", "bottom-right")
      end
    end

    test "raises for labels of something it has no button for, or that are not non-empty strings" do
      error =
        assert_raise ArgumentError, fn ->
          render_draw(base(%{toolbar: "top-left", toolbar_labels: %{freehand: "Freehand"}}))
        end

      assert error.message =~ ~s(<.draw id="geofences">: toolbar_labels has :freehand)
      assert error.message =~ ":polygon, :rectangle, :circle, :line, :point, :select, :cancel"

      for labels <- [%{polygon: ""}, %{cancel: :cancel}, [polygon: "Polygon"]] do
        error =
          assert_raise ArgumentError, fn ->
            render_draw(base(%{toolbar: "top-left", toolbar_labels: labels}))
          end

        assert error.message =~
                 "toolbar_labels must be a map of mode, or :cancel, to a non-empty string"
      end
    end
  end
end
