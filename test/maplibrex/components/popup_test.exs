defmodule MaplibreX.Components.PopupTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.Popup

  describe "popup/1" do
    test "renders basic popup with required attributes" do
      assigns = %{
        id: "test-popup",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id} lng_lat={@lng_lat}>
          <p>Test content</p>
        </.popup>
        """)

      assert html =~ ~s(id="test-popup")
      assert html =~ ~s(phx-hook="PopupHook")
      assert html =~ ~s(data-config=)
      assert html =~ "Test content"
    end

    test "renders popup without lng_lat (not initially positioned)" do
      assigns = %{
        id: "test-popup",
        map_id: "test-map"
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id}>
          <p>Content</p>
        </.popup>
        """)

      assert html =~ ~s(id="test-popup")
      assert html =~ ~s(phx-hook="PopupHook")
    end

    test "includes all optional attributes in config" do
      assigns = %{
        id: "styled-popup",
        map_id: "test-map",
        lng_lat: [-122.4, 37.8],
        max_width: "300px",
        close_button: false,
        close_on_click: false,
        close_on_move: true,
        anchor: "bottom",
        offset: [10, 20],
        class_name: "custom-popup"
      }

      html =
        rendered_to_string(~H"""
        <.popup
          id={@id}
          map_id={@map_id}
          lng_lat={@lng_lat}
          max_width={@max_width}
          close_button={@close_button}
          close_on_click={@close_on_click}
          close_on_move={@close_on_move}
          anchor={@anchor}
          offset={@offset}
          class_name={@class_name}
        >
          <h3>Title</h3>
        </.popup>
        """)

      assert html =~ ~s(&quot;id&quot;:&quot;styled-popup&quot;)
      assert html =~ ~s(&quot;mapId&quot;:&quot;test-map&quot;)
      assert html =~ ~s(&quot;lngLat&quot;:[-122.4,37.8])
      assert html =~ ~s(&quot;maxWidth&quot;:&quot;300px&quot;)
      assert html =~ ~s(&quot;closeButton&quot;:false)
      assert html =~ ~s(&quot;closeOnClick&quot;:false)
      assert html =~ ~s(&quot;closeOnMove&quot;:true)
      assert html =~ ~s(&quot;anchor&quot;:&quot;bottom&quot;)
      assert html =~ ~s(&quot;offset&quot;:[10,20])
      assert html =~ ~s(&quot;className&quot;:&quot;custom-popup&quot;)
      assert html =~ "<h3>Title</h3>"
    end

    test "renders with HTML content" do
      assigns = %{
        id: "html-popup",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id} lng_lat={@lng_lat}>
          <div class="popup-content">
            <h3>San Francisco</h3>
            <p>Golden Gate Bridge</p>
            <button>More Info</button>
          </div>
        </.popup>
        """)

      assert html =~ "popup-content"
      assert html =~ "San Francisco"
      assert html =~ "Golden Gate Bridge"
      assert html =~ "More Info"
    end

    test "respects open attribute when true" do
      assigns = %{
        id: "open-popup",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        open: true
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id} lng_lat={@lng_lat} open={@open}>
          <p>Content</p>
        </.popup>
        """)

      assert html =~ ~s(&quot;open&quot;:true)
    end

    test "respects open attribute when false" do
      assigns = %{
        id: "closed-popup",
        map_id: "test-map",
        lng_lat: [-74.5, 40],
        open: false
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id} lng_lat={@lng_lat} open={@open}>
          <p>Content</p>
        </.popup>
        """)

      assert html =~ ~s(&quot;open&quot;:false)
    end

    test "open defaults to true when lng_lat is provided" do
      assigns = %{
        id: "default-open-popup",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id} lng_lat={@lng_lat}>
          <p>Content</p>
        </.popup>
        """)

      assert html =~ ~s(&quot;open&quot;:true)
    end

    test "open defaults to false when lng_lat is not provided" do
      assigns = %{
        id: "no-position-popup",
        map_id: "test-map"
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id}>
          <p>Content</p>
        </.popup>
        """)

      assert html =~ ~s(&quot;open&quot;:false)
    end

    test "includes data-popup-content attribute on content div" do
      assigns = %{
        id: "content-popup",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id} lng_lat={@lng_lat}>
          <p>Test</p>
        </.popup>
        """)

      assert html =~ ~s(data-popup-content)
      assert html =~ ~s(id="content-popup-content")
    end

    test "the slot's element lays its children out as the popup's own content (#66)" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <.popup id="info" map_id="test-map" lng_lat={[-74.5, 40]}>
          <button id="more" phx-click="more">More</button>
        </.popup>
        """)

      assert html =~ ~s(<div id="info-content" data-popup-content style="display: contents;">)
      # Rendered once: the hook shows these very elements in the MapLibre popup.
      assert length(Regex.scan(~r/id="more"/, html)) == 1
    end

    test "popup container has display: none style" do
      assigns = %{
        id: "hidden-popup",
        map_id: "test-map",
        lng_lat: [-74.5, 40]
      }

      html =
        rendered_to_string(~H"""
        <.popup id={@id} map_id={@map_id} lng_lat={@lng_lat}>
          <p>Content</p>
        </.popup>
        """)

      assert html =~ ~s(style="display: none;")
    end

    test "focus_after_open is true unless given, as MapLibre's focusAfterOpen (#75)" do
      assigns = %{}

      default =
        rendered_to_string(~H"""
        <.popup id="p" map_id="map" lng_lat={[1, 2]}>Hi</.popup>
        """)

      off =
        rendered_to_string(~H"""
        <.popup id="p" map_id="map" lng_lat={[1, 2]} focus_after_open={false}>Hi</.popup>
        """)

      assert default =~ ~s(&quot;focusAfterOpen&quot;:true)
      assert off =~ ~s(&quot;focusAfterOpen&quot;:false)
      refute off =~ ~s(&quot;focusAfterOpen&quot;:true)
    end
  end

  describe "docs" do
    test "describe focus_after_open, and that a change rebuilds the popup (#75)" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(MaplibreX.Components.Popup)

      {_, _, _, %{"en" => doc}, _} =
        Enum.find(docs, &match?({{:function, :popup, 1}, _, _, _, _}, &1))

      assert doc =~ "* `focus_after_open` -"
      assert doc =~ "`class_name` and `focus_after_open` are read by MapLibre only"
    end

    test "name only functions the module defines (#37)" do
      {:docs_v1, _, _, _, %{"en" => moduledoc}, _, docs} =
        Code.fetch_docs(MaplibreX.Components.Popup)

      {_, _, _, %{"en" => doc}, _} =
        Enum.find(docs, &match?({{:function, :popup, 1}, _, _, _, _}, &1))

      calls =
        for text <- [moduledoc, doc],
            [call] <- Regex.scan(~r/MaplibreX\.Components\.Popup\.\w+\(.*\)/, text) do
          {{:., _, [_module, name]}, _, args} = Code.string_to_quoted!(call)
          {name, length(args)}
        end

      assert calls != []

      for {name, arity} <- calls do
        assert function_exported?(MaplibreX.Components.Popup, name, arity),
               "the docs call Popup.#{name}/#{arity}, which does not exist"
      end
    end

    test "say that the slot's elements are shown, and how to reach a LiveComponent from them (#66)" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(MaplibreX.Components.Popup)

      {_, _, _, %{"en" => doc}, _} =
        Enum.find(docs, &match?({{:function, :popup, 1}, _, _, _, _}, &1))

      assert doc =~ "exists once in the page"
      assert doc =~ "phx-target={@myself}"
    end

    test "say that the default anchor lets MapLibre choose" do
      {:docs_v1, _, _, _, _, _, docs} = Code.fetch_docs(MaplibreX.Components.Popup)

      {_, _, _, %{"en" => doc}, _} =
        Enum.find(docs, &match?({{:function, :popup, 1}, _, _, _, _}, &1))

      assert doc =~ "lets MapLibre choose"
    end
  end

  describe "JS commands act in the browser (#22)" do
    # Each one dispatches a DOM event to the popup's element, which its hook
    # handles, with the payload of the server event of the same name as its
    # detail: no event reaches the LiveView.
    alias MaplibreX.Components.Popup

    defp dispatched(%Phoenix.LiveView.JS{ops: ops}) do
      assert [["dispatch", %{event: event, to: to, detail: detail} = args]] = ops
      refute Map.has_key?(args, :bubbles)
      {event, to, detail}
    end

    test "open/2" do
      assert {"maplibrex:popup_open", "#my-popup", %{popup_id: "my-popup", lng_lat: [-74.5, 40]}} =
               dispatched(Popup.open("my-popup", [-74.5, 40]))
    end

    test "close/1" do
      assert {"maplibrex:popup_close", "#my-popup", %{popup_id: "my-popup"}} =
               dispatched(Popup.close("my-popup"))
    end

    test "toggle/1" do
      assert {"maplibrex:popup_toggle", "#my-popup", %{popup_id: "my-popup"}} =
               dispatched(Popup.toggle("my-popup"))
    end

    test "set_location/2" do
      assert {"maplibrex:popup_set_location", "#my-popup",
              %{popup_id: "my-popup", lng_lat: [-122.4, 37.8]}} =
               dispatched(Popup.set_location("my-popup", [-122.4, 37.8]))
    end
  end
end
