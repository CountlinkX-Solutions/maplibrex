defmodule MaplibreX.Components.CustomLayer do
  @moduledoc """
  Custom WebGL layer component for advanced visualizations.

  Enables custom WebGL rendering with GLSL shaders for particle systems,
  vector fields, and other custom effects.

  ## Usage

      <.custom_layer
        id="ocean-currents"
        map_id="my-map"
        preset="ocean_currents"
        uniforms={%{
          u_color: [0.2, 0.6, 0.9],
          u_opacity: 0.8,
          u_point_size: 3.0
        }}
      />

  ## Presets

  - `ocean_currents` - Ocean current visualization: ocean blue points,
    `u_color: [0.2, 0.6, 0.9]`, `u_opacity: 0.8`, `u_point_size: 3.0`
  - `wind_flow` - Wind flow visualization: light grey points,
    `u_color: [0.9, 0.9, 0.9]`, `u_opacity: 0.6`, `u_point_size: 2.0`

  Both draw with the uniforms `u_color` (three numbers), `u_opacity` and
  `u_point_size`, with the defaults above. A preset needs no `uniforms`;
  each uniform given in `uniforms`, or pushed (see Uniforms below),
  replaces its default, and the others keep theirs.

  ## Custom Shaders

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
  matrix as the uniform `u_matrix` (a `mat4`). A shader that is not given
  comes from `preset`.

  ## Uniforms

  `uniforms` maps uniform names to numbers (a `float`) or lists of 2, 3, 4
  or 16 numbers (a `vec2`, `vec3`, `vec4` or `mat4`). A `u_time` uniform
  animates the layer: the shaders get the time since the layer mounted, in
  seconds, whatever value is given, and the map draws every frame while at
  least one animated layer is on it. When the last one goes, or stops
  animating, the map's `repaint` is what the application had set.

  A new `uniforms` is drawn from the next frame. To change uniforms often,
  without a re-render, push them to the layer, by its id:

      push_event(socket, "update_uniforms_ocean-currents", %{uniforms: %{u_opacity: 0.4}})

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
  * `preset` - `"ocean_currents"` or `"wind_flow"`: the shaders not given
    as `vertex_shader` or `fragment_shader`.
  * `vertex_shader`, `fragment_shader` - GLSL source. A new `preset`,
    `vertex_shader` or `fragment_shader` after mount replaces the layer, in
    the same place, with one drawn with the new shaders (its particles
    start anew). Shaders that cannot be used (neither given nor in a known
    preset) are logged in the browser console, and the layer stays as it is.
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
  attr :preset, :string, default: nil
  attr :vertex_shader, :string, default: nil
  attr :fragment_shader, :string, default: nil
  attr :uniforms, :map, default: %{}
  attr :before_id, :string, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :class, :string, default: ""

  def custom_layer(assigns) do
    config =
      %{
        "id" => assigns.id,
        "mapId" => assigns.map_id,
        "type" => "particle_system",
        "preset" => assigns.preset,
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

  defp format_uniforms(uniforms) when is_map(uniforms) do
    Enum.into(uniforms, %{}, fn {k, v} -> {to_string(k), v} end)
  end

  defp format_uniforms(_), do: %{}
end
