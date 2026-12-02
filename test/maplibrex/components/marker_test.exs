defmodule MaplibreX.Components.MarkerTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.Marker

  describe "marker/1 component" do
    test "renders marker with required attributes" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
        />
        """)

      assert html =~ ~s(id="test-marker")
      assert html =~ ~s(phx-hook="MarkerHook")
      assert html =~ ~s(data-config=)
    end

    test "includes correct configuration in data-config" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
        />
        """)

      assert html =~ ~s(&quot;id&quot;:&quot;test-marker&quot;)
      assert html =~ ~s(&quot;mapId&quot;:&quot;test-map&quot;)
      assert html =~ ~s(&quot;lngLat&quot;:[-74.5,40])
    end

    test "renders marker with default color" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
        />
        """)

      assert html =~ ~s(&quot;color&quot;:&quot;#3FB1CE&quot;)
    end

    test "renders marker with custom color" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        color: "red"
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          color={@color}
        />
        """)

      assert html =~ ~s(&quot;color&quot;:&quot;red&quot;)
    end

    test "renders marker with scale" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        scale: 1.5
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          scale={@scale}
        />
        """)

      assert html =~ ~s(&quot;scale&quot;:1.5)
    end

    test "renders marker with rotation" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        rotation: 45
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          rotation={@rotation}
        />
        """)

      assert html =~ ~s(&quot;rotation&quot;:45)
    end

    test "renders draggable marker" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        draggable: true
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          draggable={@draggable}
        />
        """)

      assert html =~ ~s(&quot;draggable&quot;:true)
    end

    test "renders marker with anchor" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        anchor: "bottom"
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          anchor={@anchor}
        />
        """)

      assert html =~ ~s(&quot;anchor&quot;:&quot;bottom&quot;)
    end

    test "renders marker with offset" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        offset: [10, 20]
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          offset={@offset}
        />
        """)

      assert html =~ ~s(&quot;offset&quot;:[10,20])
    end

    test "renders marker with popup text" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        popup_text: "Hello World"
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          popup_text={@popup_text}
        />
        """)

      assert html =~ ~s(&quot;popup&quot;:{)
      assert html =~ ~s(&quot;text&quot;:&quot;Hello World&quot;)
    end

    test "renders marker with popup html" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        popup_html: "<h1>Title</h1>"
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          popup_html={@popup_html}
        />
        """)

      assert html =~ ~s(&quot;popup&quot;:{)
      assert html =~ ~s(&quot;html&quot;:&quot;&lt;h1&gt;Title&lt;/h1&gt;&quot;)
    end

    test "renders marker with pitch alignment" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        pitch_alignment: "viewport"
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          pitch_alignment={@pitch_alignment}
        />
        """)

      assert html =~ ~s(&quot;pitchAlignment&quot;:&quot;viewport&quot;)
    end

    test "renders marker with rotation alignment" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        rotation_alignment: "map"
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          rotation_alignment={@rotation_alignment}
        />
        """)

      assert html =~ ~s(&quot;rotationAlignment&quot;:&quot;map&quot;)
    end

    test "an empty popup_text or popup_html gives no popup (#36)" do
      for {text, popup_html} <- [{"", nil}, {nil, ""}, {"", ""}] do
        assigns = %{text: text, popup_html: popup_html}

        html =
          rendered_to_string(~H"""
          <.marker id="m" map_id="map" lng_lat={[1, 2]} popup_text={@text} popup_html={@popup_html} />
          """)

        refute html =~ "&quot;popup&quot;",
               "popup_text=#{inspect(text)} popup_html=#{inspect(popup_html)}"
      end
    end

    test "an empty popup_text gives way to popup_html (#36)" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.marker id="m" map_id="map" lng_lat={[1, 2]} popup_text="" popup_html="<b>Hi</b>" />
        """)

      assert html =~ ~s(&quot;html&quot;:&quot;&lt;b&gt;Hi&lt;/b&gt;&quot;)
      refute html =~ ~s(&quot;text&quot;)
    end

    test "popup_text wins over popup_html when both are given" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.marker id="m" map_id="map" lng_lat={[1, 2]} popup_text="Plain" popup_html="<b>Hi</b>" />
        """)

      assert html =~ ~s(&quot;text&quot;:&quot;Plain&quot;)
      refute html =~ ~s(&quot;html&quot;)
    end

    test "popup_focus_after_open sets the popup's focusAfterOpen, true unless given (#75)" do
      assigns = %{}

      default =
        rendered_to_string(~H"""
        <.marker id="m" map_id="map" lng_lat={[1, 2]} popup_text="Hi" />
        """)

      off =
        rendered_to_string(~H"""
        <.marker id="m" map_id="map" lng_lat={[1, 2]} popup_html="<b>Hi</b>" popup_focus_after_open={false} />
        """)

      no_popup =
        rendered_to_string(~H"""
        <.marker id="m" map_id="map" lng_lat={[1, 2]} popup_focus_after_open={false} />
        """)

      assert default =~ ~s(&quot;focusAfterOpen&quot;:true)
      assert off =~ ~s(&quot;focusAfterOpen&quot;:false)
      refute no_popup =~ "focusAfterOpen"
    end

    test "the docs describe popup_text and popup_html, and the slot as the marker's content (#36, #122)" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(MaplibreX.Components.Marker)

      {_, _, _, %{"en" => doc}, _} =
        Enum.find(docs, &match?({{:function, :marker, 1}, _, _, _, _}, &1))

      assert doc =~ "`popup_text`"
      assert doc =~ "`popup_html`"
      assert doc =~ "* `popup_focus_after_open` -"
      assert doc =~ "## Slots"
      assert doc =~ "* `inner_block` - The marker's content"
    end

    test "renders its slot in a [data-marker-content] element, which the hook draws as the marker (#122)" do
      assigns = %{state: "alert"}

      html =
        rendered_to_string(~H"""
        <.marker id="truck" map_id="map" lng_lat={[1, 2]}>
          <span class={["dot", @state]}>7</span>
        </.marker>
        """)

      assert html =~
               ~r{<div id="truck-content" data-marker-content style="display: contents;">\s*<span class="dot alert">7</span>\s*</div>\s*</div>}
    end

    test "with a slot, hides its element without display: none, which would stop the content's CSS animations (#122)" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.marker id="truck" map_id="map" lng_lat={[1, 2]}><span>7</span></.marker>
        """)

      assert html =~
               ~s(<div id="truck" phx-hook="MarkerHook" data-config=)

      assert html =~
               ~s(style="position: absolute; width: 0; height: 0; overflow: hidden; visibility: hidden;")

      refute html =~ "display: none"
    end

    test "without a slot, renders no content element, and the slot changes nothing in the config (#122)" do
      assigns = %{}

      pin =
        rendered_to_string(~H"""
        <.marker id="truck" map_id="map" lng_lat={[1, 2]} />
        """)

      with_content =
        rendered_to_string(~H"""
        <.marker id="truck" map_id="map" lng_lat={[1, 2]}><span>7</span></.marker>
        """)

      refute pin =~ "data-marker-content"
      [config] = Regex.run(~r/data-config="[^"]*"/, pin)
      assert with_content =~ config
    end

    test "marker is hidden by default with display:none" do
      assigns = %{
        id: "test-marker",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.marker
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
        />
        """)

      assert html =~ ~s(style="display: none;")
    end
  end

  describe "marker/1 popup_offset (#125)" do
    # The offset of the popup of `popup_text` or `popup_html`, as MapLibre's
    # Popup `offset` takes it: a number, a point [x, y], or a map of anchor to
    # point. Without it the popup config has no `offset` key at all: MapLibre
    # then gives the popup the marker's own offset, above the pin, where an
    # `offset` key, even undefined, would cover the pin (#35).

    defp popup(assigns) do
      html =
        assigns
        |> Map.merge(%{id: "truck", map_id: "map", lng_lat: [1, 2], __changed__: nil})
        |> MaplibreX.Components.Marker.marker()
        |> rendered_to_string()

      [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

      config =
        attribute
        |> String.replace("&quot;", "\"")
        |> String.replace("&amp;", "&")
        |> Jason.decode!()

      config["popup"]
    end

    test "gives the popup no offset key without one" do
      refute Map.has_key?(popup(%{popup_text: "Truck 7"}), "offset")
      refute Map.has_key?(popup(%{popup_text: "Truck 7", popup_offset: nil}), "offset")
    end

    test "takes a number, a point and a map of anchor to point" do
      assert popup(%{popup_text: "Truck 7", popup_offset: 18})["offset"] == 18
      assert popup(%{popup_html: "<b>7</b>", popup_offset: 12.5})["offset"] == 12.5
      assert popup(%{popup_text: "Truck 7", popup_offset: [0, -24]})["offset"] == [0, -24]

      assert popup(%{
               popup_text: "Truck 7",
               popup_offset: %{"bottom" => [0, -24], top: [0, 24], top_left: [5, 5]}
             })["offset"] ==
               %{"bottom" => [0, -24], "top" => [0, 24], "top-left" => [5, 5]}
    end

    test "has no popup, and so no offset, without popup_text or popup_html" do
      assert popup(%{popup_offset: 18}) == nil
    end

    test "raises for anything else, naming the marker and what it takes" do
      for offset <- ["18px", [0], [0, "1"], %{"middle" => [0, 1]}, %{"top" => 4}] do
        error =
          assert_raise ArgumentError, fn ->
            popup(%{popup_text: "Truck 7", popup_offset: offset})
          end

        assert error.message =~ ~s(<.marker id="truck">: popup_offset must be)
        assert error.message =~ inspect(offset)
      end
    end
  end

  describe "marker/1 transition (#136)" do
    # `transition` is how long a move to a new `lng_lat` or `rotation` takes,
    # in milliseconds, and `transition_max_distance` the longest move, in
    # metres on the ground. Without them the config has no such keys, as in
    # 0.5.0, and the marker jumps.

    defp config(assigns) do
      html =
        assigns
        |> Map.merge(%{id: "truck", map_id: "map", lng_lat: [1, 2], __changed__: nil})
        |> MaplibreX.Components.Marker.marker()
        |> rendered_to_string()

      [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

      attribute
      |> String.replace("&quot;", "\"")
      |> String.replace("&amp;", "&")
      |> Jason.decode!()
    end

    test "has neither key without them, or with nil" do
      for assigns <- [%{}, %{transition: nil, transition_max_distance: nil}] do
        refute Map.has_key?(config(assigns), "transition")
        refute Map.has_key?(config(assigns), "transitionMaxDistance")
      end
    end

    test "gives the hook the time in milliseconds, 0 included" do
      assert config(%{transition: 5000})["transition"] == 5000
      assert config(%{transition: 0})["transition"] == 0
    end

    test "gives the hook the maximum distance in metres, an integer or a float" do
      assert config(%{transition: 5000, transition_max_distance: 2000})["transitionMaxDistance"] ==
               2000

      assert config(%{transition_max_distance: 250.5})["transitionMaxDistance"] == 250.5
    end

    test "raises for a transition that is not a non-negative integer" do
      for transition <- [-1, 5000.0, "5000", :slow] do
        error = assert_raise ArgumentError, fn -> config(%{transition: transition}) end

        assert error.message =~
                 ~s(<.marker id="truck">: transition must be a non-negative integer of milliseconds)

        assert error.message =~ inspect(transition)
      end
    end

    test "raises for a transition_max_distance that is not a positive number" do
      for distance <- [0, -5, "100", [100]] do
        error = assert_raise ArgumentError, fn -> config(%{transition_max_distance: distance}) end

        assert error.message =~
                 ~s(<.marker id="truck">: transition_max_distance must be a positive number of metres)

        assert error.message =~ inspect(distance)
      end
    end

    test "the docs describe both attributes" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(MaplibreX.Components.Marker)

      [doc] =
        for {{:function, :marker, 1}, _, _, %{"en" => doc}, _} <- docs, do: doc

      assert doc =~ "`transition`"
      assert doc =~ "`transition_max_distance`"
    end
  end
end
