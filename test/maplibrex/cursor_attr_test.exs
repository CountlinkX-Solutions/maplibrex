defmodule MaplibreX.CursorAttrTest do
  use ExUnit.Case, async: true

  import Phoenix.LiveViewTest, only: [rendered_to_string: 1]

  # The layer components whose hooks report features take a `cursor`
  # attribute (#114): a CSS cursor that their hook shows over the layer's
  # features, with no event asked for and nothing pushed
  # (assets/test/layer-cursor.test.ts). It goes into `data-config` as
  # given; without it, `data-config` has no `cursor` key and the hook shows
  # the pointer only while the layer asks for a feature event, as in 0.4.0.

  alias MaplibreX.Components, as: C

  # {module, function, the least each needs to render}
  @components [
    {C.CircleLayer, :circle_layer, %{id: "l", map_id: "map", source_id: "s"}},
    {C.LineLayer, :line_layer, %{id: "l", map_id: "map", source_id: "s"}},
    {C.FillLayer, :fill_layer, %{id: "l", map_id: "map", source_id: "s"}},
    {C.SymbolLayer, :symbol_layer, %{id: "l", map_id: "map", source_id: "s"}},
    {C.FillExtrusionLayer, :fill_extrusion_layer, %{id: "l", map_id: "map", source_id: "s"}},
    {C.GeoJSONLayer, :geojson_layer,
     %{
       id: "parcels",
       map_id: "map",
       type: "fill",
       data: %{"type" => "FeatureCollection", "features" => []}
     }}
  ]

  # The layer components whose hooks report no features: no cursor to show.
  @without_cursor [
    {C.HeatmapLayer, :heatmap_layer},
    {C.HillshadeLayer, :hillshade_layer},
    {C.RasterLayer, :raster_layer},
    {C.BackgroundLayer, :background_layer}
  ]

  defp config(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&#39;", "'")
    |> String.replace("&lt;", "<")
    |> String.replace("&gt;", ">")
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

  defp function_doc(module, fun) do
    {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(module)
    [text] = for {{:function, ^fun, 1}, _, _, %{"en" => text}, _} <- docs, do: text
    text
  end

  for {module, fun, assigns} <- @components do
    describe "#{inspect(module)}.#{fun}/1" do
      test "declares cursor as a string attribute that defaults to none, with a doc" do
        assert %{type: :string, required: false, doc: doc, opts: opts} =
                 attr(unquote(module), unquote(fun), :cursor)

        assert Keyword.fetch!(opts, :default) == nil
        assert doc =~ "cursor"
      end

      test "documents it in its attribute list" do
        doc = function_doc(unquote(module), unquote(fun))

        assert doc =~ ~r/^\* `cursor` - .*CSS cursor/m
        assert doc =~ "pushes nothing"
      end

      test "renders no cursor without it, so that its hook keeps the 0.4.0 cursor" do
        assigns = unquote(Macro.escape(assigns))

        refute Map.has_key?(config(render(unquote(module), unquote(fun), assigns)), "cursor")

        refute Map.has_key?(
                 config(render(unquote(module), unquote(fun), Map.put(assigns, :cursor, nil))),
                 "cursor"
               )
      end

      test "renders the CSS cursor it is given as given" do
        for cursor <- ["pointer", "crosshair", "help"] do
          given = Map.put(unquote(Macro.escape(assigns)), :cursor, cursor)

          assert config(render(unquote(module), unquote(fun), given))["cursor"] == cursor
        end
      end

      test "pushes no event for it: its events stay as given" do
        given = Map.put(unquote(Macro.escape(assigns)), :cursor, "pointer")

        assert config(render(unquote(module), unquote(fun), given))["events"] == []
      end

      test "raises for a cursor that is not a non-empty string, naming the component" do
        for value <- ["", :pointer, 1, %{}, ["pointer"]] do
          given = Map.put(unquote(Macro.escape(assigns)), :cursor, value)

          error =
            assert_raise ArgumentError, fn -> render(unquote(module), unquote(fun), given) end

          assert error.message =~ "<.#{unquote(fun)} id=\"#{unquote(assigns.id)}\">"
          assert error.message =~ "cursor must be a CSS cursor"
          assert error.message =~ inspect(value)
        end
      end
    end
  end

  for {module, fun} <- @without_cursor do
    test "#{inspect(module)}.#{fun}/1, whose hook reports no features, has no cursor" do
      assert attr(unquote(module), unquote(fun), :cursor) == nil
    end
  end
end
