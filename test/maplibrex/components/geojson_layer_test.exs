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

  describe "promote_id (#108)" do
    # The source part of the element's data-config, decoded.
    defp source_config(attrs) do
      assigns =
        %{id: "parcels", map_id: "map", data: @sample_geojson, type: "fill"}
        |> Map.merge(Map.new(attrs))
        |> Map.put(:__changed__, nil)

      html = rendered_to_string(geojson_layer(assigns))
      [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

      attribute
      |> String.replace("&quot;", "\"")
      |> String.replace("&amp;", "&")
      |> Jason.decode!()
      |> Map.fetch!("source")
    end

    test "is passed to the source as promoteId" do
      assert source_config(promote_id: "uuid") == %{
               "type" => "geojson",
               "generateId" => false,
               "promoteId" => "uuid"
             }
    end

    test "is left out of the source when not given" do
      refute Map.has_key?(source_config(%{}), "promoteId")
      refute Map.has_key?(source_config(promote_id: nil), "promoteId")
    end

    test "cannot be given with generate_id" do
      message =
        assert_raise(ArgumentError, fn ->
          source_config(promote_id: "uuid", generate_id: true)
        end).message

      assert message =~ ~s(<.geojson_layer id="parcels">)
      assert message =~ "promote_id and generate_id exclude each other"
      assert message =~ ~s(promote_id="uuid")
    end

    test "must be the name of a property: a non-empty string" do
      for value <- ["", :uuid, 1, ["uuid"]] do
        message = assert_raise(ArgumentError, fn -> source_config(promote_id: value) end).message

        assert message =~ "promote_id must be the name of a feature property, a non-empty string",
               "#{inspect(value)} did not raise"
      end
    end
  end

  describe "feature_state (#170)" do
    # The element as the component renders it with `attrs`.
    defp rendered(attrs) do
      %{id: "fleet", map_id: "map", data: @sample_geojson, type: "circle"}
      |> Map.merge(Map.new(attrs))
      |> Map.put(:__changed__, nil)
      |> geojson_layer()
      |> rendered_to_string()
    end

    defp feature_state_attribute(html) do
      case Regex.run(~r/\sdata-feature-state="([^"]*)"/, html) do
        [_, value] ->
          value
          |> String.replace("&quot;", "\"")
          |> String.replace("&amp;", "&")
          |> Jason.decode!()

        nil ->
          nil
      end
    end

    test "is rendered in data-feature-state, apart from data-config, ids as strings" do
      html =
        rendered(
          promote_id: "vehicle_id",
          feature_state: %{"V-21" => %{selected: true, alert: true}, 7 => %{"zone" => "a"}}
        )

      assert feature_state_attribute(html) == %{
               "V-21" => %{"selected" => true, "alert" => true},
               "7" => %{"zone" => "a"}
             }

      [_, config] = Regex.run(~r/data-config="([^"]*)"/, html)
      refute config =~ "V-21"
    end

    test "is not rendered without one" do
      assert feature_state_attribute(rendered(%{})) == nil
      assert feature_state_attribute(rendered(feature_state: nil)) == nil
    end

    test "cannot be given on a layer with generate_id, whose ids follow the order of the data" do
      for value <- [%{1 => %{selected: true}}, %{}] do
        message =
          assert_raise(ArgumentError, fn ->
            rendered(generate_id: true, feature_state: value)
          end).message

        assert message =~
                 ~s(<.geojson_layer id="fleet">: feature_state needs ids that stay with their features)

        assert message =~ "generate_id"
      end
    end

    # JSON keys are strings: 21 and "21" would render one key twice, and the
    # browser would keep the last.
    test "cannot give one id twice, as an integer and as a string" do
      message =
        assert_raise(ArgumentError, fn ->
          rendered(feature_state: %{21 => %{selected: true}, "21" => %{alert: true}})
        end).message

      assert message =~
               ~s(<.geojson_layer id="fleet">: feature_state gives the feature id "21" twice)

      assert message =~ ~s(%{21 => %{selected: true}, "21" => %{alert: true}})
    end

    test "must be a map of feature id, a string or an integer, to a map of state" do
      for value <- [
            [],
            "V-21",
            %{"V-21" => true},
            %{"V-21" => [selected: true]},
            %{v21: %{selected: true}},
            %{1.5 => %{selected: true}},
            %{"V-21" => %{1 => true}}
          ] do
        message = assert_raise(ArgumentError, fn -> rendered(feature_state: value) end).message

        assert message =~
                 ~s(<.geojson_layer id="fleet">: feature_state must be a map of feature id, a string or an integer, to a map of state),
               "#{inspect(value)} did not raise"

        assert message =~ inspect(value)
      end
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

    test "set_feature_state/3 (#170)" do
      assert {"maplibrex:layer_set_feature_state", "#fleet",
              %{layer_id: "fleet", states: %{"V-21" => %{selected: true}}}} =
               dispatched(GeoJSONLayer.set_feature_state("fleet", "V-21", %{selected: true}))

      assert {"maplibrex:layer_set_feature_state", "#fleet",
              %{layer_id: "fleet", states: %{21 => %{alert: nil}}}} =
               dispatched(GeoJSONLayer.set_feature_state("fleet", 21, %{alert: nil}))
    end

    test "remove_feature_state/1,2 (#170)" do
      assert {"maplibrex:layer_remove_feature_state", "#fleet", detail} =
               dispatched(GeoJSONLayer.remove_feature_state("fleet"))

      assert detail == %{layer_id: "fleet"}

      assert {"maplibrex:layer_remove_feature_state", "#fleet", detail} =
               dispatched(
                 GeoJSONLayer.remove_feature_state("fleet", ids: ["V-21", 7], key: "alert")
               )

      assert detail == %{layer_id: "fleet", ids: ["V-21", 7], key: "alert"}

      assert {"maplibrex:layer_remove_feature_state", "#fleet",
              %{layer_id: "fleet", key: "selected"}} =
               dispatched(GeoJSONLayer.remove_feature_state("fleet", key: :selected))
    end

    test "remove_feature_state/2 raises for an option it does not take" do
      for options <- [
            [id: "V-21"],
            [ids: "V-21"],
            [ids: nil],
            [ids: [nil]],
            [key: nil],
            [key: ""]
          ] do
        assert_raise ArgumentError, fn -> GeoJSONLayer.remove_feature_state("fleet", options) end
      end
    end

    test "cluster_leaves/2,3 (#178)" do
      assert {"maplibrex:layer_cluster_leaves", "#places", detail} =
               dispatched(GeoJSONLayer.cluster_leaves("places", 101))

      assert detail == %{layer_id: "places", cluster_id: 101}

      assert {"maplibrex:layer_cluster_leaves", "#places", detail} =
               dispatched(
                 GeoJSONLayer.cluster_leaves("places", 101, limit: 50, offset: 100, ref: "row-7")
               )

      assert detail == %{
               layer_id: "places",
               cluster_id: 101,
               limit: 50,
               offset: 100,
               ref: "row-7"
             }

      assert {"maplibrex:layer_cluster_leaves", "#places", %{ref: %{page: 2}}} =
               dispatched(GeoJSONLayer.cluster_leaves("places", 0, ref: %{page: 2}))
    end

    test "cluster_leaves/2,3 raises for a cluster id or an option it does not take (#178)" do
      for {cluster_id, options} <- [
            {"101", []},
            {-1, []},
            {1.5, []},
            {nil, []},
            {101, [limit: 0]},
            {101, [limit: -1]},
            {101, [limit: "10"]},
            {101, [offset: -1]},
            {101, [offset: 1.0]},
            {101, [page: 2]},
            {101, %{limit: 10}}
          ] do
        assert_raise ArgumentError,
                     fn -> GeoJSONLayer.cluster_leaves("places", cluster_id, options) end
      end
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

  describe "transition (#138)" do
    # `transition` is how long a point feature takes to move to a new
    # position, in milliseconds; `transition_heading` names the property
    # holding its heading, which turns the short way over that time; and
    # `transition_max_distance` is the longest move, in metres on the
    # ground. Without them the config has no such keys, as in 0.5.0, and
    # the features jump.

    defp layer_config(assigns) do
      html =
        %{id: "fleet", map_id: "map", data: @sample_geojson, type: "symbol"}
        |> Map.merge(assigns)
        |> Map.put(:__changed__, nil)
        |> geojson_layer()
        |> rendered_to_string()

      [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

      attribute
      |> String.replace("&quot;", "\"")
      |> String.replace("&amp;", "&")
      |> Jason.decode!()
    end

    test "has none of the keys without them, or with nil" do
      for assigns <- [
            %{},
            %{transition: nil, transition_heading: nil, transition_max_distance: nil}
          ] do
        config = layer_config(assigns)
        refute Map.has_key?(config, "transition")
        refute Map.has_key?(config, "transitionHeading")
        refute Map.has_key?(config, "transitionMaxDistance")
      end
    end

    test "gives the hook the time in milliseconds, 0 included" do
      assert layer_config(%{transition: 5000})["transition"] == 5000
      assert layer_config(%{transition: 0})["transition"] == 0
    end

    test "gives the hook the name of the heading property" do
      assert layer_config(%{transition: 5000, transition_heading: "heading"})["transitionHeading"] ==
               "heading"
    end

    test "gives the hook the maximum distance in metres, an integer or a float" do
      assert layer_config(%{transition: 5000, transition_max_distance: 2000})[
               "transitionMaxDistance"
             ] == 2000

      assert layer_config(%{transition_max_distance: 250.5})["transitionMaxDistance"] == 250.5
    end

    test "leaves the source as it is" do
      config = layer_config(%{transition: 5000, transition_heading: "heading"})
      assert config["source"] == %{"type" => "geojson", "generateId" => false}
    end

    test "raises for a transition that is not a non-negative integer" do
      for transition <- [-1, 5000.0, "5000", :slow] do
        error = assert_raise ArgumentError, fn -> layer_config(%{transition: transition}) end

        assert error.message =~
                 ~s(<.geojson_layer id="fleet">: transition must be a non-negative integer of milliseconds)

        assert error.message =~ inspect(transition)
      end
    end

    test "raises for a transition_heading that is not the name of a property" do
      for heading <- ["", :heading, 1, ["heading"]] do
        error = assert_raise ArgumentError, fn -> layer_config(%{transition_heading: heading}) end

        assert error.message =~
                 ~s(<.geojson_layer id="fleet">: transition_heading must be the name of a feature property, a non-empty string)

        assert error.message =~ inspect(heading)
      end
    end

    test "raises for a transition_max_distance that is not a positive number" do
      for distance <- [0, -5, "100", [100]] do
        error =
          assert_raise ArgumentError, fn -> layer_config(%{transition_max_distance: distance}) end

        assert error.message =~
                 ~s(<.geojson_layer id="fleet">: transition_max_distance must be a positive number of metres)

        assert error.message =~ inspect(distance)
      end
    end

    test "the docs describe the three attributes and how many points can move" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

      [doc] =
        for {{:function, :geojson_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc

      assert doc =~ "`transition`"
      assert doc =~ "`transition_heading`"
      assert doc =~ "`transition_max_distance`"

      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, _} =
        Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

      assert moduledoc =~ "## Moving points over a time"
    end
  end

  describe "cluster_expand_on_click (#178)" do
    # The element's data-config, decoded.
    defp cluster_config(attrs) do
      assigns =
        %{id: "places", map_id: "map", data: @sample_geojson, type: "circle"}
        |> Map.merge(Map.new(attrs))
        |> Map.put(:__changed__, nil)

      html = rendered_to_string(geojson_layer(assigns))
      [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

      attribute
      |> String.replace("&quot;", "\"")
      |> String.replace("&amp;", "&")
      |> Jason.decode!()
    end

    test "is declared as a boolean that defaults to false" do
      attr =
        MaplibreX.Components.GeoJSONLayer.__components__()
        |> Map.fetch!(:geojson_layer)
        |> Map.fetch!(:attrs)
        |> Enum.find(&(&1.name == :cluster_expand_on_click))

      assert %{type: :boolean, required: false, opts: opts} = attr
      assert Keyword.fetch!(opts, :default) == false
    end

    test "puts clusterExpandOnClick in the config of a clustered layer" do
      assert %{"clusterExpandOnClick" => true, "source" => %{"cluster" => true}} =
               cluster_config(cluster: true, cluster_expand_on_click: true)
    end

    test "leaves the config as 0.6.3 rendered it when not given, or false" do
      for attrs <- [[cluster: true], [cluster: true, cluster_expand_on_click: false], []] do
        refute Map.has_key?(cluster_config(attrs), "clusterExpandOnClick"), inspect(attrs)
      end
    end

    test "needs cluster" do
      for attrs <- [
            [cluster_expand_on_click: true],
            [cluster: false, cluster_expand_on_click: true]
          ] do
        message = assert_raise(ArgumentError, fn -> cluster_config(attrs) end).message

        assert message =~ ~s(<.geojson_layer id="places">)
        assert message =~ "cluster_expand_on_click needs cluster={true}"
      end
    end

    test "raises for anything but a boolean" do
      for value <- ["true", 1, :yes] do
        message =
          assert_raise(ArgumentError, fn ->
            cluster_config(cluster: true, cluster_expand_on_click: value)
          end).message

        assert message =~ "cluster_expand_on_click must be true or false", inspect(value)
      end
    end

    test "the docs describe the leaves of a cluster, asked for and answered" do
      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
        Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

      assert moduledoc =~ "layer:cluster_leaves"
      assert moduledoc =~ "layer:cluster_leaves_loaded"
      assert moduledoc =~ "def handle_event(\"layer:cluster_leaves_loaded\""

      [doc] = for {{:function, :geojson_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
      assert doc =~ "`layer:cluster_leaves_loaded`"
      assert doc =~ "whatever `events` says"

      assert [_ | _] =
               for({{:function, :cluster_leaves, _}, _, _, %{"en" => _}, _} <- docs, do: :ok)
    end

    test "layer:cluster_leaves_loaded may be named in events, which change nothing for it" do
      assert %{"events" => ["layer:cluster_leaves_loaded"]} =
               cluster_config(cluster: true, events: ["layer:cluster_leaves_loaded"])
    end

    test "the docs describe it, and the cluster keys of the click payload" do
      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
        Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

      [doc] = for {{:function, :geojson_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
      assert doc =~ "`cluster_expand_on_click`"

      assert moduledoc =~ "## Clusters"
      assert moduledoc =~ ~s("cluster_id")
      assert moduledoc =~ ~s("point_count")
      assert moduledoc =~ "prefers-reduced-motion"
    end
  end

  test "the docs describe feature state, and that only paint properties read it (#170)" do
    {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
      Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

    assert moduledoc =~ "## Feature state"
    assert moduledoc =~ "layer:set_feature_state"
    assert moduledoc =~ "layer:remove_feature_state"
    assert moduledoc =~ "Layout properties cannot read feature state"
    # A layer over its source sets state through the same record.
    assert moduledoc =~ "the value the other layer set shows again"

    [doc] = for {{:function, :geojson_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
    assert doc =~ "`feature_state`"

    for name <- [:set_feature_state, :remove_feature_state] do
      assert [_ | _] = for({{:function, ^name, _}, _, _, %{"en" => _}, _} <- docs, do: name)
    end
  end

  describe "label_points (#174)" do
    # The element's data-config, decoded.
    defp labels_config(attrs) do
      assigns =
        %{id: "zones", map_id: "map", data: @sample_geojson, type: "fill"}
        |> Map.merge(Map.new(attrs))
        |> Map.put(:__changed__, nil)

      html = rendered_to_string(geojson_layer(assigns))
      [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

      attribute
      |> String.replace("&quot;", "\"")
      |> String.replace("&amp;", "&")
      |> Jason.decode!()
    end

    test "is declared as a boolean that defaults to false" do
      attr =
        MaplibreX.Components.GeoJSONLayer.__components__()
        |> Map.fetch!(:geojson_layer)
        |> Map.fetch!(:attrs)
        |> Enum.find(&(&1.name == :label_points))

      assert %{type: :boolean, required: false, opts: opts} = attr
      assert Keyword.fetch!(opts, :default) == false
    end

    test "puts labelPoints in the config, and leaves the source and the layer as they are" do
      with_labels = labels_config(label_points: true, promote_id: "code")
      without = labels_config(promote_id: "code")

      assert with_labels["labelPoints"] == true
      assert Map.delete(with_labels, "labelPoints") == without
    end

    test "leaves the config as 0.7.1 rendered it when not given, or false" do
      for attrs <- [[], [label_points: false], [label_points: nil]] do
        refute Map.has_key?(labels_config(attrs), "labelPoints"), inspect(attrs)
      end
    end

    test "takes cluster, whose clustering the label points do not take" do
      assert %{"labelPoints" => true, "source" => %{"cluster" => true}} =
               labels_config(type: "circle", cluster: true, label_points: true)
    end

    test "raises for anything but a boolean" do
      for value <- ["true", 1, :yes] do
        message =
          assert_raise(ArgumentError, fn -> labels_config(label_points: value) end).message

        assert message =~ ~s(<.geojson_layer id="zones">)
        assert message =~ "label_points must be true or false", inspect(value)
      end
    end

    test "the docs describe it: the two source names, the symbol layer, MultiPolygons, holes and the cost" do
      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
        Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

      [doc] = for {{:function, :geojson_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
      assert doc =~ "`label_points`"

      assert moduledoc =~ "## Label points"
      assert moduledoc =~ ~s("<id>-labels")
      assert moduledoc =~ ~s("<id>-source")
      assert moduledoc =~ ~s(source_id="zones-labels")
      assert moduledoc =~ "MultiPolygon"
      assert moduledoc =~ "hole"
      assert moduledoc =~ ~r/1,000\s+polygons/
    end
  end

  # Other layer components draw the layer's source by its name (#179): the
  # docs promise the name, as they promise "<id>-labels", and say what such
  # a layer draws.
  test "the docs make the source's name part of the interface, for other layers on it (#179)" do
    {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
      Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

    assert moduledoc =~ "## Other layers on its source"
    assert moduledoc =~ ~s(The layer's source is `"<id>-source"`)
    assert moduledoc =~ ~r/That name is part\s+of the component's interface/
    assert moduledoc =~ ~r/stays the same\s+from\s+one\s+release\s+to\s+the\s+next/
    assert moduledoc =~ ~s(source_id="fleet-source")
    assert moduledoc =~ "`transition_heading`"
    assert moduledoc =~ "fleet-tracking.md"

    [doc] = for {{:function, :geojson_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
    assert doc =~ ~r/see\s+"Other layers on its source"/
  end

  describe "the :cluster_marker slot (#194)" do
    # The `data-cluster-template` attribute of the rendered element, decoded:
    # the slot rendered once, as HTML text, for the hook to copy.
    defp template_of(html) do
      case Regex.run(~r/data-cluster-template="([^"]*)"/, html) do
        [_, attribute] ->
          attribute
          |> String.replace("&quot;", "\"")
          |> String.replace("&#39;", "'")
          |> String.replace("&lt;", "<")
          |> String.replace("&gt;", ">")
          |> String.replace("&amp;", "&")

        nil ->
          nil
      end
    end

    # Not `:cluster`: Phoenix takes no slot with the name of an attribute, and `cluster` is one.
    test "is declared" do
      slots =
        MaplibreX.Components.GeoJSONLayer.__components__()
        |> Map.fetch!(:geojson_layer)
        |> Map.fetch!(:slots)

      assert Enum.any?(slots, &(&1.name == :cluster_marker))
    end

    test "renders the slot once, as HTML text, in data-cluster-template" do
      assigns = %{data: @sample_geojson, label: "Vehicles"}

      html =
        rendered_to_string(~H"""
        <.geojson_layer id="fleet" map_id="map" type="circle" data={@data} cluster>
          <:cluster_marker>
            <div class="cluster" aria-label={"{point_count} #{@label}"}>
              <span data-cluster-text="point_count_abbreviated"></span>
              <span class="badge" data-cluster-show="alarm" data-cluster-text="alarm"></span>
            </div>
          </:cluster_marker>
        </.geojson_layer>
        """)

      template = template_of(html)
      assert template =~ ~s(<div class="cluster" aria-label="{point_count} Vehicles">)
      assert template =~ ~s(<span data-cluster-text="point_count_abbreviated"></span>)

      assert template =~
               ~s(<span class="badge" data-cluster-show="alarm" data-cluster-text="alarm"></span>)

      # Escaped in the attribute: the element itself holds no markup of the slot.
      refute html =~ ~s(<div class="cluster")
    end

    test "renders no data-cluster-template without the slot: the element is as before" do
      assigns = %{data: @sample_geojson}

      html =
        rendered_to_string(~H"""
        <.geojson_layer id="fleet" map_id="map" type="circle" data={@data} cluster />
        """)

      assert template_of(html) == nil
      refute html =~ "data-cluster-template"
    end

    test "raises without cluster" do
      assigns = %{data: @sample_geojson}

      error =
        assert_raise ArgumentError, fn ->
          rendered_to_string(~H"""
          <.geojson_layer id="fleet" map_id="map" type="circle" data={@data}>
            <:cluster_marker><div data-cluster-text="point_count"></div></:cluster_marker>
          </.geojson_layer>
          """)
        end

      assert error.message =~ ~s(<.geojson_layer id="fleet">)
      assert error.message =~ "the cluster_marker slot needs cluster={true}"
    end

    test "the docs describe the slot, its three bindings, a pie in CSS, and the limits" do
      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
        Code.fetch_docs(MaplibreX.Components.GeoJSONLayer)

      [doc] = for {{:function, :geojson_layer, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc
      assert doc =~ "`:cluster_marker`"

      assert moduledoc =~ "### Clusters drawn as HTML"
      assert moduledoc =~ "data-cluster-text"
      assert moduledoc =~ "data-cluster-show"
      assert moduledoc =~ "--cluster-point-count"
      assert moduledoc =~ "conic-gradient"
      assert moduledoc =~ "hit_width"
      assert moduledoc =~ ~r/a\s+few\s+hundred\s+HTML\s+clusters/
      assert moduledoc =~ "role=\"img\""
      assert moduledoc =~ "--maplibrex-cluster-focus-color"
    end
  end
end
