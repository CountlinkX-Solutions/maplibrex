defmodule MaplibreX.Components.FlowLayer do
  @moduledoc """
  A flow over the map: particles that travel along a vector field, such as
  wind or ocean currents, leave short trails and are coloured by speed.

  The field is an image (see The field image below). The particles move and
  are drawn on the GPU, with WebGL 2, and the map repaints every frame while
  the layer is drawn.

  ## Example

      <.map id="weather" center={[-30.0, 35.0]} zoom={2}>
        <.flow_layer
          id="wind"
          map_id="weather"
          field="/fields/wind-10m.png"
          bounds={[-180.0, -90.0, 180.0, 90.0]}
          u_range={[-21.32, 26.8]}
          v_range={[-21.57, 21.42]}
          particles={8000}
          speed_factor={4}
          trail={0.96}
          color_ramp={[
            {0.0, "#3288bd"},
            {10.0, "#fee08b"},
            {30.0, "#d53e4f"}
          ]}
          before_id="waterway-label"
        />
      </.map>

  Or start from a preset and set only the field:

      <.flow_layer
        id="currents"
        map_id="ocean"
        preset="ocean_currents"
        field="/fields/currents.png"
        bounds={[-180.0, -80.0, 180.0, 80.0]}
        u_range={[-2.0, 2.0]}
        v_range={[-2.0, 2.0]}
      />

  ## The field image

  `field` is the URL of an image whose pixels hold the flow:

  - **Red is `u`**, the eastward component of the flow, and **green is `v`**,
    the northward one. Blue is not read.
  - A channel byte `b`, from 0 to 255, stands for
    `min + (max - min) * b / 255`, where `[min, max]` is `u_range` for red
    and `v_range` for green. So `u = u_min + (u_max - u_min) * red / 255`:
    with `u_range={[-20, 20]}`, red 0 is 20 westward, red 255 is 20
    eastward, and a flow of 0 is red 127.5, which rounds to 128 (0.08). To
    make a pixel from a value, take `round((u - u_min) / (u_max - u_min) * 255)`.
  - **Alpha marks data**: a pixel whose alpha is 128 or more has data; one
    under 128 has none (land, in a field of ocean currents). No particle
    goes there, and the flow slows down to nothing next to it. Use alpha
    255 or 0: a browser decodes a pixel that is partly transparent with less
    precise red and green.
  - **Geography**: the image covers `bounds`, `[west, south, east, north]`
    in degrees, which are the outer edges of its pixels. Its columns are
    evenly spaced in longitude from west (the first column) to east, and its
    rows evenly spaced in latitude from north (**the first, top row**) to
    south (plate carrée, or equirectangular). Each pixel holds the flow at
    its centre: column `i` of `width` is at longitude
    `west + (i + 0.5) * (east - west) / width`, and row `j` of `height` at
    latitude `north - (j + 0.5) * (north - south) / height`. Between pixel
    centres the flow is interpolated linearly.
  - **The antimeridian**: a field 360 degrees wide (`bounds` of
    `[-180, -90, 180, 90]`, or `[0, -90, 360, 90]`) wraps around: its east
    edge meets its west edge. A regional field that crosses the antimeridian
    goes on east of 180: `[120, -60, 300, 60]` covers 120°E to 60°W.
  - **Format**: a lossless format the browser decodes, PNG (or lossless
    WebP); not JPEG, whose compression changes the values. The image is
    fetched by the browser, so it is a URL the page can reach: on another
    origin, the server has to allow it with CORS
    (`Access-Control-Allow-Origin`). Its size is at most the GPU's largest
    texture, 4096 pixels a side on most devices.

  A 1° global wind field from a weather model, 360 by 181 points from 90°N
  to 90°S, makes an image of 360 by 181 pixels with `bounds` of
  `[-180.5, -90.5, 179.5, 90.5]` when its first column is at 180°W, or
  close enough with `[-180, -90, 180, 90]`. Its top and bottom rows are
  centred on the poles, and its first column on 180°W, so the outer edges
  of their pixels lie half a pixel beyond: `bounds` may go up to 5 degrees
  past the poles and west of 180°W for that, which covers grids up to 10
  degrees apart. Particles still stop where Mercator does, at about 85°N
  and 85°S.

  ## Speed, trails and colour

  - `speed_factor` is a speed on screen: a particle where the flow's speed is
    `s` (`sqrt(u² + v²)`, in the field's units) moves `speed_factor * s` CSS
    pixels a second, at every zoom. On a globe, that is the speed near the
    centre of the view.
  - Particles start at random places in the part of the field in view, and
    start again elsewhere after 5 seconds on average, when they leave the
    view or reach a place without data. After the camera moves, they are in
    the new view from the next frame on.
  - `trail` is how much of a trail is left after a sixtieth of a second:
    0 draws no trail, 0.96 trails about half a second long. While the camera
    moves, trails are cleared every frame instead of smeared across the map,
    and grow back once it stops.
  - `color_ramp` colours a particle by the speed where it is: a list of
    `{speed, color}` stops by increasing speed, colours in hexadecimal
    (`"#rgb"`, `"#rgba"`, `"#rrggbb"`, `"#rrggbbaa"`). The ramp covers the
    speeds from its first stop to its last: a slower particle takes the
    first colour, a faster one the last, and one in between a colour
    interpolated between the two stops around its speed.

  ## Presets

  A preset sets the attributes below for a kind of flow; each attribute given
  replaces the preset's value. Without a preset, a layer draws white
  particles with the first row's values.

  | preset             | particles | speed_factor | trail | particle_size | opacity | color_ramp |
  | ------------------ | --------- | ------------ | ----- | ------------- | ------- | ---------- |
  | none               | 5000      | 4.0          | 0.96  | 1.5           | 0.9     | `[{0, "#ffffff"}]` |
  | `"wind_flow"`      | 8000      | 4.0          | 0.97  | 1.5           | 0.9     | 0 to 30 (m/s): `#3288bd` (0), `#66c2a5` (3), `#abdda4` (6), `#e6f598` (9), `#fee08b` (12), `#fdae61` (15), `#f46d43` (20), `#d53e4f` (30) |
  | `"ocean_currents"` | 10000     | 40.0         | 0.97  | 1.5           | 0.9     | 0 to 2 (m/s): `#253494` (0), `#2c7fb8` (0.25), `#41b6c4` (0.5), `#a1dab4` (1), `#ffffcc` (2) |

  `wind_flow` suits wind in metres a second, `ocean_currents` currents in
  metres a second, which are about a tenth as fast: its particles move ten
  times as many pixels per unit of speed. A preset does not set `field`,
  `bounds`, `u_range` or `v_range`: they describe your image.

  ## Updates

  Every attribute but `id` and `map_id` follows the assigns after mount,
  without rebuilding the layer:

  - A new `field` is loaded while the old one stays on the map, and replaces
    it once it has loaded, with the `bounds`, `u_range` and `v_range` given
    with it; the particles carry on from where they are. That is how a new
    forecast hour, or another variable, comes in. One field is drawn at a
    time: there is no blending between two.
  - New `bounds`, `u_range` or `v_range` with the same `field` apply to it
    at once, without loading it again.
  - A new `particles` keeps the particles there are (as many as there still
    are); a new `preset`, `speed_factor`, `trail`, `particle_size`,
    `opacity` or `color_ramp` applies from the next frame.

  A field that cannot be loaded (a wrong URL, a server that does not allow
  CORS, an image that cannot be decoded) is logged in the browser console,
  pushed as `flow:error` when asked for, and leaves the field drawn as it is.

  ## Placement

  The layer goes under the `before_id` layer, or on top of the map's
  layers, as the other layer components do: it can come before or after its
  `<.map>` in the template, and goes back to its place after a style change
  made through the map component (a new `style`,
  `MaplibreX.Components.Map.set_style/2` or the `map:set_style` event), and
  on a `<.map>` rendered again under its id. `min_zoom` and `max_zoom` set
  the zoom range it is drawn in; outside it, the map stops repainting for
  it. When the component is removed, the layer, its GPU resources and its
  continuous repaint go with it.

  ## Projections

  Mercator and the globe (MapLibre's `globe` projection) are both
  supported: the particles are drawn with the projection MapLibre draws,
  and on a globe only on the side facing the viewer. On a globe, particles
  start evenly over the sphere, and their speed on screen is
  `speed_factor * s` near the centre of the view. On both, particles are
  drawn between latitudes 85.05°S and 85.05°N, where Mercator ends, and on
  the world copy nearest the centre of the map. With terrain on, the layer
  is drawn at sea level, not draped over the terrain.

  ## Browser support

  The layer needs WebGL 2, which maplibre-gl 6 always uses and maplibre-gl 5
  uses wherever the browser has it. On a map with only WebGL 1, it logs an
  error in the browser console and draws nothing.

  ## Events

  The layer pushes only the events its `events` attribute names, none
  without it:

  * `"flow:clicked"` - the map was clicked where the layer draws: the flow
    of the field drawn at that point.

        %{
          "layer_id" => "wind",
          "layerId" => "wind",
          "lngLat" => [-30.5, 41.2],
          "u" => 7.1,
          "v" => -2.4,
          "speed" => 7.49,
          "direction" => 108.7
        }

    `lngLat` is the point clicked, its longitude wrapped to -180 to under
    180. `u` (eastward) and `v` (northward) are in the field's units, those
    of `u_range` and `v_range`, interpolated between pixel centres as the
    particles see them; `speed` is `sqrt(u² + v²)` in the same units.
    `direction` is **the direction the flow goes towards**, in degrees
    clockwise from north, from 0 to under 360: 0 is a flow going north, 90
    one going east (the oceanographic convention, and the way the particles
    move). Winds are usually given by the direction they come from (the
    meteorological convention): that is `:math.fmod(direction + 180, 360)`, as in
    the example below. `direction` is `nil` where the flow is still. Nothing
    is pushed for a click outside the field or where it has no data, before
    the field has loaded, or while the zoom is outside `min_zoom` and
    `max_zoom`. The layer listens for clicks only while it is asked for this
    event.

  * `"flow:error"` - the field image could not be loaded:
    `%{"layer_id" => id, "layerId" => id, "field" => url, "error" => message}`.
    The field drawn before, if any, stays.

  For example:

      def handle_event("flow:clicked", %{"speed" => speed, "direction" => towards}, socket) do
        # The wind comes from the opposite direction: meteorologists give that one.
        from = if towards, do: :math.fmod(towards + 180, 360)
        {:noreply, assign(socket, wind: %{speed: speed, from: from})}
      end

      def handle_event("flow:error", %{"field" => url, "error" => message}, socket) do
        {:noreply, put_flash(socket, :error, "Cannot load \#{url}: \#{message}")}
      end
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(flow:clicked flow:error)

  @doc false
  def __events__, do: @events

  # What a layer without a preset draws with, and each preset's values; an
  # attribute given replaces them one by one.
  @defaults %{
    particles: 5000,
    speed_factor: 4.0,
    trail: 0.96,
    particle_size: 1.5,
    opacity: 0.9,
    color_ramp: [{0, "#ffffff"}]
  }

  @presets %{
    "wind_flow" => %{
      particles: 8000,
      speed_factor: 4.0,
      trail: 0.97,
      particle_size: 1.5,
      opacity: 0.9,
      color_ramp: [
        {0, "#3288bd"},
        {3, "#66c2a5"},
        {6, "#abdda4"},
        {9, "#e6f598"},
        {12, "#fee08b"},
        {15, "#fdae61"},
        {20, "#f46d43"},
        {30, "#d53e4f"}
      ]
    },
    "ocean_currents" => %{
      particles: 10_000,
      speed_factor: 40.0,
      trail: 0.97,
      particle_size: 1.5,
      opacity: 0.9,
      color_ramp: [
        {0.0, "#253494"},
        {0.25, "#2c7fb8"},
        {0.5, "#41b6c4"},
        {1.0, "#a1dab4"},
        {2.0, "#ffffcc"}
      ]
    }
  }

  @max_particles 1_000_000
  @max_particle_size 64

  @doc """
  Renders a flow layer.

  ## Attributes

  * `id` (required) - Unique identifier for the layer. Read at mount.
  * `map_id` (required) - ID of the map to attach to. Read at mount.
  * `field` (required) - The URL of the field image; see The field image.
  * `bounds` - `[west, south, east, north]`, in degrees: the outer edges of
    the image. `[-180, -90, 180, 90]` when not given. West from -185 to
    under 180, east after west and at most 360 degrees east of it, south
    under north, both from -95 to 95: up to 5 degrees past 180°W and the
    poles, for the edges of pixels centred on them (see The field image).
  * `u_range` (required), `v_range` (required) - `[min, max]`: the
    eastward (`u`, red) and northward (`v`, green) components of the flow at
    bytes 0 and 255, in the field's units. `min` under `max`.
  * `preset` - `"wind_flow"` or `"ocean_currents"`: the values of the five
    attributes below that are not given; see Presets.
  * `particles` - How many particles: an integer from 1 to 1000000.
  * `speed_factor` - CSS pixels a second a particle moves per unit of speed:
    a number of 0 or more (0 stops the particles).
  * `trail` - How much of a trail is left after a sixtieth of a second: a
    number from 0 (no trail) to under 1.
  * `particle_size` - A particle's diameter, in CSS pixels: a number over 0,
    up to 64.
  * `opacity` - The layer's opacity: a number from 0 to 1.
  * `color_ramp` - The colour of a particle by the speed where it is: a list
    of `{speed, color}` tuples by increasing speed, colours in hexadecimal.
  * `before_id` - ID of the layer to draw this one under; on top when not
    given. A new value after mount moves the layer.
  * `min_zoom`, `max_zoom` - The zoom range the layer is drawn in.
  * `events` - #{Events.doc(@events)}
  * `class` - Classes for the component's hidden element.

  An attribute out of its range raises an `ArgumentError` when the
  component renders, naming it and the value given.

  ## Events

  * `flow:clicked` - The map was clicked where the layer draws: the flow
    there (`u`, `v`, `speed`, and the `direction` it goes towards); see
    Events above.
  * `flow:error` - The field image could not be loaded; see Events above.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :field, :any, required: true, doc: "the URL of the field image"
  attr :bounds, :list, default: [-180, -90, 180, 90]
  attr :u_range, :list, required: true
  attr :v_range, :list, required: true
  attr :preset, :string, default: nil
  attr :particles, :any, default: nil, doc: "integer"
  attr :speed_factor, :any, default: nil, doc: "number"
  attr :trail, :any, default: nil, doc: "number from 0 to under 1"
  attr :particle_size, :any, default: nil, doc: "number, CSS pixels"
  attr :opacity, :any, default: nil, doc: "number from 0 to 1"
  attr :color_ramp, :any, default: nil, doc: "a list of {speed, color} tuples"
  attr :before_id, :string, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"
  attr :class, :string, default: ""

  def flow_layer(assigns) do
    tag = ~s(<.flow_layer id="#{assigns.id}">)
    values = Map.merge(@defaults, preset!(assigns.preset, tag))
    value = fn key -> if is_nil(assigns[key]), do: values[key], else: assigns[key] end

    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        field: field!(assigns.field, tag),
        bounds: bounds!(assigns.bounds, tag),
        uRange: range!(assigns.u_range, "u_range", tag),
        vRange: range!(assigns.v_range, "v_range", tag),
        particles: particles!(value.(:particles), tag),
        speedFactor: number!(value.(:speed_factor), "speed_factor", &(&1 >= 0), tag),
        trail: number!(value.(:trail), "trail", &(&1 >= 0 and &1 < 1), tag),
        particleSize:
          number!(
            value.(:particle_size),
            "particle_size",
            &(&1 > 0 and &1 <= @max_particle_size),
            tag
          ),
        opacity: number!(value.(:opacity), "opacity", &(&1 >= 0 and &1 <= 1), tag),
        colorRamp: color_ramp!(value.(:color_ramp), tag),
        beforeId: assigns.before_id,
        minZoom: assigns.min_zoom,
        maxZoom: assigns.max_zoom
      }
      |> Enum.reject(fn {_k, v} -> is_nil(v) end)
      |> Map.new()

    # `assign/3`, not `Map.put/3`: LiveView sends a re-rendered `data-config`
    # only when it knows `config` changed (#34).
    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="FlowLayerHook"
      data-config={@config}
      class={@class}
      style="display:none;"
    />
    """
  end

  defp preset!(nil, _tag), do: %{}

  defp preset!(name, tag) do
    case Map.fetch(@presets, name) do
      {:ok, values} ->
        values

      :error ->
        raise ArgumentError,
              "#{tag}: preset must be one of " <>
                "#{@presets |> Map.keys() |> Enum.sort() |> Enum.map_join(", ", &inspect/1)}, " <>
                "got: #{inspect(name)}"
    end
  end

  defp field!(url, _tag) when is_binary(url) and url != "", do: url

  defp field!(other, tag) do
    raise ArgumentError,
          "#{tag}: field must be the URL of the field image, a non-empty string, got: #{inspect(other)}"
  end

  defp bounds!(bounds, tag) do
    if valid_bounds?(bounds), do: bounds, else: bounds_error(bounds, tag)
  end

  # `bounds` are the outer edges of the image's pixels, and a grid with points
  # on the poles or at 180°W has pixels centred there, whose edges lie half a
  # cell beyond them (#111). The engine takes such bounds: particles stay
  # within Mercator's latitudes and only the mapping from latitude to row
  # uses south and north. This margin allows half a cell of a grid up to 10
  # degrees apart.
  @edge_margin 5

  defp valid_bounds?([west, south, east, north] = bounds) do
    Enum.all?(bounds, &is_number/1) and west >= -180 - @edge_margin and west < 180 and
      east > west and east <= west + 360 and south >= -90 - @edge_margin and
      north <= 90 + @edge_margin and south < north
  end

  defp valid_bounds?(_bounds), do: false

  defp bounds_error(bounds, tag) do
    raise ArgumentError,
          "#{tag}: bounds must be [west, south, east, north] in degrees, the outer edges of the " <>
            "image's pixels: west from #{-180 - @edge_margin} to under 180, east after west and " <>
            "at most 360 degrees east of it, south under north, both from #{-90 - @edge_margin} " <>
            "to #{90 + @edge_margin}, got: #{inspect(bounds)}"
  end

  defp range!([min, max] = range, _name, _tag)
       when is_number(min) and is_number(max) and min < max,
       do: range

  defp range!(other, name, tag) do
    raise ArgumentError,
          "#{tag}: #{name} must be [min, max], two numbers with min under max, got: #{inspect(other)}"
  end

  defp particles!(count, _tag) when is_integer(count) and count >= 1 and count <= @max_particles,
    do: count

  defp particles!(other, tag) do
    raise ArgumentError,
          "#{tag}: particles must be an integer from 1 to #{@max_particles}, got: #{inspect(other)}"
  end

  defp number!(value, name, valid?, tag) do
    if is_number(value) and valid?.(value) do
      value
    else
      raise ArgumentError,
            "#{tag}: #{name} must be #{expected(name)}, got: #{inspect(value)}"
    end
  end

  defp expected("speed_factor"), do: "a number of 0 or more"
  defp expected("trail"), do: "a number from 0 to under 1"
  defp expected("particle_size"), do: "a number over 0, up to #{@max_particle_size}"
  defp expected("opacity"), do: "a number from 0 to 1"

  defp color_ramp!([_ | _] = stops, tag) do
    pairs = Enum.map(stops, &stop!(&1, stops, tag))
    speeds = Enum.map(pairs, &hd/1)

    if speeds == Enum.sort(speeds) and speeds == Enum.dedup(speeds) do
      pairs
    else
      color_ramp_error(stops, tag)
    end
  end

  defp color_ramp!(other, tag), do: color_ramp_error(other, tag)

  defp stop!({speed, color}, stops, tag) when is_number(speed) and is_binary(color) do
    if Regex.match?(~r/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, color) do
      [speed, color]
    else
      color_ramp_error(stops, tag)
    end
  end

  defp stop!(_stop, stops, tag), do: color_ramp_error(stops, tag)

  defp color_ramp_error(ramp, tag) do
    raise ArgumentError,
          "#{tag}: color_ramp must be a list of {speed, color} stops by increasing speed, " <>
            ~s|colors in hexadecimal ("#rgb", "#rgba", "#rrggbb" or "#rrggbbaa"), got: | <>
            inspect(ramp)
  end
end
