defmodule MaplibreX.Components.LayerHoverTest do
  # Hover without a round trip (#171): the `hover` attribute of the layer
  # components whose features MapLibre reports and whose paint can read
  # feature state, rendered as `hover: true` in `data-config`, and the JS
  # commands `hover/2` and `unhover/1` (assets/test/layer-hover.test.ts).
  use ExUnit.Case, async: true

  import Phoenix.LiveViewTest, only: [rendered_to_string: 1]

  alias MaplibreX.Components, as: C

  # {module, function, the least each needs to render}
  @components [
    {C.CircleLayer, :circle_layer, %{id: "zones", map_id: "map", source_id: "s"}},
    {C.LineLayer, :line_layer, %{id: "zones", map_id: "map", source_id: "s"}},
    {C.FillLayer, :fill_layer, %{id: "zones", map_id: "map", source_id: "s"}},
    {C.SymbolLayer, :symbol_layer, %{id: "zones", map_id: "map", source_id: "s"}},
    {C.FillExtrusionLayer, :fill_extrusion_layer, %{id: "zones", map_id: "map", source_id: "s"}},
    {C.GeoJSONLayer, :geojson_layer,
     %{
       id: "zones",
       map_id: "map",
       type: "fill",
       data: %{"type" => "FeatureCollection", "features" => []}
     }}
  ]

  defp config(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&#39;", "'")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  defp render(module, fun, assigns) do
    module
    |> apply(fun, [Map.put(assigns, :__changed__, nil)])
    |> rendered_to_string()
  end

  defp attr(module, fun, name) do
    module.__components__()
    |> Map.fetch!(fun)
    |> Map.fetch!(:attrs)
    |> Enum.find(&(&1.name == name))
  end

  defp dispatched(%Phoenix.LiveView.JS{ops: ops}) do
    assert [["dispatch", %{event: event, to: to, detail: detail} = args]] = ops
    refute Map.has_key?(args, :bubbles)
    {event, to, detail}
  end

  defp docs(module) do
    {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} = Code.fetch_docs(module)
    {moduledoc, docs}
  end

  for {module, fun, assigns} <- @components do
    @module module
    @fun fun
    @assigns assigns

    describe "#{inspect(module)}.#{fun}/1's hover (#171)" do
      test "is a boolean attribute that defaults to false, with a doc" do
        assert %{type: :boolean, required: false, doc: doc, opts: opts} =
                 attr(@module, @fun, :hover)

        assert Keyword.fetch!(opts, :default) == false
        assert doc =~ "hover"
      end

      test "renders hover: true in data-config when set, and no key otherwise" do
        assert config(render(@module, @fun, Map.put(@assigns, :hover, true)))["hover"] == true

        for value <- [false, nil] do
          refute Map.has_key?(
                   config(render(@module, @fun, Map.put(@assigns, :hover, value))),
                   "hover"
                 )
        end

        refute Map.has_key?(config(render(@module, @fun, @assigns)), "hover")
      end

      test "raises for anything but a boolean" do
        message =
          assert_raise(ArgumentError, fn ->
            render(@module, @fun, Map.put(@assigns, :hover, "yes"))
          end).message

        assert message =~ ~s(<.#{@fun} id="zones">: hover must be true or false, got: "yes")
      end

      test "has hover/2 and unhover/1, which dispatch the layer's commands" do
        assert {"maplibrex:layer_hover", "#zones", %{layer_id: "zones", feature_id: "Z-1"}} =
                 dispatched(@module.hover("zones", "Z-1"))

        assert {"maplibrex:layer_hover", "#zones", %{layer_id: "zones", feature_id: 7}} =
                 dispatched(@module.hover("zones", 7))

        assert {"maplibrex:layer_unhover", "#zones", detail} =
                 dispatched(@module.unhover("zones"))

        assert detail == %{layer_id: "zones"}

        for feature_id <- [nil, :z1, 1.5, %{}] do
          message =
            assert_raise(ArgumentError, fn -> @module.hover("zones", feature_id) end).message

          assert message =~ "hover/2 takes a feature id, a string or an integer"
        end
      end

      test "the docs describe hover, the attribute and both commands" do
        {moduledoc, docs} = docs(@module)
        text = String.replace(moduledoc, ~r/\s+/, " ")

        assert moduledoc =~ "## Hover"
        assert text =~ ~s(["feature-state", "hover"])
        assert text =~ "maplibrex:feature_hovered"
        assert text =~ "Touch screens have no hover"

        [doc] = for {{:function, @fun, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
        assert doc =~ "`hover`"

        for {name, arity} <- [hover: 2, unhover: 1] do
          assert [%{"en" => text}] =
                   for({{:function, ^name, ^arity}, _, _, doc, _} <- docs, do: doc)

          assert text =~ inspect(@module)
        end
      end
    end
  end

  describe "heatmap_layer" do
    test "has no feature events, and so no hover: neither the attribute nor the commands" do
      assert attr(C.HeatmapLayer, :heatmap_layer, :hover) == nil
      refute function_exported?(C.HeatmapLayer, :hover, 2)
      refute function_exported?(C.HeatmapLayer, :unhover, 1)
    end
  end
end
