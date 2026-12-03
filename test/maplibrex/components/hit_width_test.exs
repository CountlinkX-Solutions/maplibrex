defmodule MaplibreX.Components.HitWidthTest do
  # A wider pointer target (#173): the `hit_width` attribute of the layer
  # components whose features MapLibre reports, rendered as `hitWidth` in
  # `data-config` (assets/test/layer-hit-width.test.ts), and the recipe for
  # hollow polygons in the fill and line layer docs.
  use ExUnit.Case, async: true

  import Phoenix.LiveViewTest, only: [rendered_to_string: 1]

  alias MaplibreX.Components, as: C

  # {module, function, the least each needs to render}
  @components [
    {C.CircleLayer, :circle_layer, %{id: "routes", map_id: "map", source_id: "s"}},
    {C.LineLayer, :line_layer, %{id: "routes", map_id: "map", source_id: "s"}},
    {C.FillLayer, :fill_layer, %{id: "routes", map_id: "map", source_id: "s"}},
    {C.SymbolLayer, :symbol_layer, %{id: "routes", map_id: "map", source_id: "s"}},
    {C.FillExtrusionLayer, :fill_extrusion_layer, %{id: "routes", map_id: "map", source_id: "s"}},
    {C.GeoJSONLayer, :geojson_layer,
     %{
       id: "routes",
       map_id: "map",
       type: "line",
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

  defp docs(module, fun) do
    {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} = Code.fetch_docs(module)
    [doc] = for {{:function, ^fun, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
    {String.replace(moduledoc, ~r/\s+/, " "), doc}
  end

  for {module, fun, assigns} <- @components do
    @module module
    @fun fun
    @assigns assigns

    describe "#{inspect(module)}.#{fun}/1's hit_width (#173)" do
      test "is an attribute that defaults to none, with a doc" do
        assert %{required: false, doc: doc, opts: opts} = attr(@module, @fun, :hit_width)
        assert Keyword.fetch!(opts, :default) == nil
        assert doc =~ "pixels"
      end

      test "renders hitWidth in data-config when set, and no key otherwise" do
        assert config(render(@module, @fun, Map.put(@assigns, :hit_width, 12)))["hitWidth"] == 12

        assert config(render(@module, @fun, Map.put(@assigns, :hit_width, 7.5)))["hitWidth"] ==
                 7.5

        refute Map.has_key?(
                 config(render(@module, @fun, Map.put(@assigns, :hit_width, nil))),
                 "hitWidth"
               )

        refute Map.has_key?(config(render(@module, @fun, @assigns)), "hitWidth")
      end

      test "raises for anything but a positive number" do
        for value <- [0, -3, "12", true, %{}] do
          message =
            assert_raise(ArgumentError, fn ->
              render(@module, @fun, Map.put(@assigns, :hit_width, value))
            end).message

          assert message =~
                   ~s(<.#{@fun} id="routes">: hit_width must be a positive number of pixels, ) <>
                     "or nil, got: #{inspect(value)}"
        end
      end

      test "the docs describe it, with its cost" do
        {moduledoc, doc} = docs(@module, @fun)

        assert doc =~ "`hit_width`"
        assert moduledoc =~ "## Pointer target"
        assert moduledoc =~ "a larger query on every move of the pointer"
        assert moduledoc =~ "tap"
      end
    end
  end

  test "heatmap_layer reports no features, and takes no hit_width" do
    assert attr(C.HeatmapLayer, :heatmap_layer, :hit_width) == nil
  end

  for module <- [C.FillLayer, C.LineLayer] do
    test "#{inspect(module)}'s docs give the recipe for a hollow polygon" do
      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, _} = Code.fetch_docs(unquote(module))
      text = String.replace(moduledoc, ~r/\s+/, " ")

      assert text =~ "## Hollow polygons"
      assert text =~ ~s("fill-opacity" => 0)
      assert text =~ "answers in its whole area"
    end
  end
end
