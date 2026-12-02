defmodule MaplibreX.Components.DrawStyles do
  @moduledoc false

  # The styling attributes of `<.draw>` (#121): a few that cover geofences,
  # each its own attribute, as `color` and `scale` are on `<.marker>`, so
  # that each is documented, defaults to Terra Draw's own look, and is checked
  # on its own. The component renders them in its `data-config` as `styles`,
  # in camelCase, leaving out those not given (or `nil`); its hook gives them
  # to Terra Draw's modes (assets/js/maplibrex/draw/styles.ts), and follows a
  # change on the drawing as it is.
  #
  # Colours are CSS colours, non-empty strings, which MapLibre draws; an
  # opacity is a number from 0 to 1; a width or a radius a number of pixels,
  # 0 or more. Anything else raises an `ArgumentError` when the component
  # renders.

  @colours ~w(fill_color outline_color point_color selected_color handle_color)a
  @sizes ~w(outline_width point_radius)a

  # The attributes, in the order of the docs, with their key in `styles`.
  @keys [
    fill_color: :fillColor,
    fill_opacity: :fillOpacity,
    outline_color: :outlineColor,
    outline_width: :outlineWidth,
    point_color: :pointColor,
    point_radius: :pointRadius,
    selected_color: :selectedColor,
    handle_color: :handleColor
  ]

  @doc false
  @spec put(map(), map()) :: map()
  def put(config, assigns) do
    styles =
      for {attr, key} <- @keys, value = assigns[attr], value != nil, into: %{} do
        {key, check!(attr, value, assigns)}
      end

    Map.put(config, :styles, styles)
  end

  defp check!(attr, value, _assigns) when attr in @colours and is_binary(value) and value != "",
    do: value

  defp check!(attr, value, assigns) when attr in @colours do
    fail!(
      assigns,
      ~s(#{attr} must be a CSS colour, a non-empty string such as "#3f97e0", got: #{inspect(value)})
    )
  end

  defp check!(:fill_opacity, value, _assigns) when is_number(value) and value >= 0 and value <= 1,
    do: value

  defp check!(:fill_opacity, value, assigns) do
    fail!(assigns, "fill_opacity must be a number from 0 to 1, got: #{inspect(value)}")
  end

  defp check!(attr, value, _assigns) when attr in @sizes and is_number(value) and value >= 0,
    do: value

  defp check!(attr, value, assigns) when attr in @sizes do
    fail!(assigns, "#{attr} must be a number of pixels, 0 or more, got: #{inspect(value)}")
  end

  defp fail!(assigns, message) do
    raise ArgumentError, ~s(<.draw id="#{assigns[:id]}">: ) <> message
  end
end
