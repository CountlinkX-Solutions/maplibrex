defmodule MaplibreX.LayerDataTest do
  # `geojson_layer` and `deckgl_layer` render their data in an attribute of
  # its own, apart from `data-config` (#47): `data-geojson` and
  # `data-records`. LiveView then sends the data to the browser again only
  # when `data` changes, not with every change to paint, props or another
  # attribute.
  #
  # What LiveView sends is checked where it is decided: the diff of each
  # render, computed as Phoenix.LiveView.Channel computes it
  # (`Renderer.to_rendered/2`, then `Diff.render/4` against the
  # fingerprints and components of the previous render) and JSON-encoded as
  # the socket serializer sends it. These are LiveView internals, used here
  # to measure the wire payload itself rather than the HTML.
  use ExUnit.Case, async: true

  alias Phoenix.LiveView.{Diff, Renderer, Socket, Utils}

  defmodule HeatmapLive do
    use Phoenix.LiveView
    import MaplibreX.Components

    def render(assigns) do
      ~H"""
      <.geojson_layer
        id="quakes"
        map_id="map"
        type="heatmap"
        data={@data}
        paint={%{"heatmap-radius" => @radius}}
      />
      """
    end
  end

  # A layer with feature state (#170), in an attribute of its own too.
  defmodule FleetLive do
    use Phoenix.LiveView
    import MaplibreX.Components

    def render(assigns) do
      ~H"""
      <.geojson_layer
        id="fleet"
        map_id="map"
        type="circle"
        data={@data}
        feature_state={@states}
        paint={%{"circle-radius" => @radius}}
      />
      """
    end
  end

  defmodule ScatterLive do
    use Phoenix.LiveView
    import MaplibreX.Components

    def render(assigns) do
      ~H"""
      <.deckgl_layer
        id="points"
        map_id="map"
        layer_type="ScatterplotLayer"
        data={@data}
        props={%{"getPosition" => "position", "getRadius" => @radius}}
      />
      """
    end
  end

  # 500 points with a few properties, as in a heatmap of sample data.
  @features (for i <- 1..500 do
               %{
                 "type" => "Feature",
                 "properties" => %{"id" => i, "mag" => rem(i, 70) / 10, "place" => "sample #{i}"},
                 "geometry" => %{
                   "type" => "Point",
                   "coordinates" => [
                     -180 + rem(i * 7919, 36_000) / 100,
                     -85 + rem(i * 104_729, 17_000) / 100
                   ]
                 }
               }
             end)
  @geojson %{"type" => "FeatureCollection", "features" => @features}
  @records Enum.map(
             @features,
             &%{"name" => &1["properties"]["place"], "position" => &1["geometry"]["coordinates"]}
           )

  # The diffs a LiveView sends: the first render with `assigns`, then one
  # render for each of `changes`, each assigned on top of the previous ones.
  defp diffs(view, assigns, changes) do
    socket = assign_all(%Socket{}, assigns)

    {first, prints, components} =
      render(view, socket, Diff.new_fingerprints(), Diff.new_components())

    {next, _} =
      Enum.map_reduce(changes, {socket, prints, components}, fn change,
                                                                {socket, prints, components} ->
        socket = socket |> Utils.clear_changed() |> assign_all(change)
        {diff, prints, components} = render(view, socket, prints, components)
        {diff, {socket, prints, components}}
      end)

    [first | next]
  end

  # What the socket carries for `diff`.
  defp wire(diff), do: Jason.encode!(diff)

  defp render(view, socket, prints, components) do
    Diff.render(socket, Renderer.to_rendered(socket, view), prints, components)
  end

  defp assign_all(socket, assigns) do
    Enum.reduce(assigns, socket, fn {key, value}, socket ->
      Phoenix.Component.assign(socket, key, value)
    end)
  end

  # The value of attribute `name` in `html`, unescaped.
  defp attribute(html, name) do
    [_, value] = Regex.run(~r/\s#{name}="([^"]*)"/, html)

    value
    |> String.replace("&quot;", "\"")
    |> String.replace("&#39;", "'")
    |> String.replace("&lt;", "<")
    |> String.replace("&gt;", ">")
    |> String.replace("&amp;", "&")
  end

  defp html(diff), do: diff |> Diff.to_iodata() |> IO.iodata_to_binary()

  describe "geojson_layer" do
    test "renders its data in data-geojson, and data-config without it" do
      [first] = diffs(HeatmapLive, %{data: @geojson, radius: 20}, [])
      html = html(first)

      assert Jason.decode!(attribute(html, "data-geojson")) == @geojson
      config = Jason.decode!(attribute(html, "data-config"))
      refute Map.has_key?(config["source"], "data")
      assert config["source"]["type"] == "geojson"
      assert config["layer"]["paint"] == %{"heatmap-radius" => 20}
    end

    test "takes the data as a JSON string too, decoded when it renders" do
      [first] = diffs(HeatmapLive, %{data: Jason.encode!(@geojson), radius: 20}, [])
      assert Jason.decode!(attribute(html(first), "data-geojson")) == @geojson

      assert_raise Jason.DecodeError, fn ->
        diffs(HeatmapLive, %{data: "{not json", radius: 20}, [])
      end

      assert_raise ArgumentError, ~r/GeoJSON map or JSON string/, fn ->
        diffs(HeatmapLive, %{data: [], radius: 20}, [])
      end
    end

    # A string that starts with http://, https:// or / is a URL, which the
    # browser fetches; JSON text cannot start with any of them (#102).
    test "takes a URL, rendered as a JSON string for the browser to fetch" do
      for url <- [
            "https://example.com/quakes.geojson",
            "http://example.com/quakes.geojson?since=2026-11-01&min=4.5",
            "HTTPS://Example.com/quakes.geojson",
            # What `~p"/data/quakes.geojson"` gives: a path from the root.
            "/data/quakes.geojson",
            "/data/quakes.geojson?v=2"
          ] do
        [first] = diffs(HeatmapLive, %{data: url, radius: 20}, [])
        assert Jason.decode!(attribute(html(first), "data-geojson")) == url
      end
    end

    test "takes any other string as JSON text, as before" do
      url = "https://example.com/quakes.geojson"
      [first] = diffs(HeatmapLive, %{data: Jason.encode!(url), radius: 20}, [])
      assert Jason.decode!(attribute(html(first), "data-geojson")) == url

      [first] = diffs(HeatmapLive, %{data: "  " <> Jason.encode!(@geojson), radius: 20}, [])
      assert Jason.decode!(attribute(html(first), "data-geojson")) == @geojson
    end

    test "raises an ArgumentError for a string that is neither JSON nor a URL" do
      for text <- [
            "quakes.geojson",
            "data/quakes.geojson",
            "ftp://example.com/quakes.geojson",
            "https://",
            "https:/quakes.geojson",
            "https://example.com/my quakes.geojson",
            " https://example.com/quakes.geojson",
            "[not json",
            ""
          ] do
        error =
          assert_raise ArgumentError, fn ->
            diffs(HeatmapLive, %{data: text, radius: 20}, [])
          end

        assert error.message =~ "GeoJSON map or JSON string, or a URL"
        assert error.message =~ "http:// or https:// URL, or a path that starts with /"
        assert error.message =~ inspect(text)
      end
    end

    test "a new URL, or a switch between data and a URL, sends the new data-geojson" do
      [_, to_url, other_url, to_data, paint] =
        HeatmapLive
        |> diffs(%{data: @geojson, radius: 20}, [
          %{data: "/data/quakes.geojson"},
          %{data: "/data/quakes-today.geojson"},
          %{data: @geojson},
          %{radius: 30}
        ])
        |> Enum.map(&wire/1)

      # The attribute is the URL as a JSON string, escaped in the HTML.
      assert to_url =~ "&quot;/data/quakes.geojson&quot;"
      refute to_url =~ "sample"
      assert other_url =~ "&quot;/data/quakes-today.geojson&quot;"
      assert to_data =~ "sample 500"
      refute paint =~ "sample"
    end

    test "a paint change sends data-config again, not the data" do
      [first, paint] =
        HeatmapLive |> diffs(%{data: @geojson, radius: 20}, [%{radius: 30}]) |> Enum.map(&wire/1)

      assert first =~ "sample 500"
      assert paint =~ "heatmap-radius"
      refute paint =~ "sample"
      refute paint =~ "data-geojson"
      # The data alone is about 60 KB; the change sends a few hundred bytes.
      assert byte_size(Jason.encode!(@geojson)) > 50_000
      assert byte_size(paint) < 1_000, "a paint change sent #{byte_size(paint)} bytes"
    end

    test "new data is sent, with data-config, and only then" do
      [_, data, paint] =
        HeatmapLive
        |> diffs(%{data: @geojson, radius: 20}, [
          %{data: %{@geojson | "features" => Enum.take(@features, 1)}},
          %{radius: 30}
        ])
        |> Enum.map(&wire/1)

      assert data =~ "sample 1"
      refute data =~ "sample 2"
      refute paint =~ "sample"
    end
  end

  describe "geojson_layer's feature_state (#170)" do
    # Any change to the component sends data-config again, as new data does.
    test "is sent, with data-config, when it changes, without the data; and not with new data or paint" do
      selected = %{"1" => %{"selected" => true}}

      [first, state, data, paint] =
        FleetLive
        |> diffs(%{data: @geojson, states: %{}, radius: 5}, [
          %{states: selected},
          %{data: %{@geojson | "features" => Enum.take(@features, 1)}},
          %{radius: 6}
        ])
        |> Enum.map(&wire/1)

      assert first =~ "sample 500"
      assert first =~ "data-feature-state"
      assert state =~ "selected"
      refute state =~ "sample"
      assert byte_size(state) < 1_000, "a state change sent #{byte_size(state)} bytes"
      assert data =~ "sample 1"
      refute data =~ "selected"
      refute paint =~ "selected"
      refute paint =~ "sample"
    end
  end

  describe "deckgl_layer" do
    test "renders its data in data-records, and data-config without it" do
      [first] = diffs(ScatterLive, %{data: @records, radius: 20}, [])
      html = html(first)

      assert Jason.decode!(attribute(html, "data-records")) == @records
      config = Jason.decode!(attribute(html, "data-config"))
      refute Map.has_key?(config, "data")
      assert config["props"]["getRadius"] == 20
    end

    test "a props change sends data-config again, not the data" do
      [first, props] =
        ScatterLive |> diffs(%{data: @records, radius: 20}, [%{radius: 30}]) |> Enum.map(&wire/1)

      assert first =~ "sample 500"
      assert props =~ "getRadius"
      refute props =~ "data-records"
      assert byte_size(Jason.encode!(@records)) > 15_000
      assert byte_size(props) < 1_000, "a props change sent #{byte_size(props)} bytes"
    end

    test "new data is sent, and only then" do
      [_, data, props] =
        ScatterLive
        |> diffs(%{data: @records, radius: 20}, [%{data: Enum.take(@records, 1)}, %{radius: 30}])
        |> Enum.map(&wire/1)

      assert data =~ "sample 1"
      refute data =~ "sample 2"
      refute props =~ "sample"
    end
  end

  describe "the data attribute is escaped" do
    @hostile ~S|</div><script>alert("x")</script> & 'quoted'|

    test "for geojson_layer" do
      data = %{"type" => "FeatureCollection", "features" => [], "name" => @hostile}
      [first] = diffs(HeatmapLive, %{data: data, radius: 20}, [])
      html = html(first)

      refute html =~ "<script>"
      [_, raw] = Regex.run(~r/\sdata-geojson="([^"]*)"/, html)
      refute raw =~ ~r/[<>']/
      refute raw =~ ~r/&(?!(quot|amp|lt|gt|#39);)/
      assert Jason.decode!(attribute(html, "data-geojson")) == data
    end

    test "for deckgl_layer" do
      data = [%{"position" => [0, 0], "name" => @hostile}]
      [first] = diffs(ScatterLive, %{data: data, radius: 20}, [])
      html = html(first)

      refute html =~ "<script>"
      assert Jason.decode!(attribute(html, "data-records")) == data
    end
  end
end
