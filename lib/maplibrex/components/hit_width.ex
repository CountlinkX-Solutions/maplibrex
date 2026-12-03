defmodule MaplibreX.Components.HitWidth do
  @moduledoc false
  # A wider pointer target (#173), shared by the layer components whose
  # features MapLibre reports: geojson_layer, circle_layer, line_layer,
  # fill_layer, symbol_layer and fill_extrusion_layer. Their hook answers
  # the pointer within `hit_width` pixels of what the layer draws
  # (assets/js/maplibrex/core/layer-pointer.ts).
  #
  # The attribute goes into the component's `data-config` as `hitWidth`
  # when it is set, and not at all otherwise, so the config of a layer
  # without it is the one 0.6.3 rendered.

  @doc false
  # `config` with `hitWidth` when the component `<.tag>` has `hit_width`: a
  # positive number of pixels. Anything else raises an ArgumentError, as
  # `attr` checks the type of a literal only.
  @spec put(map(), map(), atom()) :: map()
  def put(config, %{hit_width: nil}, _component), do: config

  def put(config, %{hit_width: width}, _component) when is_number(width) and width > 0,
    do: Map.put(config, :hitWidth, width)

  def put(_config, %{hit_width: other} = assigns, component) do
    raise ArgumentError,
          ~s(<.#{component} id="#{assigns[:id]}">: hit_width must be a positive number of pixels, ) <>
            "or nil, got: #{inspect(other)}"
  end

  @doc false
  # The `hit_width` item of the attribute list of a layer component.
  def attribute_doc do
    String.trim_trailing("""
    * `hit_width` - A number of pixels: the layer answers the pointer
      within that many pixels of what it draws, for its click and hover
      events, its `cursor` and its `hover`, so that a thin line can be
      clicked without aiming at it (see "Pointer target" in the module
      docs). `nil` (the default) answers exactly over what it draws, as
      before. Anything but a positive number raises an `ArgumentError`
    """)
  end

  @doc false
  # The "Pointer target" section of the docs of the layer component `tag`.
  def section(tag) do
    """
    ## Pointer target

    MapLibre answers the pointer over what a layer draws: a line two pixels
    wide is a target two pixels wide. With `hit_width`, the layer answers
    it within that many pixels of what it draws, on every side:

        <.#{tag}
          id="routes"
          map_id="my-map"
          #{source_attribute(tag)}
          events={["layer:feature_clicked"]}
          hit_width={12}
        />

    Its `layer:feature_clicked`, `layer:feature_mouseenter` and
    `layer:feature_mouseleave`, its `cursor` and its `hover` all answer over
    that area, with the same payloads as without it. The feature is the one
    under the pointer when there is one; otherwise the nearest within reach,
    found with boxes that widen around the pointer to a third, two thirds
    and the whole of `hit_width`, the topmost among those found in the same
    box. `layer:feature_mouseenter` comes once as the pointer comes within
    reach of the layer's features, not again between two of them, and
    `layer:feature_mouseleave` once none is within reach, as without
    `hit_width`; a new `hit_width`, or one given or taken off, while the
    pointer is within reach keeps them in pairs: the leave comes at the next
    move, if the pointer is out of reach then. On a touch screen a tap near a
    thin line clicks it: MapLibre gives the map a click after a tap. For a
    symbol, the reach is measured from the box MapLibre keeps around its
    icon or text, which includes `icon-padding` and `text-padding`.

    The layer asks MapLibre which features are within reach on every move
    of the pointer over the map, a box `hit_width` pixels each way around
    it: a large width over a dense layer costs a larger query on every move
    of the pointer. A dozen pixels or so is enough for a finger.
    """
  end

  # The attribute that gives the layer of the example its features.
  defp source_attribute("geojson_layer"), do: ~s(type="line"\n      data={@routes})
  defp source_attribute(_tag), do: ~s(source_id="routes-source")

  @doc false
  # The "Hollow polygons" section of the fill and line layer docs: a
  # transparent fill answers in its whole area, as MapLibre tests no
  # opacity in a query.
  def hollow_polygons do
    """
    ## Hollow polygons

    A polygon drawn by its outline alone answers the pointer only on the
    outline. A `MaplibreX.Components.FillLayer` with `fill-opacity` 0 over
    the same source draws nothing, and answers in its whole area: MapLibre
    looks at no opacity when it finds the features under the pointer, only
    at `visibility`, the zoom range and the `filter`. Put it next to the
    `MaplibreX.Components.LineLayer` that draws the outline:

        <.fill_layer
          id="zones-area"
          map_id="my-map"
          source_id="zones"
          paint={%{"fill-opacity" => 0}}
          events={["layer:feature_clicked"]}
          hover
        />
        <.line_layer
          id="zones-outline"
          map_id="my-map"
          source_id="zones"
          paint={%{"line-color" => ["case", ["boolean", ["feature-state", "hover"], false], "#e55e5e", "#3887be"]}}
          hover
          hit_width={8}
        />

    The zone is clicked anywhere inside it, and with `hover` on both layers
    it lights up from inside and near its outline: the two layers set the
    same key on the same source, and the zone stays lit while either holds
    it (see "Hover"). Its outline answers within `hit_width` pixels outside
    the zone too.

    Put the events on the layer whose area you mean. On the fill, as above,
    a click anywhere inside the zone pushes one `layer:feature_clicked`, but
    a click just outside, where the outline's `hit_width` lights the zone,
    pushes none. On the line, with `hit_width`, a click on or near the
    outline pushes one, and a click inside the zone none. With the events on
    both, a click on the outline pushes one from each layer.
    """
  end
end
