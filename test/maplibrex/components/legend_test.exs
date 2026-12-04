defmodule MaplibreX.Components.LegendTest do
  use ExUnit.Case, async: true

  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.Legend

  # The `data-config` of the first element in `html`, decoded.
  defp config(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  # The text of each element of `html` with class `class`, in order, without tags.
  defp texts(html, class) do
    ~r/<(\w+)[^>]*class="[^"]*\b#{class}\b[^"]*"[^>]*>(.*?)<\/\1>/s
    |> Regex.scan(html, capture: :all_but_first)
    |> Enum.map(fn [_tag, inner] -> inner |> String.replace(~r/<[^>]*>/, "") |> String.trim() end)
  end

  # The opening tags of `html` whose class has `class`.
  defp tags(html, class) do
    ~r/<\w+[^>]*class="[^"]*\b#{class}\b[^"]*"[^>]*>/ |> Regex.scan(html) |> List.flatten()
  end

  defp fleet(assigns \\ %{}) do
    assigns = Map.merge(%{id: "legend", position: "bottom-left", collapsible: false}, assigns)

    rendered_to_string(~H"""
    <.legend id={@id} map_id="map" position={@position} title="Fleet" collapsible={@collapsible}>
      <:item color="#ef4444" label="Alert" />
      <:item color="#22c55e" shape={:line} label="On route" />
      <:item label="Vehicle"><img src="/truck.png" alt="" /></:item>
      <:gradient colors={["#fef3c7", "#f97316", "#b91c1c"]} from="0 km/h" to="120 km/h" label="Speed" />
    </.legend>
    """)
  end

  describe "legend/1" do
    test "renders a hidden element with its hook and config, and the legend in its content element" do
      html = fleet()

      assert html =~
               ~r/^<div id="legend" phx-hook="LegendHook" data-config="[^"]*" style="display: none;">/

      assert config(html) == %{
               "id" => "legend",
               "mapId" => "map",
               "position" => "bottom-left",
               "events" => []
             }

      assert html =~
               ~r/style="display: none;">\s*<div id="legend-content" class="maplibrex-legend">/
    end

    test "goes in the bottom-left corner unless given a position" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map"><:item color="red" label="Alert" /></.legend>
        """)

      assert config(html)["position"] == "bottom-left"
    end

    test "takes each of the four corners" do
      for position <- ~w(top-left top-right bottom-left bottom-right) do
        assert config(fleet(%{position: position}))["position"] == position
      end
    end

    test "renders its title as a heading, which names the list" do
      html = fleet()

      assert html =~ ~r/<h2 id="legend-title" class="maplibrex-legend-title">\s*Fleet\s*<\/h2>/

      assert html =~
               ~r/<ul id="legend-items" class="maplibrex-legend-items" role="list" aria-labelledby="legend-title">/
    end

    test "renders no heading without a title, and a list that names nothing" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map"><:item color="red" label="Alert" /></.legend>
        """)

      refute html =~ "<h2"

      empty =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map" title=""><:item color="red" label="Alert" /></.legend>
        """)

      assert empty == html
      refute html =~ "aria-labelledby"
      # `list-style: none` drops the list semantics in Safari unless the role is given.
      assert html =~ ~r/<ul id="legend-items" class="maplibrex-legend-items" role="list">/
    end

    test "renders each entry as an item of the list, the items first" do
      html = fleet()

      assert length(Regex.scan(~r/<li /, html)) == 4
      assert texts(html, "maplibrex-legend-label") == ["Alert", "On route", "Vehicle", "Speed"]
    end

    test "draws a colour as a square, unless shape says a circle or a line" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map">
          <:item color="#ef4444" label="Square" />
          <:item color="#22c55e" shape={:circle} label="Circle" />
          <:item color="rgb(0 0 255 / 0.5)" shape={:line} label="Line" />
          <:item color="#000" shape={:square} label="Square again" />
        </.legend>
        """)

      assert tags(html, "maplibrex-legend-shape") == [
               ~s(<span class="maplibrex-legend-shape maplibrex-legend-shape-square" style="background-color: #ef4444">),
               ~s(<span class="maplibrex-legend-shape maplibrex-legend-shape-circle" style="background-color: #22c55e">),
               ~s|<span class="maplibrex-legend-shape maplibrex-legend-shape-line" style="background-color: rgb(0 0 255 / 0.5)">|,
               ~s(<span class="maplibrex-legend-shape maplibrex-legend-shape-square" style="background-color: #000">)
             ]
    end

    test "shows an item's inner block as its swatch, and hides every swatch from assistive technology" do
      html = fleet()

      assert html =~
               ~r/<span class="maplibrex-legend-swatch maplibrex-legend-swatch-custom" aria-hidden="true">\s*<img src="\/truck.png" alt="">\s*<\/span>/

      assert tags(html, "maplibrex-legend-swatch") == [
               ~s(<span class="maplibrex-legend-swatch" aria-hidden="true">),
               ~s(<span class="maplibrex-legend-swatch" aria-hidden="true">),
               ~s(<span class="maplibrex-legend-swatch maplibrex-legend-swatch-custom" aria-hidden="true">)
             ]
    end

    test "draws a gradient's colours left to right, in their order, with its ends and label" do
      html = fleet()

      assert [gradient] = Regex.run(~r/<li class="maplibrex-legend-gradient">.*?<\/li>/s, html)
      assert texts(gradient, "maplibrex-legend-label") == ["Speed"]

      assert tags(gradient, "maplibrex-legend-ramp") == [
               ~s|<span class="maplibrex-legend-ramp" style="background-image: linear-gradient(to right, #fef3c7, #f97316, #b91c1c)" aria-hidden="true">|
             ]

      assert gradient =~
               ~r/<span class="maplibrex-legend-range">\s*<span>0 km\/h<\/span>\s*<span>120 km\/h<\/span>\s*<\/span>/
    end

    test "takes a gradient without ends or label" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map"><:gradient colors={["#fff", "#000"]} /></.legend>
        """)

      assert length(tags(html, "maplibrex-legend-ramp")) == 1
      assert tags(html, "maplibrex-legend-range") == []
      assert tags(html, "maplibrex-legend-label") == []
    end

    test "lists items and gradients in the order written within each, the items first" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map">
          <:gradient colors={["#fff", "#000"]} label="First gradient" />
          <:item color="red" label="One" />
          <:gradient colors={["#000", "#fff"]} label="Second gradient" />
          <:item color="blue" label="Two" />
        </.legend>
        """)

      assert texts(html, "maplibrex-legend-label") ==
               ["One", "Two", "First gradient", "Second gradient"]
    end

    test "renders a static heading when not collapsible" do
      refute fleet() =~ "<button"
    end

    test "with collapsible, its title is a button that opens and collapses the list" do
      html = fleet(%{collapsible: true})

      assert html =~
               ~r/<h2 id="legend-title" class="maplibrex-legend-title">\s*<button type="button" class="maplibrex-legend-toggle" aria-expanded="true" aria-controls="legend-items" data-legend-toggle>\s*<span>Fleet<\/span>\s*<svg [^>]*aria-hidden="true"/

      refute html =~ ~r/<ul [^>]*hidden/
    end
  end

  describe "legend/1, entries that hide and show layers (#177)" do
    test "renders an item with layers as a toggle button, pressed, with its layers and state" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map">
          <:item color="#ef4444" label="Zones" layers={["zones", "zone-outline"]} />
          <:item color="#22c55e" label="Routes" layers={["routes"]} visible={false} />
          <:item color="#000" label="Static" />
        </.legend>
        """)

      assert [zones, routes] =
               Regex.scan(~r/<button type="button" class="maplibrex-legend-entry"[^>]*>/, html)
               |> List.flatten()

      assert zones =~ ~s(aria-pressed="true")
      assert zones =~ ~s(data-legend-layers="[&quot;zones&quot;,&quot;zone-outline&quot;]")
      assert zones =~ ~s(data-legend-visible="true")
      assert routes =~ ~s(aria-pressed="false")
      assert routes =~ ~s(data-legend-layers="[&quot;routes&quot;]")
      assert routes =~ ~s(data-legend-visible="false")

      # The swatch and the label are in the button, which they name.
      assert html =~
               ~r/<button type="button" class="maplibrex-legend-entry"[^>]*>\s*<span class="maplibrex-legend-swatch"[^>]*>.*?<\/span>\s*<span class="maplibrex-legend-label">Zones<\/span>\s*<\/button>/s

      assert length(Regex.scan(~r/<button/, html)) == 2
    end

    test "renders its events in its config" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.legend id="legend" map_id="map" events={["legend:layer_toggled"]}>
          <:item color="red" label="Zones" layers={["zones"]} />
        </.legend>
        """)

      assert config(html)["events"] == ["legend:layer_toggled"]
    end
  end

  describe "legend/1 checks its attributes" do
    defp render_legend(assigns) do
      assigns =
        Map.merge(
          %{id: "legend", map_id: "map", item: [], gradient: [], __changed__: nil},
          assigns
        )

      assigns |> legend() |> rendered_to_string()
    end

    defp item(attrs), do: Map.merge(%{__slot__: :item, inner_block: nil}, attrs)

    defp block_item(attrs) do
      Map.merge(%{__slot__: :item, inner_block: fn _, _ -> "icon" end}, attrs)
    end

    defp gradient(attrs), do: Map.merge(%{__slot__: :gradient, inner_block: nil}, attrs)

    defp fails(assigns, message) do
      error = assert_raise ArgumentError, fn -> render_legend(assigns) end
      assert error.message =~ ~s(<.legend id="legend">: )
      assert error.message =~ message
      error
    end

    test "renders the entries given as slot maps, as an application's template gives them" do
      html =
        render_legend(%{
          item: [item(%{color: "red", label: "Alert"}), block_item(%{label: "Vehicle"})],
          gradient: [gradient(%{colors: ["#fff", "#000"], label: "Speed"})]
        })

      assert texts(html, "maplibrex-legend-label") == ["Alert", "Vehicle", "Speed"]
    end

    test "raises for a position that is not a corner" do
      error = fails(%{position: "middle"}, "position must be one of")
      assert error.message =~ ~s("top-left", "top-right", "bottom-left", "bottom-right")
      assert error.message =~ ~s(got: "middle")
    end

    test "raises for a shape it does not draw" do
      error = fails(%{item: [item(%{color: "red", label: "A", shape: :star})]}, "shape must be")
      assert error.message =~ ":square, :circle or :line"
      assert error.message =~ "got: :star"
    end

    test "raises for a shape given as a string" do
      fails(%{item: [item(%{color: "red", label: "A", shape: "circle"})]}, ~s(got: "circle"))
    end

    test "raises for a gradient with fewer than two colours" do
      for colors <- [[], ["#fff"], nil, "#fff"] do
        error = fails(%{gradient: [gradient(%{colors: colors})]}, "colors must be a list of two")
        assert error.message =~ "got: #{inspect(colors)}"
      end
    end

    test "raises for an item with neither a colour nor an inner block" do
      error = fails(%{item: [item(%{label: "Alert"})]}, ~s(the item "Alert" has no swatch))
      assert error.message =~ "color"
      assert error.message =~ "inner block"
    end

    test "raises for an item with both a colour and an inner block" do
      fails(
        %{item: [block_item(%{label: "Alert", color: "red"})]},
        ~s(the item "Alert" has both color and an inner block)
      )

      fails(
        %{item: [block_item(%{label: "Alert", shape: :circle})]},
        ~s(the item "Alert" has both shape and an inner block)
      )
    end

    test "raises for an item without a label" do
      fails(%{item: [item(%{color: "red"})]}, "every item needs a label")
      fails(%{item: [item(%{color: "red", label: ""})]}, "every item needs a label")
    end

    test "raises for a colour that is not one CSS value" do
      for color <- ["", "red; background: url(x)", "red}", 12] do
        fails(%{item: [item(%{color: color, label: "A"})]}, "color must be a CSS colour")
      end

      fails(
        %{gradient: [gradient(%{colors: ["#fff", "#000; color: red"]})]},
        "colors must be a list of two"
      )
    end

    test "raises for layers that are not a non-empty list of layer ids" do
      for layers <- [[], "zones", [""], [:zones]] do
        error =
          fails(
            %{item: [item(%{color: "red", label: "Zones", layers: layers})]},
            "layers must be a non-empty list of layer ids"
          )

        assert error.message =~ "got: #{inspect(layers)}"
      end
    end

    test "raises for visible that is not a boolean, or without layers" do
      fails(
        %{item: [item(%{color: "red", label: "Zones", layers: ["zones"], visible: "no"})]},
        ~s(visible must be true or false, got: "no")
      )

      fails(
        %{item: [item(%{color: "red", label: "Zones", visible: false})]},
        ~s(the item "Zones" has visible but no layers)
      )
    end

    test "raises for collapsible without a title, which names its button" do
      fails(
        %{collapsible: true, item: [item(%{color: "red", label: "A"})]},
        "collapsible needs a title"
      )
    end
  end
end
