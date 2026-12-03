defmodule MaplibreX.Components.FeatureState do
  @moduledoc false
  # Feature state (#170), shared by the layer components that take it,
  # `geojson_layer` and the layers over a source they name: the check of
  # the `feature_state` attribute, the JS commands `set_feature_state/3`
  # and `remove_feature_state/1,2` (`use MaplibreX.Components.FeatureState`
  # defines them in the component's module, with their docs), and the docs
  # of the layers over a source they name.

  alias Phoenix.LiveView.JS

  @doc false
  # `states`, the `feature_state` of the component `<.tag id="id">`: nil, or
  # a map of feature id, a string or an integer, to a map of state, keyed by
  # atoms or strings, with each id once as JSON has it (21 and "21" are one
  # key there). Raises an ArgumentError for anything else.
  def check!(_tag, _id, nil), do: nil

  def check!(tag, id, states) do
    unless is_map(states) and Enum.all?(states, &entry?/1) do
      raise ArgumentError,
            ~s(<.#{tag} id="#{id}">: feature_state must be a map of feature id, a string ) <>
              "or an integer, to a map of state, keyed by atoms or strings, such as " <>
              ~s(%{"V-21" => %{selected: true}}, got: #{inspect(states, limit: 5, printable_limit: 100)})
    end

    # The ids become JSON keys, strings: 21 and "21" would be one key, given twice.
    case states |> Map.keys() |> Enum.map(&to_string/1) |> duplicate() do
      nil ->
        states

      feature_id ->
        raise ArgumentError,
              ~s(<.#{tag} id="#{id}">: feature_state gives the feature id "#{feature_id}" twice, ) <>
                "as an integer and as a string, which are one feature in the browser; give it once, " <>
                "got: #{inspect(states, limit: 5, printable_limit: 100)}"
    end
  end

  defp entry?({id, state}) when (is_binary(id) or is_integer(id)) and is_map(state),
    do: Enum.all?(Map.keys(state), &(is_binary(&1) or is_atom(&1)))

  defp entry?(_entry), do: false

  # An element `list` holds more than once, or nil.
  defp duplicate(list) do
    list |> Enum.frequencies() |> Enum.find_value(fn {element, count} -> count > 1 && element end)
  end

  @doc false
  # `set_feature_state/3` of a layer component.
  def set(layer_id, feature_id, state) when is_map(state) do
    dispatch(layer_id, "set_feature_state", %{states: %{feature_id => state}})
  end

  @doc false
  # `remove_feature_state/1,2` of a layer component.
  def remove(layer_id, options) do
    dispatch(layer_id, "remove_feature_state", Enum.reduce(options, %{}, &removal_option!/2))
  end

  defp removal_option!({:ids, ids}, payload) when is_list(ids) do
    if Enum.all?(ids, &(is_binary(&1) or is_integer(&1))),
      do: Map.put(payload, :ids, ids),
      else: raise_removal_option!({:ids, ids})
  end

  defp removal_option!({:key, key}, payload) when is_binary(key) and key != "",
    do: Map.put(payload, :key, key)

  defp removal_option!({:key, key}, payload)
       when is_atom(key) and key not in [nil, true, false],
       do: Map.put(payload, :key, Atom.to_string(key))

  defp removal_option!(option, _payload), do: raise_removal_option!(option)

  defp raise_removal_option!(option) do
    raise ArgumentError,
          "remove_feature_state/2 takes ids: a list of feature ids, strings or integers, " <>
            ~s(and key: the name of a key of the state, such as "selected"; got: #{inspect(option)})
  end

  # The DOM event the layer's hook takes for `name`, dispatched to its
  # element with the payload of the `layer:<name>` server command (#22).
  defp dispatch(layer_id, name, payload) do
    JS.dispatch("maplibrex:layer_#{name}",
      to: "##{layer_id}",
      detail: Map.put(payload, :layer_id, layer_id)
    )
  end

  @doc false
  # The `feature_state` item of the attribute list of a layer over a source it names.
  def attribute_doc do
    String.trim_trailing("""
    * `feature_state` - A map of feature id, a string or an integer, to a
      map of state, such as `%{"ES-MD" => %{selected: true}}`, which paint
      properties read with `["feature-state", "selected"]`. The layer sets
      and removes in the browser only what changed, on `source_id` and its
      `source_layer` (see "Feature state" in the module docs). `nil` (the
      default) sets none. Anything but such a map raises an `ArgumentError`
    """)
  end

  @doc false
  # The "Feature state" section of the docs of the layer component `tag`
  # over a source it names, with `paint`, a paint property that reads the
  # state, for its example.
  def section(tag, paint) do
    """
    ## Feature state

    The layer sets feature state on the features of its source, which
    paint properties read with `["feature-state", "<key>"]`, as
    `<.geojson_layer>` does (see "Feature state" in
    `MaplibreX.Components.GeoJSONLayer`): from a map of feature id => state
    in `feature_state`, of which it sets in the browser only what changed;
    from the pushes `layer:set_feature_state` and
    `layer:remove_feature_state`, with this layer's id as `layer_id`; and
    from `set_feature_state/3` and `remove_feature_state/2`, in the browser.
    Setting it sends no data, over the socket or to the map's worker.

        <.#{tag}
          id="regions-#{tag}"
          map_id="my-map"
          source_id="regions"
          source_layer="boundaries"
          feature_state={%{"ES-MD" => %{selected: true}}}
          paint={%{#{paint}}}
        />

    The state goes to the layer's `source_id`, and for a vector tile source
    to its `source_layer`, which MapLibre needs there. The source is not the
    layer's: it may come after the layer, be replaced, or belong to the
    map's style, as a basemap's source does. The layer sets its state on
    the source whenever MapLibre holds a new source object for that id, as
    after a style change that adds the source again; a source a style change
    leaves in place keeps its state, and gets what was set and removed
    meanwhile once the new style is in place. A new `source_id` or
    `source_layer` takes the state off the source the layer named and sets
    it on the new one, and a layer removed takes off the state it set, also
    while a style change is in progress. The layer sets and removes only the
    keys it set, so state your own JavaScript sets stays yours.

    Two layers on one source each manage only the state they set, a
    `<.geojson_layer>` on its own source included. When both set the same
    key of a feature, the value shown is the one set last, after a style
    change too; when the layer that set it takes it off, by a removal, a
    new `source_id` or `source_layer`, or by going, the value the other
    layer set shows again, and a key no layer holds is removed.

    A feature's id is its `"id"`, a number in a vector tile, or the property
    the source's `promote_id` names: a property name, or, for a
    `MaplibreX.Components.VectorTileSource`, a map of source layer =>
    property. With a map, the features of a source layer it does not name
    get no id at all, not even the tile's, so their state is held but never
    drawn: the layer warns once in the browser console when it gives state
    on such a source layer. MapLibre draws the state of a string id that is
    not a number only through `promote_id`: the layer warns once when such
    an id gets state on a source without it. A source that takes no state
    from the layer is refused, with an error in the console: a GeoJSON
    source with `generateId`, which numbers its features in the order of
    the data, so that an id does not stay with its feature, or given a
    `source_layer`; a vector tile source without one.

    Layout properties cannot read feature state, and neither can `filter`:
    MapLibre lays out and filters the features before it reads their state.
    The paint properties that read a feature's properties read its state
    too, such as the colours, opacities and widths.
    """
  end

  defmacro __using__(_opts) do
    quote do
      @doc """
      Sets feature state on a feature of a layer, in the browser: `state`, a
      map of key => value, is merged into the state of the feature
      `feature_id`, and a `nil` value removes that key (see "Feature state"
      in the module docs).

      ## Examples

          <button phx-click={#{inspect(__MODULE__)}.set_feature_state("layer-id", "V-21", %{selected: true})}>
            Select V-21
          </button>
      """
      @spec set_feature_state(String.t(), String.t() | integer(), map()) ::
              Phoenix.LiveView.JS.t()
      def set_feature_state(layer_id, feature_id, state),
        do: MaplibreX.Components.FeatureState.set(layer_id, feature_id, state)

      @doc """
      Removes feature state the layer set, in the browser, as MapLibre's
      `removeFeatureState` does (see "Feature state" in the module docs):

      * `ids` - the ids of the features, strings or integers; without it,
        every feature the layer set state on.
      * `key` - one key of their state; without it, every key the layer set.

      ## Examples

          <button phx-click={#{inspect(__MODULE__)}.remove_feature_state("layer-id", key: "selected")}>
            Clear the selection
          </button>
      """
      @spec remove_feature_state(String.t(), keyword()) :: Phoenix.LiveView.JS.t()
      def remove_feature_state(layer_id, options \\ []),
        do: MaplibreX.Components.FeatureState.remove(layer_id, options)
    end
  end
end
