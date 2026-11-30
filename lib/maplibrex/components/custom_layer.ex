defmodule MaplibreX.Components.CustomLayer do
  @moduledoc """
  Custom WebGL layer component for advanced visualizations.

  Draws points with your own GLSL shaders and uniforms.

  ## Usage

      <.custom_layer
        id="custom"
        map_id="my-map"
        vertex_shader={@vertex_glsl}
        fragment_shader={@fragment_glsl}
        uniforms={%{u_color: [0.2, 0.6, 1.0], u_opacity: 0.8, u_point_size: 4.0}}
      />

  The layer draws 1000 points at random positions. The vertex shader gets
  each one's position as the attribute `a_position` (a `vec2` in MapLibre's
  mercator coordinates, 0 to 1 on both axes) and MapLibre's projection
  matrix as the uniform `u_matrix` (a `mat4`). Both shaders are needed.

  For particles that follow a vector field, such as wind or ocean currents,
  use `MaplibreX.Components.FlowLayer`: the `ocean_currents` and `wind_flow`
  presets this component had until 0.3.0 are presets of `<.flow_layer>`
  since 0.4.0.

  ## Uniforms

  `uniforms` maps uniform names to numbers (a `float`) or lists of 2, 3, 4
  or 16 numbers (a `vec2`, `vec3`, `vec4` or `mat4`). A `u_time` uniform
  animates the layer: the shaders get the time since the layer mounted, in
  seconds, whatever value is given, and the map draws every frame while at
  least one animated layer is on it. When the last one goes, or stops
  animating, the map's `repaint` is what the application had set.

  A new `uniforms` is drawn from the next frame. To change uniforms often,
  without a re-render, push them to the layer, by its id:

      push_event(socket, "update_uniforms_custom", %{uniforms: %{u_opacity: 0.4}})

  The uniforms pushed are merged over the current ones, and kept until the
  `uniforms` attribute changes.

  ## Placement

  The component can come before or after its `<.map>` in the template: the
  layer is added as soon as the map can take it. It goes under the
  `before_id` layer, or on top of the map's layers. A `before_id` that is
  not on the map puts the layer on top, with a warning in the browser
  console, until that layer appears.

  After a style change (a new `style` on the map,
  `MaplibreX.Components.Map.set_style/2` or the `map:set_style` event) the
  layer goes back to that place once the new style is in place, with the
  layer components around it in the order they were added in. A style
  change made with `map.setStyle` in your own JavaScript is not followed.
  """

  use Phoenix.Component

  @doc """
  Renders a custom WebGL layer.

  ## Attributes

  * `id` (required) - Unique identifier for the layer. Read at mount.
  * `map_id` (required) - ID of the map to attach to. Read at mount.
  * `vertex_shader` (required), `fragment_shader` (required) - GLSL
    source. A new `vertex_shader` or `fragment_shader` after mount replaces
    the layer, in the same place, with one drawn with the new shaders (its
    points start anew). Without either, the component raises an
    `ArgumentError`.
  * `uniforms` - The shaders' uniforms; see Uniforms above. A new value
    after mount is drawn from the next frame.
  * `before_id` - ID of the layer to draw this one under; on top when not
    given. A new value after mount moves the layer.
  * `min_zoom`, `max_zoom` - The zoom range the layer is drawn in. A new
    value after mount applies at once; a bound no longer given adds the
    layer again, without it (its particles start anew).
  * `class` - Classes for the component's hidden element.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :vertex_shader, :string, required: true
  attr :fragment_shader, :string, required: true
  attr :uniforms, :map, default: %{}
  attr :before_id, :string, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :class, :string, default: ""

  def custom_layer(assigns) do
    shaders!(assigns)

    config =
      %{
        "id" => assigns.id,
        "mapId" => assigns.map_id,
        "type" => "particle_system",
        "vertexShader" => assigns.vertex_shader,
        "fragmentShader" => assigns.fragment_shader,
        "uniforms" => format_uniforms(assigns.uniforms),
        "beforeId" => assigns.before_id,
        "minZoom" => assigns.min_zoom,
        "maxZoom" => assigns.max_zoom
      }
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Enum.into(%{})

    # `assign/3`, not `Map.put/3`: LiveView sends a re-rendered `data-config`
    # only when it knows `config_json` changed (#34).
    assigns = assign(assigns, :config_json, Jason.encode!(config))

    ~H"""
    <div
      id={@id}
      phx-hook="CustomLayerHook"
      data-config={@config_json}
      class={@class}
      style="display:none;"
    />
    """
  end

  # The presets went to <.flow_layer> in 0.4.0 (#87): a template that still
  # gives one, or no shaders, learns where they are.
  defp shaders!(%{preset: preset} = assigns) when not is_nil(preset) do
    raise ArgumentError,
          "#{tag(assigns)}: preset was removed in 0.4.0, got: #{inspect(preset)}. " <>
            ~s("ocean_currents" and "wind_flow" are presets of <.flow_layer> now, which moves ) <>
            "particles along a vector field; a custom layer needs its own vertex_shader and " <>
            "fragment_shader"
  end

  defp shaders!(assigns) do
    unless is_binary(assigns[:vertex_shader]) and is_binary(assigns[:fragment_shader]) do
      raise ArgumentError,
            "#{tag(assigns)}: vertex_shader and fragment_shader are both required. The " <>
              ~s("ocean_currents" and "wind_flow" presets, which drew without them until ) <>
              "0.3.0, are presets of <.flow_layer> since 0.4.0"
    end
  end

  defp tag(assigns), do: ~s(<.custom_layer id="#{assigns[:id]}">)

  defp format_uniforms(uniforms) when is_map(uniforms) do
    Enum.into(uniforms, %{}, fn {k, v} -> {to_string(k), v} end)
  end

  defp format_uniforms(_), do: %{}
end
