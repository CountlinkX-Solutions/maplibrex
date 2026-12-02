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

  describe "image/1 with an animation" do
    @pulse %{url: nil, animation: :pulse}

    test "renders the pulse with its defaults, and no url" do
      assert config(@pulse) == %{
               "id" => "truck",
               "mapId" => "map",
               "animation" => %{
                 "type" => "pulse",
                 "color" => "#3FB1CE",
                 "size" => 64,
                 "period" => 1000
               },
               "sdf" => false,
               "pixelRatio" => 1,
               "events" => []
             }
    end

    test "renders the color, size, period and pixel_ratio given" do
      assert %{
               "animation" => %{
                 "type" => "pulse",
                 "color" => "#ef4444",
                 "size" => 96,
                 "period" => 1500
               },
               "pixelRatio" => 2
             } =
               config(
                 Map.merge(@pulse, %{color: "#ef4444", size: 96, period: 1500, pixel_ratio: 2})
               )
    end

    test "raises for a url and an animation together" do
      message = error(animation: :pulse)
      assert message =~ "url or an animation, not both"
      assert message =~ ~s("/images/truck.png")
      assert message =~ ":pulse"
    end

    test "raises for neither a url nor an animation" do
      assert error(url: nil) =~ "needs a url or an animation"
    end

    test "raises for an animation it does not have, naming the ones it has" do
      for animation <- [:sparkle, "pulse", 1] do
        message = error(%{@pulse | animation: animation})
        assert message =~ "animation must be one of :pulse"
        assert message =~ inspect(animation)
      end
    end

    test "raises for color, size or period without an animation" do
      for {name, value} <- [color: "#ef4444", size: 96, period: 1500] do
        message = error(%{name => value})
        assert message =~ "#{name} is an option of an animation"
        assert message =~ inspect(value)
      end
    end

    test "raises for width and height, or sdf, with an animation" do
      assert error(Map.merge(@pulse, %{width: 24, height: 24})) =~
               "width and height are for an image from a url"

      assert error(Map.put(@pulse, :sdf, true)) =~ "sdf is for an image from a url"
    end

    test "raises for a color that is not in hexadecimal" do
      for color <- ["red", "#ef444", 42] do
        message = error(Map.put(@pulse, :color, color))
        assert message =~ "color must be a colour in hexadecimal"
        assert message =~ inspect(color)
      end
    end

    test "raises for a size that is not an integer from 1 to 512" do
      for size <- [0, 513, 32.5, "64"] do
        assert error(Map.put(@pulse, :size, size)) =~ "size must be an integer from 1 to 512"
      end
    end

    test "raises for a period that is not a number over 0" do
      for period <- [0, -100, "1000"] do
        assert error(Map.put(@pulse, :period, period)) =~ "period must be a number over 0"
      end
    end
  end
end
