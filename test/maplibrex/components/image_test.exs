defmodule MaplibreX.Components.ImageTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components

  @required %{id: "truck", map_id: "map", url: "/images/truck.png"}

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

  # `<.image>` with the required attributes and `attrs` over them.
  defp render_image(attrs) do
    assigns = @required |> Map.merge(Map.new(attrs)) |> Map.put(:__changed__, nil)
    rendered_to_string(image(assigns))
  end

  defp config(attrs \\ %{}), do: config_of(render_image(attrs))

  # The ArgumentError message rendering `attrs` raises.
  defp error(attrs) do
    assert_raise(ArgumentError, fn -> render_image(attrs) end).message
  end

  describe "image/1" do
    test "renders a hidden element for its hook, under its id" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.image id="truck" map_id="map" url="/images/truck.png" />
        """)

      assert html =~ ~s(id="truck")
      assert html =~ ~s(phx-hook="ImageHook")
      assert html =~ "display:none"
    end

    test "renders its url, and the defaults: no sdf, a pixel ratio of 1, no events" do
      assert config() == %{
               "id" => "truck",
               "mapId" => "map",
               "url" => "/images/truck.png",
               "sdf" => false,
               "pixelRatio" => 1,
               "events" => []
             }
    end

    test "renders sdf, pixel_ratio, and width and height when given" do
      assert config(
               url: "/icons/truck.svg",
               width: 24,
               height: 16,
               sdf: true,
               pixel_ratio: 2
             ) == %{
               "id" => "truck",
               "mapId" => "map",
               "url" => "/icons/truck.svg",
               "width" => 24,
               "height" => 16,
               "sdf" => true,
               "pixelRatio" => 2,
               "events" => []
             }

      assert config(pixel_ratio: 1.5)["pixelRatio"] == 1.5
    end

    test "renders image:error in its events" do
      assert config(events: ["image:error"])["events"] == ["image:error"]
    end

    test "raises without a url, or with one that is not a non-empty string" do
      for url <- [nil, "", 42] do
        message = error(url: url)
        assert message =~ ~s(<.image id="truck">)
        assert message =~ "url"
        assert message =~ inspect(url)
      end
    end

    test "raises for a width without a height, or a height without a width" do
      assert error(width: 24) =~ "width and height"
      assert error(height: 24) =~ "width and height"
    end

    test "raises for a width or a height that is not a positive integer" do
      for {width, height} <- [{0, 24}, {24, -1}, {24.5, 24}, {"24", 24}] do
        message = error(width: width, height: height)
        assert message =~ "positive integers"
        assert message =~ inspect(width) or message =~ inspect(height)
      end
    end

    test "raises for an SVG without a width and a height, which it has no pixel size for" do
      for url <- [
            "/icons/truck.svg",
            "/icons/truck.SVG?v=2",
            "https://cdn.example.com/truck.svg#icon",
            "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>"
          ] do
        message = error(url: url)
        assert message =~ "SVG"
        assert message =~ "width and height"
      end

      assert config(url: "/icons/truck.svg", width: 24, height: 24)["url"] == "/icons/truck.svg"
      assert config(url: "/icons/svg/truck.png")["url"] == "/icons/svg/truck.png"
    end

    test "raises for an sdf that is not a boolean" do
      assert error(sdf: "true") =~ "sdf must be true or false"
    end

    test "raises for a pixel_ratio that is not a number over 0" do
      for ratio <- [0, -1, "2"] do
        assert error(pixel_ratio: ratio) =~ "pixel_ratio must be a number over 0"
      end
    end

    test "takes nil for sdf and pixel_ratio as not given" do
      assert %{"sdf" => false, "pixelRatio" => 1} = config(sdf: nil, pixel_ratio: nil)
    end
  end
end
