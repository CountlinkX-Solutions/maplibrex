defmodule MaplibreX.Components.LayerSwitcherTest do
  use ExUnit.Case, async: true

  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.LayerSwitcher

  # The `data-config` of the first element in `html`, decoded.
  defp config(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  # The opening tags of the inputs of `html`.
  defp inputs(html), do: ~r/<input [^>]*>/ |> Regex.scan(html) |> List.flatten()

  defp switcher(assigns \\ %{}) do
    assigns = Map.merge(%{open: false, remember: false}, assigns)

    rendered_to_string(~H"""
    <.layer_switcher id="layers" map_id="map" position="top-right" open={@open} remember={@remember}>
      <:base label="Streets" style="https://example.com/streets.json" />
      <:base label="Satellite" key="sat" style={%{"version" => 8, "sources" => %{}, "layers" => []}} />
      <:overlay label="Zones" layers={["zones", "zone-outline"]} group="Operation" />
      <:overlay label="Traffic" layers={["traffic"]} visible={false} />
      <:overlay label="Routes" key="routes" layers={["routes"]} group="Operation" />
    </.layer_switcher>
    """)
  end

  describe "layer_switcher/1" do
    test "renders a hidden element with its hook and config, the bases' styles in it" do
      html = switcher(%{remember: true})

      assert html =~
               ~r/^<div id="layers" phx-hook="LayerSwitcherHook" data-config="[^"]*" style="display: none;">/

      assert config(html) == %{
               "id" => "layers",
               "mapId" => "map",
               "position" => "top-right",
               "remember" => true,
               "events" => [],
               "bases" => [
                 %{"key" => "Streets", "style" => "https://example.com/streets.json"},
                 %{"key" => "sat", "style" => %{"version" => 8, "sources" => %{}, "layers" => []}}
               ]
             }
    end

    test "goes in the top-right corner, closed, named Layers, unless told otherwise" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.layer_switcher id="layers" map_id="map"><:overlay label="Zones" layers={["zones"]} /></.layer_switcher>
        """)

      assert config(html)["position"] == "top-right"
      assert config(html)["remember"] == false
      assert html =~ ~s(aria-label="Layers")
      assert html =~ ~s(aria-expanded="false")
      assert html =~ ~r/<div id="layers-panel" class="maplibrex-layer-switcher-panel" hidden>/
    end

    test "renders a button that opens the panel, named by label, with a layers icon" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.layer_switcher id="layers" map_id="map" label="Capas" open>
          <:overlay label="Zonas" layers={["zones"]} />
        </.layer_switcher>
        """)

      assert html =~
               ~r/<div id="layers-content" class="maplibrex-layer-switcher" data-layer-switcher-open="true">\s*<button type="button" id="layers-button" class="maplibrex-layer-switcher-button" aria-expanded="true" aria-controls="layers-panel" aria-label="Capas" title="Capas" data-layer-switcher-button>\s*<svg [^>]*aria-hidden="true"/

      assert html =~ ~r/<div id="layers-panel" class="maplibrex-layer-switcher-panel">/
    end

    test "renders the bases as radio buttons of one group, named by their labels, none checked" do
      html = switcher()

      assert [streets, sat] =
               Enum.filter(inputs(html), &(&1 =~ ~s(type="radio")))

      assert streets =~ ~s(name="layers-base")
      assert streets =~ ~s(value="Streets")
      assert streets =~ ~s(data-layer-switcher-base="Streets")
      assert sat =~ ~s(value="sat")
      refute streets =~ "checked"
      refute sat =~ "checked"

      assert html =~
               ~r/<fieldset class="maplibrex-layer-switcher-bases">\s*<legend class="maplibrex-layer-switcher-heading">Base map<\/legend>\s*<label class="maplibrex-layer-switcher-option">\s*<input [^>]*>\s*<span>Streets<\/span>\s*<\/label>/
    end

    test "names the group of bases with base_label, its heading, which a translation gives" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.layer_switcher id="layers" map_id="map" base_label="Fond de carte">
          <:base label="Rues" style="https://example.com/streets.json" />
        </.layer_switcher>
        """)

      assert html =~
               ~r/<fieldset class="maplibrex-layer-switcher-bases">\s*<legend class="maplibrex-layer-switcher-heading">Fond de carte<\/legend>/
    end

    test "renders each overlay as a checkbox with its layers and starting state" do
      html = switcher()
      overlays = Enum.filter(inputs(html), &(&1 =~ "data-layer-switcher-overlay"))

      assert [zones, routes, traffic] = overlays
      assert zones =~ ~s(type="checkbox")
      assert zones =~ ~s(data-layer-switcher-overlay="Zones")

      assert zones =~
               ~s(data-layer-switcher-layers="[&quot;zones&quot;,&quot;zone-outline&quot;]")

      assert zones =~ ~s(data-layer-switcher-visible="true")
      assert zones =~ " checked"
      assert routes =~ ~s(data-layer-switcher-overlay="routes")
      assert traffic =~ ~s(data-layer-switcher-visible="false")
      refute traffic =~ " checked"
    end

    test "shows the overlays of a group together, under a heading that is a checkbox, where the first of them is" do
      html = switcher()

      assert [group] =
               Regex.run(
                 ~r/<fieldset class="maplibrex-layer-switcher-group">.*?<\/fieldset>/s,
                 html
               )

      assert group =~
               ~r/<legend class="maplibrex-layer-switcher-heading">\s*<label class="maplibrex-layer-switcher-option">\s*<input type="checkbox" data-layer-switcher-group="Operation" checked>\s*<span>Operation<\/span>/

      assert group =~ ~s(data-layer-switcher-overlay="Zones")
      assert group =~ ~s(data-layer-switcher-overlay="routes")
      refute group =~ "Traffic"

      # The group where its first overlay is, then the overlay without a group.
      assert html =~
               ~r/data-layer-switcher-group="Operation".*data-layer-switcher-overlay="Traffic"/s
    end

    test "leaves a group's checkbox unchecked unless every overlay of it starts visible" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.layer_switcher id="layers" map_id="map">
          <:overlay label="Zones" layers={["zones"]} group="Operation" />
          <:overlay label="Routes" layers={["routes"]} group="Operation" visible={false} />
        </.layer_switcher>
        """)

      assert html =~ ~r/<input type="checkbox" data-layer-switcher-group="Operation">/
    end

    test "renders no bases fieldset without bases" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.layer_switcher id="layers" map_id="map"><:overlay label="Zones" layers={["zones"]} /></.layer_switcher>
        """)

      refute html =~ "maplibrex-layer-switcher-bases"
      assert config(html)["bases"] == []
    end

    test "renders its events in its config" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.layer_switcher id="layers" map_id="map" events={["layer_switcher:base_changed"]}>
          <:base label="Streets" style="https://example.com/streets.json" />
        </.layer_switcher>
        """)

      assert config(html)["events"] == ["layer_switcher:base_changed"]
    end
  end

  describe "layer_switcher/1 checks its attributes" do
    defp render_switcher(assigns) do
      assigns =
        Map.merge(
          %{id: "layers", map_id: "map", base: [], overlay: [], __changed__: nil},
          assigns
        )

      assigns |> layer_switcher() |> rendered_to_string()
    end

    defp base(attrs), do: Map.merge(%{__slot__: :base, inner_block: nil}, attrs)
    defp overlay(attrs), do: Map.merge(%{__slot__: :overlay, inner_block: nil}, attrs)

    defp fails(assigns, message) do
      error = assert_raise ArgumentError, fn -> render_switcher(assigns) end
      assert error.message =~ ~s(<.layer_switcher id="layers">: )
      assert error.message =~ message
      error
    end

    test "raises for a position that is not a corner" do
      fails(%{position: "middle"}, ~s(position must be one of "top-left"))
    end

    test "raises for an empty label" do
      fails(%{label: ""}, "label must be a non-empty string")
    end

    test "raises for an empty base_label" do
      fails(%{base_label: ""}, "base_label must be a non-empty string")
      fails(%{base_label: nil}, "base_label must be a non-empty string")
    end

    test "raises for an entry without a label" do
      fails(%{base: [base(%{style: "s.json"})]}, "every base needs a label")
      fails(%{overlay: [overlay(%{label: "", layers: ["a"]})]}, "every overlay needs a label")
    end

    test "raises for a base whose style is neither a URL nor a style map" do
      for style <- [nil, "", 12, ["a"]] do
        fails(
          %{base: [base(%{label: "Streets", style: style})]},
          ~s(the base "Streets" needs a style, a URL or a style map)
        )
      end
    end

    test "raises for an overlay whose layers are not a non-empty list of ids" do
      for layers <- [nil, [], "zones", [""]] do
        fails(
          %{overlay: [overlay(%{label: "Zones", layers: layers})]},
          ~s(the overlay "Zones" needs layers, a non-empty list of layer ids)
        )
      end
    end

    test "raises for visible that is not a boolean, and for an empty group or key" do
      fails(
        %{overlay: [overlay(%{label: "Zones", layers: ["z"], visible: "yes"})]},
        ~s(visible must be true or false, got: "yes")
      )

      fails(
        %{overlay: [overlay(%{label: "Zones", layers: ["z"], group: ""})]},
        "group must be a non-empty string"
      )

      fails(
        %{base: [base(%{label: "Streets", style: "s.json", key: ""})]},
        "key must be a non-empty string"
      )
    end

    test "raises for two bases, or two overlays, with the same key" do
      fails(
        %{
          base: [
            base(%{label: "Streets", style: "a.json"}),
            base(%{label: "Streets", style: "b.json"})
          ]
        },
        ~s(two bases have the key "Streets")
      )

      fails(
        %{
          overlay: [
            overlay(%{label: "Zones", layers: ["a"]}),
            overlay(%{label: "Zonas", key: "Zones", layers: ["b"]})
          ]
        },
        ~s(two overlays have the key "Zones")
      )
    end

    test "takes a base and an overlay with the same key, which name different things" do
      html =
        render_switcher(%{
          base: [base(%{label: "Zones", style: "a.json"})],
          overlay: [overlay(%{label: "Zones", layers: ["a"]})]
        })

      assert html =~ ~s(data-layer-switcher-base="Zones")
      assert html =~ ~s(data-layer-switcher-overlay="Zones")
    end
  end
end
