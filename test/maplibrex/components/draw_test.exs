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
end
