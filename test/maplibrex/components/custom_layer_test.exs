defmodule MaplibreX.Components.CustomLayerTest do
  use ExUnit.Case, async: true
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.CustomLayer

  @vertex "attribute vec2 a_position; uniform mat4 u_matrix; void main() { gl_Position = u_matrix * vec4(a_position, 0.0, 1.0); }"
  @fragment "precision mediump float; uniform vec3 u_color; void main() { gl_FragColor = vec4(u_color, 1.0); }"

  # `<.custom_layer>` with its shaders and `attrs`.
  defp render_custom(attrs) do
    assigns =
      %{
        id: "test-custom-layer",
        map_id: "test-map",
        vertex_shader: @vertex,
        fragment_shader: @fragment
      }
      |> Map.merge(Map.new(attrs))
      |> Map.put(:__changed__, nil)

    rendered_to_string(custom_layer(assigns))
  end

  describe "custom_layer/1 component" do
    test "renders a hidden element for its hook" do
      assigns = %{vertex: @vertex, fragment: @fragment}

      html =
        rendered_to_string(~H"""
        <.custom_layer id="test-custom-layer" map_id="test-map" vertex_shader={@vertex} fragment_shader={@fragment} />
        """)

      assert html =~ ~s(id="test-custom-layer")
      assert html =~ ~s(phx-hook="CustomLayerHook")
      assert html =~ ~s(data-config=)
      assert html =~ "display:none"
    end

    test "includes its id, map and shaders in data-config" do
      html = render_custom(%{})

      assert html =~ ~s(&quot;id&quot;:&quot;test-custom-layer&quot;)
      assert html =~ ~s(&quot;mapId&quot;:&quot;test-map&quot;)
      assert html =~ ~s(&quot;vertexShader&quot;)
      assert html =~ "attribute vec2 a_position"
      assert html =~ ~s(&quot;fragmentShader&quot;)
      assert html =~ "precision mediump float"
      refute html =~ "preset"
    end

    test "renders with custom uniforms" do
      html =
        render_custom(uniforms: %{u_color: [0.2, 0.6, 0.9], u_opacity: 0.8, u_point_size: 3.0})

      assert html =~ ~s(&quot;uniforms&quot;)
      assert html =~ ~s(&quot;u_color&quot;)
      assert html =~ ~s(&quot;u_opacity&quot;)
      assert html =~ ~s(&quot;u_point_size&quot;)
    end

    test "renders with before_id parameter" do
      assert render_custom(before_id: "water-layer") =~
               ~s(&quot;beforeId&quot;:&quot;water-layer&quot;)
    end

    test "renders with zoom constraints" do
      html = render_custom(min_zoom: 3, max_zoom: 15)

      assert html =~ ~s(&quot;minZoom&quot;:3)
      assert html =~ ~s(&quot;maxZoom&quot;:15)
    end

    test "renders with custom class" do
      assert render_custom(class: "my-custom-class") =~ ~s(class="my-custom-class")
    end

    test "handles nil uniforms gracefully" do
      assert render_custom(uniforms: nil) =~ ~s(&quot;uniforms&quot;:{})
    end

    test "omits nil optional parameters from config" do
      html = render_custom(before_id: nil, min_zoom: nil, max_zoom: nil)

      refute html =~ ~s(&quot;beforeId&quot;:null)
      refute html =~ ~s(&quot;minZoom&quot;:null)
      refute html =~ ~s(&quot;maxZoom&quot;:null)
    end

    test "formats uniforms with string keys" do
      html = render_custom(uniforms: %{:u_color => [1.0, 1.0, 1.0], "u_opacity" => 0.5})

      assert html =~ ~s(&quot;u_color&quot;)
      assert html =~ ~s(&quot;u_opacity&quot;)
    end

    test "supports empty uniforms map" do
      assert render_custom(uniforms: %{}) =~ ~s(&quot;uniforms&quot;:{})
    end
  end

  describe "custom_layer/1 without presets (#87)" do
    test "a missing shader raises, naming the shaders it needs and where the presets went" do
      for missing <- [:vertex_shader, :fragment_shader] do
        error = assert_raise ArgumentError, fn -> render_custom(%{missing => nil}) end

        assert error.message =~ ~s(<.custom_layer id="test-custom-layer">)
        assert error.message =~ "vertex_shader and fragment_shader"
        assert error.message =~ "<.flow_layer>"
      end
    end

    test "a preset raises: ocean_currents and wind_flow are presets of <.flow_layer> now" do
      error = assert_raise ArgumentError, fn -> render_custom(preset: "wind_flow") end

      assert error.message =~ "preset"
      assert error.message =~ "<.flow_layer>"
      assert error.message =~ ~s("wind_flow")
    end
  end

  describe "custom_layer/1 re-rendered after mount (#34)" do
    # On a re-render LiveView calls the component with `__changed__` naming
    # the attributes whose value changed, and sends the client only the
    # parts of the template that depend on a changed assign: the dynamics
    # that are not nil. `data-config` must be one of them.
    defp sent_on_rerender(assigns, changed) do
      rendered = custom_layer(Map.put(assigns, :__changed__, changed))

      rendered.dynamic.(true)
      |> Enum.reject(&is_nil/1)
      |> IO.iodata_to_binary()
    end

    @before %{
      id: "flow",
      map_id: "map",
      vertex_shader: "attribute vec2 a;",
      fragment_shader: "precision mediump float;",
      uniforms: %{"u_speed" => 1.0}
    }

    @changes [
      {:uniforms, %{"u_speed" => 2.0}, ~s(&quot;u_speed&quot;:2.0)},
      {:before_id, "labels", ~s(&quot;beforeId&quot;:&quot;labels&quot;)},
      {:min_zoom, 4, ~s(&quot;minZoom&quot;:4)},
      {:max_zoom, 12, ~s(&quot;maxZoom&quot;:12)},
      {:vertex_shader, "attribute vec2 a_position;",
       ~s(&quot;vertexShader&quot;:&quot;attribute vec2 a_position;&quot;)},
      {:fragment_shader, "precision mediump float;",
       ~s(&quot;fragmentShader&quot;:&quot;precision mediump float;&quot;)}
    ]

    for {attr, value, expected} <- @changes do
      test "sends the new data-config when #{attr} changes" do
        attr = unquote(attr)
        assigns = Map.put(@before, attr, unquote(Macro.escape(value)))

        assert sent_on_rerender(assigns, %{attr => true}) =~ ~s(data-config=")
        assert sent_on_rerender(assigns, %{attr => true}) =~ unquote(expected)
      end
    end
  end
end
