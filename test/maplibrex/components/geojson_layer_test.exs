defmodule MaplibreX.Components.GeoJSONLayerTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.GeoJSONLayer

  @sample_geojson %{
    "type" => "FeatureCollection",
    "features" => [
      %{
        "type" => "Feature",
        "geometry" => %{
          "type" => "Point",
          "coordinates" => [-74.5, 40]
        },
        "properties" => %{"name" => "Test Point"}
      }
    ]
  }

  describe "geojson_layer/1" do
    test "renders basic GeoJSON layer with required attributes" do
      assigns = %{
        id: "test-layer",
        map_id: "test-map",
        data: @sample_geojson,
        type: "circle"
      }

      html =
        rendered_to_string(~H"""
        <.geojson_layer
          id={@id}
          map_id={@map_id}
          data={@data}
          type={@type}
        />
        """)

      assert html =~ ~s(id="test-layer")
      assert html =~ ~s(phx-hook="GeoJSONLayerHook")
      assert html =~ ~s(data-config=)
    end

    test "renders layer with paint properties" do
      assigns = %{
        id: "styled-layer",
        map_id: "test-map",
        data: @sample_geojson,
        type: "fill",
        paint: %{"fill-color" => "#088", "fill-opacity" => 0.4}
      }

      html =
        rendered_to_string(~H"""
        <.geojson_layer
          id={@id}
          map_id={@map_id}
          data={@data}
          type={@type}
          paint={@paint}
        />
        """)

      assert html =~ ~s(&quot;fill-color&quot;:&quot;#088&quot;)
      assert html =~ ~s(&quot;fill-opacity&quot;:0.4)
    end

    test "renders layer with layout properties" do
      assigns = %{
        id: "line-layer",
        map_id: "test-map",
        data: @sample_geojson,
        type: "line",
        layout: %{"line-cap" => "round", "line-join" => "round"}
      }

      html =
        rendered_to_string(~H"""
        <.geojson_layer
          id={@id}
          map_id={@map_id}
          data={@data}
          type={@type}
          layout={@layout}
        />
        """)

      assert html =~ ~s(&quot;line-cap&quot;:&quot;round&quot;)
      assert html =~ ~s(&quot;line-join&quot;:&quot;round&quot;)
    end

    test "renders layer with clustering enabled" do
      assigns = %{
        id: "cluster-layer",
        map_id: "test-map",
        data: @sample_geojson,
        type: "circle",
        cluster: true,
        cluster_max_zoom: 14,
        cluster_radius: 50
      }

      html =
        rendered_to_string(~H"""
        <.geojson_layer
          id={@id}
          map_id={@map_id}
          data={@data}
          type={@type}
          cluster={@cluster}
          cluster_max_zoom={@cluster_max_zoom}
          cluster_radius={@cluster_radius}
        />
        """)

      assert html =~ ~s(&quot;cluster&quot;:true)
      assert html =~ ~s(&quot;clusterMaxZoom&quot;:14)
      assert html =~ ~s(&quot;clusterRadius&quot;:50)
    end

    test "renders layer with min and max zoom" do
      assigns = %{
        id: "zoom-layer",
        map_id: "test-map",
        data: @sample_geojson,
        type: "fill",
        min_zoom: 5,
        max_zoom: 15
      }

      html =
        rendered_to_string(~H"""
        <.geojson_layer
          id={@id}
          map_id={@map_id}
          data={@data}
          type={@type}
          min_zoom={@min_zoom}
          max_zoom={@max_zoom}
        />
        """)

      assert html =~ ~s(&quot;minzoom&quot;:5)
      assert html =~ ~s(&quot;maxzoom&quot;:15)
    end

    test "validates layer type" do
      assigns = %{
        id: "invalid-layer",
        map_id: "test-map",
        data: @sample_geojson,
        type: "invalid-type"
      }

      assert_raise ArgumentError, ~r/Invalid layer type/, fn ->
        rendered_to_string(~H"""
        <.geojson_layer
          id={@id}
          map_id={@map_id}
          data={@data}
          type={@type}
        />
        """)
      end
    end

    test "accepts all valid layer types" do
      valid_types = ["fill", "line", "circle", "symbol", "heatmap", "fill-extrusion"]

      for type <- valid_types do
        assigns = %{
          id: "layer-#{type}",
          map_id: "test-map",
          data: @sample_geojson,
          type: type
        }

        html =
          rendered_to_string(~H"""
          <.geojson_layer
            id={@id}
            map_id={@map_id}
            data={@data}
            type={@type}
          />
          """)

        assert html =~ ~s(id="layer-#{type}")
        assert html =~ ~s(&quot;type&quot;:&quot;#{type}&quot;)
      end
    end

    test "layer container has display: none style" do
      assigns = %{
        id: "hidden-layer",
        map_id: "test-map",
        data: @sample_geojson,
        type: "fill"
      }

      html =
        rendered_to_string(~H"""
        <.geojson_layer
          id={@id}
          map_id={@map_id}
          data={@data}
          type={@type}
        />
        """)

      assert html =~ ~s(style="display: none;")
    end
  end

  describe "JS commands act in the browser (#22)" do
    # Each one dispatches a DOM event to the layer's element, which its hook
    # handles, with the payload of the server event of the same name as its
    # detail: no event reaches the LiveView.
    alias MaplibreX.Components.GeoJSONLayer

    defp dispatched(%Phoenix.LiveView.JS{ops: ops}) do
      assert [["dispatch", %{event: event, to: to, detail: detail} = args]] = ops
      refute Map.has_key?(args, :bubbles)
      {event, to, detail}
    end

    test "set_paint_property/3" do
      assert {"maplibrex:layer_set_paint_property", "#layer-id",
              %{layer_id: "layer-id", property: "fill-color", value: "#ff0000"}} =
               dispatched(GeoJSONLayer.set_paint_property("layer-id", "fill-color", "#ff0000"))
    end

    test "set_layout_property/3" do
      assert {"maplibrex:layer_set_layout_property", "#layer-id",
              %{layer_id: "layer-id", property: "visibility", value: "none"}} =
               dispatched(GeoJSONLayer.set_layout_property("layer-id", "visibility", "none"))
    end

    test "set_filter/2" do
      filter = ["==", ["get", "type"], "park"]

      assert {"maplibrex:layer_set_filter", "#layer-id", %{layer_id: "layer-id", filter: ^filter}} =
               dispatched(GeoJSONLayer.set_filter("layer-id", filter))
    end

    test "set_data/2" do
      data = %{"type" => "FeatureCollection", "features" => []}

      assert {"maplibrex:layer_set_data", "#layer-id", %{layer_id: "layer-id", data: ^data}} =
               dispatched(GeoJSONLayer.set_data("layer-id", data))
    end

    test "show/1 and hide/1 set the visibility" do
      assert {"maplibrex:layer_set_layout_property", "#layer-id",
              %{layer_id: "layer-id", property: "visibility", value: "visible"}} =
               dispatched(GeoJSONLayer.show("layer-id"))

      assert {"maplibrex:layer_set_layout_property", "#layer-id",
              %{layer_id: "layer-id", property: "visibility", value: "none"}} =
               dispatched(GeoJSONLayer.hide("layer-id"))
    end
  end
end
