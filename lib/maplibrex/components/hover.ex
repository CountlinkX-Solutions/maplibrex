defmodule MaplibreX.Components.Hover do
  @moduledoc false
  # Hover without a round trip (#171), shared by the layer components whose
  # features MapLibre reports and whose paint can read feature state:
  # geojson_layer, circle_layer, line_layer, fill_layer, symbol_layer and
  # fill_extrusion_layer. Their hook gives the feature under the pointer the
  # feature state `hover` (assets/js/maplibrex/core/layer-hover.ts).
  #
  # The `hover` attribute goes into the component's `data-config` as
  # `hover: true` when it is set, and not at all otherwise, so the config of
  # a layer without it is the one 0.6.3 rendered. The JS commands `hover/2`
  # and `unhover/1` (`use MaplibreX.Components.Hover` defines them in the
  # component's module, with their docs) dispatch the layer's DOM commands,
  # with the payload of the server pushes of the same name.

  alias Phoenix.LiveView.JS

  @doc false
  # `config` with `hover: true` when the component `<.tag>` has `hover`; a
  # value that is not a boolean raises an ArgumentError, as `attr` checks
  # the type of a literal only.
  @spec put(map(), map(), atom()) :: map()
  def put(config, %{hover: true}, _component), do: Map.put(config, :hover, true)
  def put(config, %{hover: hover}, _component) when hover in [false, nil], do: config

  def put(_config, %{hover: other} = assigns, component) do
    raise ArgumentError,
          ~s(<.#{component} id="#{assigns[:id]}">: hover must be true or false, got: #{inspect(other)})
  end

  @doc false
  # `hover/2` of a layer component.
  def hover(layer_id, feature_id) when is_binary(feature_id) or is_integer(feature_id) do
    dispatch(layer_id, "hover", %{feature_id: feature_id})
  end

  def hover(_layer_id, feature_id) do
    raise ArgumentError,
          "hover/2 takes a feature id, a string or an integer, such as \"Z-1\", got: #{inspect(feature_id)}"
  end

  @doc false
  # `unhover/1` of a layer component.
  def unhover(layer_id), do: dispatch(layer_id, "unhover", %{})

  # The DOM event the layer's hook takes for `name`, dispatched to its
  # element with the payload of the `layer:<name>` server command (#22).
  defp dispatch(layer_id, name, payload) do
    JS.dispatch("maplibrex:layer_#{name}",
      to: "##{layer_id}",
      detail: Map.put(payload, :layer_id, layer_id)
    )
  end

  @doc false
  # The `hover` item of the attribute list of a layer component.
  def attribute_doc do
    String.trim_trailing("""
    * `hover` - Whether the feature under the pointer has the feature state
      `hover: true`, which paint properties read with
      `["feature-state", "hover"]`: set in the browser, with nothing pushed
      to the server, and taken off when the pointer leaves the feature (see
      "Hover" in the module docs). Defaults to `false`. Anything but a
      boolean raises an `ArgumentError`
    """)
  end

  @doc false
  # The "Hover" section of the docs of the layer component `tag`, with
  # `paint`, a paint property that reads the state, for its example.
  def section(tag, paint) do
    module = tag |> Macro.camelize() |> String.replace("Geojson", "GeoJSON")

    """
    ## Hover

    With `hover`, the feature under the pointer has the feature state
    `hover: true`, which paint properties read with
    `["feature-state", "hover"]`, and the pointer leaving the feature takes
    it off. The layer sets it in the browser, with no round trip: nothing is
    pushed to the server.

        <.#{tag}
          id="zones"
          map_id="my-map"
          #{source_attributes(tag)}
          hover
          paint={%{#{paint}}}
        />

    Where features overlap, the topmost one MapLibre reports is the one
    lit, and an HTML marker over a feature keeps that feature lit. The hover
    follows the pointer: it ends when the pointer leaves the map or the
    feature leaves the data, and after a camera move the feature lit is the
    one then under the pointer. While the map's style changes it holds, and
    once the new style is drawn it settles on the feature under the
    pointer. A new source, and the layer removed, end it. Touch screens have
    no hover: a touch lights nothing, and ends a hover the mouse left. The
    events `layer:feature_mouseenter` and `layer:feature_mouseleave`, and
    the `cursor`, are the same with `hover` as without it.

    A feature needs an id to be lit, as for feature state (see "Feature
    state"): without one, the layer warns once in the browser console.
    #{ids_paragraph(tag)}

    Each time the feature under the pointer changes, the layer's element
    dispatches `maplibrex:feature_hovered`, a DOM event that bubbles up to
    the window, with `layer_id` and `feature_id` in its `detail`, `nil` in
    Elixir terms (`null`) when no feature is under the pointer. The window
    hears every one: your JavaScript can light a row of a table with it, or
    send it to the server from a hook (see "Hover" in the JavaScript API
    guide). When the layer is removed, the window hears `null` at once;
    during a change of the map's style, the map may still draw the feature
    lit until the new style is in place.

    From outside the map, `hover/2` lights one feature of the layer, and
    `unhover/1` takes it off, in the browser: a row of a table can light its
    feature. The layer lights one feature from outside at a time, apart from
    the pointer's: one ending leaves the other. A change of the map's style
    ends it.

        <button
          :for={zone <- @zones}
          phx-focus={MaplibreX.Components.#{module}.hover("zones", zone.id)}
          phx-blur={MaplibreX.Components.#{module}.unhover("zones")}
        >
          {zone.name}
        </button>

    LiveView has no binding for the pointer entering an element: the
    JavaScript API guide shows a hook that runs the two commands as the
    pointer enters and leaves a row. The server can push the same,
    `layer:hover` (`layer_id`, `feature_id`) and `layer:unhover`
    (`layer_id`). Both go through the layer's feature state, as a key of
    their own: they leave the other keys alone. The key `hover` belongs to
    the layer, though, on a layer with `hover` or used with `hover/2`: the
    pointer leaving a feature takes off a `hover` your own JavaScript set
    on it. Give the state your JavaScript sets another key.
    """
  end

  # What the "Hover" section says of string ids: MapLibre reports every
  # GeoJSON "id" that is a string and not a number as 0 under the pointer,
  # which only a geojson_layer, owning its data, knows of.
  defp ids_paragraph("geojson_layer") do
    String.trim_trailing("""
    Features with ids that are strings and not numbers, such as `"Z-1"`,
    need `promote_id`: MapLibre reports every one of them as 0 under the
    pointer. Without it, the layer lights none of them, and warns once; so
    do the layer components drawn over its source. It then leaves the whole
    source alone: a feature of that data whose id is a number, 0 included,
    is not lit either.
    """)
  end

  defp ids_paragraph(_tag) do
    String.trim_trailing("""
    Over a GeoJSON source, features with ids that are strings and not
    numbers, such as `"Z-1"`, need the source's `promoteId`: MapLibre
    reports every one of them as 0 under the pointer. Over a
    `MaplibreX.Components.GeoJSONLayer`'s source, the layer knows its data:
    without `promote_id` it lights none of them, nor a feature of that data
    whose id is a number, 0 included, and warns once. Over a
    GeoJSON source of your own it cannot tell them apart, and lights the id
    0 for each of them.
    """)
  end

  # The attributes of the example that give the layer its features: its own
  # data for geojson_layer, a source it names for the others.
  defp source_attributes("geojson_layer"),
    do: ~s(type="fill"\n      data={@zones}\n      promote_id="code")

  defp source_attributes(_tag), do: ~s(source_id="zones-source")

  defmacro __using__(_opts) do
    quote do
      @doc """
      Lights the feature `feature_id` of a layer from outside the map, in
      the browser: it gets the feature state `hover: true` until
      `unhover/1`, or a `hover/2` for another feature of the layer (see
      "Hover" in the module docs). A feature id that is not a string or an
      integer raises an `ArgumentError`.

      ## Examples

          <button phx-focus={#{inspect(__MODULE__)}.hover("layer-id", "Z-1")}>
            Zone Z-1
          </button>
      """
      @spec hover(String.t(), String.t() | integer()) :: Phoenix.LiveView.JS.t()
      def hover(layer_id, feature_id), do: MaplibreX.Components.Hover.hover(layer_id, feature_id)

      @doc """
      Takes off the hover `hover/2` gave a feature of a layer, in the
      browser; the pointer's stays (see "Hover" in the module docs).

      ## Examples

          <button phx-blur={#{inspect(__MODULE__)}.unhover("layer-id")}>
            Zone Z-1
          </button>
      """
      @spec unhover(String.t()) :: Phoenix.LiveView.JS.t()
      def unhover(layer_id), do: MaplibreX.Components.Hover.unhover(layer_id)
    end
  end
end
