defmodule MaplibreX.Components.LayerFeatureStateTest do
  # Feature state on the layer components over a source they name (#170):
  # the `feature_state` attribute, rendered in `data-feature-state` apart
  # from `data-config`, and the JS commands `set_feature_state/3` and
  # `remove_feature_state/1,2`, as on `<.geojson_layer>`.
  use ExUnit.Case, async: true
  import Phoenix.LiveViewTest

  alias MaplibreX.Components.{
    CircleLayer,
    FillExtrusionLayer,
    FillLayer,
    HeatmapLayer,
    LineLayer,
    SymbolLayer
  }

  @layers [
    {CircleLayer, :circle_layer},
    {LineLayer, :line_layer},
    {FillLayer, :fill_layer},
    {SymbolLayer, :symbol_layer},
    {FillExtrusionLayer, :fill_extrusion_layer},
    {HeatmapLayer, :heatmap_layer}
  ]

  defp rendered(module, fun, attrs) do
    assigns =
      %{id: "regions", map_id: "map", source_id: "regions-source"}
      |> Map.merge(Map.new(attrs))
      |> Map.put(:__changed__, nil)

    module |> apply(fun, [assigns]) |> rendered_to_string()
  end

  defp feature_state_attribute(html) do
    case Regex.run(~r/\sdata-feature-state="([^"]*)"/, html) do
      [_, value] ->
        value |> String.replace("&quot;", "\"") |> String.replace("&amp;", "&") |> Jason.decode!()

      nil ->
        nil
    end
  end

  defp dispatched(%Phoenix.LiveView.JS{ops: ops}) do
    assert [["dispatch", %{event: event, to: to, detail: detail} = args]] = ops
    refute Map.has_key?(args, :bubbles)
    {event, to, detail}
  end

  for {module, fun} <- @layers do
    @module module
    @fun fun

    describe "#{fun}'s feature_state (#170)" do
      test "is rendered in data-feature-state, apart from data-config, ids as strings" do
        html =
          rendered(@module, @fun,
            source_layer: "boundaries",
            feature_state: %{"ES-MD" => %{selected: true}, 7 => %{"alert" => true}}
          )

        assert feature_state_attribute(html) == %{
                 "ES-MD" => %{"selected" => true},
                 "7" => %{"alert" => true}
               }

        [_, config] = Regex.run(~r/data-config="([^"]*)"/, html)
        refute config =~ "ES-MD"
      end

      test "is not rendered without one" do
        assert feature_state_attribute(rendered(@module, @fun, %{})) == nil
        assert feature_state_attribute(rendered(@module, @fun, feature_state: nil)) == nil
      end

      test "raises for anything but a map of feature id to a map of state, or one id given twice" do
        tag = ~s(<.#{@fun} id="regions">)

        for value <- [[], %{"ES-MD" => true}, %{es_md: %{selected: true}}] do
          message =
            assert_raise(ArgumentError, fn -> rendered(@module, @fun, feature_state: value) end).message

          assert message =~ "#{tag}: feature_state must be a map of feature id"
        end

        message =
          assert_raise(ArgumentError, fn ->
            rendered(@module, @fun, feature_state: %{21 => %{selected: true}, "21" => %{}})
          end).message

        assert message =~ ~s(#{tag}: feature_state gives the feature id "21" twice)
      end

      test "has set_feature_state/3 and remove_feature_state/1,2, which dispatch the layer's commands" do
        assert {"maplibrex:layer_set_feature_state", "#regions",
                %{layer_id: "regions", states: %{"ES-MD" => %{selected: true}}}} =
                 dispatched(@module.set_feature_state("regions", "ES-MD", %{selected: true}))

        assert {"maplibrex:layer_remove_feature_state", "#regions", %{layer_id: "regions"}} =
                 dispatched(@module.remove_feature_state("regions"))

        assert {"maplibrex:layer_remove_feature_state", "#regions",
                %{layer_id: "regions", ids: ["ES-MD"], key: "selected"}} =
                 dispatched(
                   @module.remove_feature_state("regions", ids: ["ES-MD"], key: :selected)
                 )

        assert_raise ArgumentError, fn -> @module.remove_feature_state("regions", id: "ES-MD") end
      end

      test "the docs describe feature state, the attribute and both commands" do
        {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} = Code.fetch_docs(@module)

        assert moduledoc =~ "## Feature state"
        assert moduledoc =~ "source_layer"
        assert moduledoc =~ "Layout properties cannot read feature state"
        text = String.replace(moduledoc, ~r/\s+/, " ")
        # Two layers on one source: the value set last shows, the other's again when it goes.
        assert text =~ "the value the other layer set shows again"
        # A promote_id map leaves the features of the source layers it does not name without ids.
        assert text =~ "get no id at all"

        [doc] = for {{:function, @fun, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
        assert doc =~ "`feature_state`"

        for name <- [:set_feature_state, :remove_feature_state] do
          assert [%{"en" => text}] = for({{:function, ^name, _}, _, _, doc, _} <- docs, do: doc)
          assert text =~ inspect(@module)
        end
      end
    end
  end

  describe "vector_tile_source's promote_id" do
    alias MaplibreX.Components.VectorTileSource

    defp promote_id(value) do
      html =
        rendered_to_string(
          VectorTileSource.vector_tile_source(%{
            id: "tiles",
            map_id: "map",
            url: "https://example.com/tiles.json",
            promote_id: value,
            __changed__: nil
          })
        )

      [_, config] = Regex.run(~r/data-config="([^"]*)"/, html)
      config |> String.replace("&quot;", "\"") |> Jason.decode!() |> Map.get("promoteId")
    end

    test "takes a property name for every source layer, or a map of source layer => property" do
      assert promote_id("code") == "code"
      assert promote_id(%{"boundaries" => "code"}) == %{"boundaries" => "code"}
      assert promote_id(nil) == nil
    end

    test "the docs say both forms" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(VectorTileSource)
      [doc] = for {{:function, :vector_tile_source, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc

      assert doc =~ "a map of source layer => property"
      assert doc =~ "get no id at all"
    end
  end
end
