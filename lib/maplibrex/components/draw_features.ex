defmodule MaplibreX.Components.DrawFeatures do
  @moduledoc false

  # The `features` attribute of `<.draw>` (#121): the shapes the LiveView gives
  # the drawing to show and edit, such as stored geofences. The component
  # renders them, as given, in `data-features`, apart from `data-config`, so
  # that LiveView sends them again only when they change; its hook draws them
  # (assets/js/maplibrex/draw/features.ts).
  #
  # Each must be a GeoJSON Feature, a map with string or atom keys:
  #
  # * an id of the LiveView's, an integer or a non-empty string, which the
  #   events give back unchanged, and each id once: Terra Draw keeps its
  #   features by id, so 42 and "42" are one id;
  # * a Polygon of one ring (Terra Draw draws no holes), a LineString or a
  #   Point;
  # * a mode in its properties, or none: the geometry then says it. A mode
  #   must be one the component has, and one that draws the geometry; a Point
  #   of mode "circle" is the circle of its `radius`, in metres, around it.
  #
  # Anything else raises an `ArgumentError` when the component renders, as
  # the component's other attributes with invalid values do.

  # The geometries each mode draws.
  @geometries %{
    "polygon" => ["Polygon"],
    "rectangle" => ["Polygon"],
    "circle" => ["Polygon", "Point"],
    "line" => ["LineString"],
    "point" => ["Point"]
  }

  @doc false
  @spec check!([map()] | nil, map()) :: [map()]
  def check!(nil, _assigns), do: []

  def check!(features, assigns) when is_list(features) do
    features
    |> Enum.map(&check_feature!(&1, assigns))
    |> check_unique!(assigns)

    features
  end

  def check!(other, assigns) do
    fail!(assigns, "features must be a list of GeoJSON Features, got: #{inspect(other)}")
  end

  # Terra Draw keeps its features by id, as object keys: 42 and "42" are one.
  defp check_unique!(ids, assigns) do
    duplicate =
      ids
      |> Enum.group_by(&to_string/1)
      |> Enum.find_value(fn
        {_key, [_first, second | _]} -> {:duplicate, second}
        _unique -> nil
      end)

    with {:duplicate, id} <- duplicate do
      fail!(
        assigns,
        "features has the id #{inspect(id)} more than once: give each feature its own"
      )
    end
  end

  # The id of `feature`, once it is checked.
  defp check_feature!(feature, assigns) do
    unless is_map(feature) and get(feature, :type) == "Feature" do
      fail!(
        assigns,
        "each of features must be a GeoJSON Feature, a map with type \"Feature\", got: #{inspect(feature)}"
      )
    end

    id = check_id!(get(feature, :id), feature, assigns)
    check_geometry!(id, get(feature, :geometry), get(feature, :properties), assigns)
    id
  end

  defp check_id!(nil, feature, assigns) do
    fail!(
      assigns,
      "a feature has no id: give each feature an id, an integer or a non-empty string " <>
        "such as its database id, which the events give back. Got: #{inspect(feature)}"
    )
  end

  defp check_id!(id, _feature, _assigns) when is_integer(id), do: id
  defp check_id!(id, _feature, _assigns) when is_binary(id) and id != "", do: id

  defp check_id!(id, _feature, assigns) do
    fail!(assigns, "a feature's id must be an integer or a non-empty string, got: #{inspect(id)}")
  end

  defp check_geometry!(id, geometry, properties, assigns) do
    type = is_map(geometry) && get(geometry, :type)
    coordinates = is_map(geometry) && get(geometry, :coordinates)

    unless type in ["Polygon", "LineString", "Point"] and is_list(coordinates) do
      fail!(
        assigns,
        "feature #{inspect(id)} must have a geometry it can draw, a Polygon, a LineString or a Point, " <>
          "got: #{inspect(geometry)}"
      )
    end

    if type == "Polygon" and length(coordinates) != 1 do
      fail!(
        assigns,
        "feature #{inspect(id)} must be a Polygon of one ring, without holes, got #{length(coordinates)} rings"
      )
    end

    check_mode!(id, type, properties, assigns)
  end

  defp check_mode!(id, type, properties, assigns) do
    properties = if is_map(properties), do: properties, else: %{}
    mode = mode_name(get(properties, :mode))

    cond do
      is_nil(mode) ->
        :ok

      not Map.has_key?(@geometries, mode) ->
        fail!(
          assigns,
          "feature #{inspect(id)} has mode #{inspect(mode)}, which the component does not have: " <>
            "give #{Enum.map_join(Map.keys(@geometries), ", ", &inspect/1)}, or no mode"
        )

      type not in @geometries[mode] ->
        fail!(
          assigns,
          "feature #{inspect(id)} is a #{type}, which mode #{inspect(mode)} cannot draw"
        )

      mode == "circle" and type == "Point" ->
        check_radius!(id, get(properties, :radius), assigns)

      true ->
        :ok
    end
  end

  # A mode given as an atom, as an application may write it, is its name.
  defp mode_name(mode) when is_atom(mode) and mode not in [nil, true, false],
    do: Atom.to_string(mode)

  defp mode_name(mode), do: mode

  defp check_radius!(_id, radius, _assigns) when is_number(radius) and radius > 0, do: :ok

  defp check_radius!(id, radius, assigns) do
    fail!(
      assigns,
      "feature #{inspect(id)} is a circle given as its centre, a Point, which needs its radius " <>
        "in metres, a positive number, in its properties, got: #{inspect(radius)}"
    )
  end

  # A key of a GeoJSON map, whether it has string keys (decoded JSON) or atom keys.
  defp get(map, key), do: Map.get(map, Atom.to_string(key), Map.get(map, key))

  defp fail!(assigns, message) do
    raise ArgumentError, ~s(<.draw id="#{assigns[:id]}">: ) <> message
  end
end
