defmodule MaplibreX.Components.Cursor do
  @moduledoc false

  # The `cursor` attribute of the layer components whose hooks report
  # features (#114): circle_layer, line_layer, fill_layer, symbol_layer,
  # fill_extrusion_layer and geojson_layer. Their hook shows the cursor over
  # the layer's features while the pointer is on them, with no event asked
  # for and nothing pushed, for hover and selection done in the browser
  # (assets/js/maplibrex/hooks/layer-hook.ts, `cursorFor`).
  #
  # The value goes into the component's `data-config` as `cursor`, as given:
  # any CSS cursor, which the hook passes to the map canvas's `style.cursor`.
  # Its keywords are not checked here, as the browser decides what it takes
  # (`url(...)` values with a fallback included). Without the attribute (or
  # with `nil`) there is no `cursor` key, and the hook shows the pointer
  # while the layer asks for a feature event, as in 0.4.0.
  #
  # A value that is not a non-empty string raises an `ArgumentError` when the
  # component renders, as the other attributes with invalid values do:
  # `attr` checks the type of a literal only.

  @doc false
  @spec put(map(), map(), atom()) :: map()
  def put(config, %{cursor: nil}, _component), do: config

  def put(config, %{cursor: cursor}, _component) when is_binary(cursor) and cursor != "",
    do: Map.put(config, :cursor, cursor)

  def put(_config, %{cursor: other} = assigns, component) do
    raise ArgumentError,
          ~s(<.#{component} id="#{assigns[:id]}">: cursor must be a CSS cursor, ) <>
            ~s(a non-empty string such as "pointer", got: #{inspect(other)})
  end

  # The description of the `cursor` attribute in each component's docs.
  @doc false
  @spec doc() :: String.t()
  def doc do
    "The CSS cursor to show over the layer's features while the pointer is " <>
      ~s(on them, such as `"pointer"` or `"crosshair"`. It needs no event and ) <>
      "pushes nothing, for hover and selection done in the browser. Without " <>
      "it, the layer shows the pointer while it asks for a `layer:feature_*` " <>
      "event, and no cursor otherwise; with one, it shows this cursor instead. " <>
      "Anything but a non-empty string raises an `ArgumentError`"
  end
end
