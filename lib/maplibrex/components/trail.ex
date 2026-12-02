defmodule MaplibreX.Components.Trail do
  @moduledoc """
  A trail of the last positions of a moving marker, drawn as a line.

  A fleet map shows where each vehicle has just been: a line behind it,
  growing at the head as it moves and shortening at the tail. The trail is
  kept in the browser, from the positions the map draws the marker at: the
  LiveView sends only the marker's new `lng_lat`, as it does without a
  trail, and never the history.

  ## Examples

  The trail of a marker that moves between reports, the line fading
  towards its tail:

      <.marker
        id="truck"
        map_id="map"
        lng_lat={@truck.lng_lat}
        transition={5_000}
        transition_max_distance={2_000}
      />
      <.trail
        id="truck-trail"
        map_id="map"
        marker="truck"
        max_points={50}
        max_age={120}
        max_distance={2_000}
        paint={%{
          "line-width" => 3,
          "line-gradient" => [
            "interpolate", ["linear"], ["line-progress"],
            0, "rgba(37, 99, 235, 0)",
            1, "rgba(37, 99, 235, 1)"
          ]
        }}
        layout={%{"line-cap" => "round", "line-join" => "round"}}
      />

  One trail per marker of a fleet:

      <.marker :for={v <- @vehicles} id={"vehicle-\#{v.id}"} map_id="map" lng_lat={v.lng_lat} transition={5_000} />
      <.trail
        :for={v <- @vehicles}
        id={"trail-\#{v.id}"}
        map_id="map"
        marker={"vehicle-\#{v.id}"}
        paint={%{"line-color" => "#2563eb", "line-width" => 2}}
      />

  ## How the trail grows

  * The trail follows where the marker is drawn, not only the positions it
    was sent. A marker with `transition` is drawn on its way on every frame
    of a move, and the line ends under it: it grows smoothly between
    reports. A marker without `transition` jumps, and the line joins the
    positions it jumped to. A marker the user drags leaves a trail of its
    drag.
  * The frames of one move lie on a straight line on the map, so the trail
    keeps one segment for them: it keeps a position where the marker turned,
    stopped and started again, or jumped, and `max_points` counts those
    positions, not frames. Two reports exactly in line with the one before
    them extend the same segment.
  * The trail starts empty when the page loads, or when the LiveView is
    mounted again after a reconnect, from where the marker is then. It
    starts when the marker comes on the map, whichever of the two is
    rendered first.

  ## Bounds and breaks

  * `max_points` (100 by default) is the most positions a trail keeps,
    the marker's own included. The oldest goes first.
  * `max_age`, in seconds, keeps only the path of the last that many
    seconds: the line starts where the marker was then, inside the segment
    it was travelling. While the marker moves, the tail shortens on every
    frame; while it stands still, one segment at a time, as each position
    comes to its age, until the line is gone. The position the marker is at
    stays, and its next move draws from there.
  * `max_distance`, in metres on the ground, breaks the line at a step
    longer than that, instead of drawing a straight line across the map:
    the line goes on from the new position as a new piece. Give it the
    value of the marker's `transition_max_distance`, so that the trail
    breaks where the marker jumps instead of moving. Without it the line is
    never broken.

  With neither `max_age` nor a `max_points` of your own, a trail keeps 100
  positions, so its memory in the browser stays bounded however long the
  page is open.

  ## Lifetime

  * The trail is removed with the marker: when the `<.marker>` it follows is
    removed, its line goes, and a marker of the same id rendered again starts
    a new one. A new `marker` attribute starts a new trail for that marker.
  * A map style change keeps the trail: its source and layer come back with
    the line they had.
  * New `max_points`, `max_age` or `max_distance` apply at once: positions
    they no longer allow go.
  * Removing the component removes its source and layer.

  ## What it puts on the map

  The component owns a GeoJSON source, `"<id>-source"`, and a line layer
  `"<id>"` that draws it, like a `<.geojson_layer type="line">`. The trail
  is a feature whose `"id"` is the marker's id: a LineString from the
  oldest position to the newest, a MultiLineString once `max_distance`
  breaks it, and no feature while it has fewer than two positions. The
  source has `lineMetrics` on, so that a `"line-gradient"` paint, which
  goes from `0` at the tail to `1` at the head of each piece
  (`["line-progress"]`), can fade the line towards its tail.

  Each frame of a move gives the source the line again. That is little for
  a trail of a few hundred positions, but a page of many trails moving at
  once does that work for each of them.
  """

  use Phoenix.Component

  @doc """
  Renders the trail of a marker.

  ## Attributes

  * `id` (required) - Unique identifier: the layer's id, and, with
    `-source` after it, its source's
  * `map_id` (required) - ID of the map to draw the trail on
  * `marker` (required) - The `id` of the `<.marker>` whose positions the
    trail keeps
  * `max_points` - The most positions the trail keeps, the marker's own
    included: an integer of 2 or more. Defaults to `100`
  * `max_age` - How many seconds of the path the trail shows: older
    positions go. `nil` (the default) keeps as many as `max_points` allows
  * `max_distance` - The longest step between two positions, in metres on
    the ground: a longer one breaks the line instead of joining the two.
    `nil` (the default) never breaks it
  * `paint` - Paint properties of the line layer (`"line-color"`,
    `"line-width"`, `"line-opacity"`, `"line-gradient"`, ...)
  * `layout` - Layout properties of the line layer (`"line-cap"`,
    `"line-join"`, `"visibility"`, ...)
  * `filter` - Filter expression on the trail's feature, whose id is the
    marker's (`["id"]`)
  * `min_zoom` - Minimum zoom level to show the trail
  * `max_zoom` - Maximum zoom level to show the trail
  * `before_id` - ID of the layer to put the trail under

  A `marker` that is missing or empty, a `max_points` that is not an
  integer of 2 or more, and a `max_age` or `max_distance` that is not a
  positive number raise an `ArgumentError`.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :marker, :string, default: nil, doc: "the id of the <.marker> to follow"

  attr :max_points, :integer,
    default: 100,
    doc: "the most positions kept, the marker's own included"

  attr :max_age, :any, default: nil, doc: "how many seconds of the path to show; nil for no limit"

  attr :max_distance, :any,
    default: nil,
    doc: "the longest step, in metres on the ground: a longer one breaks the line; nil for none"

  attr :paint, :map, default: %{}
  attr :layout, :map, default: %{}
  attr :filter, :any, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :before_id, :string, default: nil

  def trail(assigns) do
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        marker: marker!(assigns),
        maxPoints: max_points!(assigns),
        paint: assigns.paint,
        layout: assigns.layout
      }
      |> maybe_put(:maxAge, positive!(assigns, :max_age, "seconds"))
      |> maybe_put(:maxDistance, positive!(assigns, :max_distance, "metres"))
      |> maybe_put(:filter, assigns.filter)
      |> maybe_put(:minZoom, assigns.min_zoom)
      |> maybe_put(:maxZoom, assigns.max_zoom)
      |> maybe_put(:beforeId, assigns.before_id)

    assigns = assign(assigns, :config, Jason.encode!(config))

    ~H"""
    <div id={@id} phx-hook="TrailHook" data-config={@config} style="display: none;" />
    """
  end

  # `marker`: the id of the marker to follow, a non-empty string.
  defp marker!(%{marker: id}) when is_binary(id) and id != "", do: id

  defp marker!(assigns) do
    raise ArgumentError,
          ~s(<.trail id="#{assigns.id}">: marker must be the id of the <.marker> to follow, ) <>
            "a non-empty string, got: #{inspect(assigns.marker)}"
  end

  # `max_points`: an integer of 2 or more; a line needs two positions.
  defp max_points!(%{max_points: count}) when is_integer(count) and count >= 2, do: count

  defp max_points!(assigns) do
    raise ArgumentError,
          ~s(<.trail id="#{assigns.id}">: max_points must be an integer of 2 or more, ) <>
            "got: #{inspect(assigns.max_points)}"
  end

  # `max_age` and `max_distance`: a positive number, or nil for no limit.
  defp positive!(assigns, attribute, unit) do
    case Map.fetch!(assigns, attribute) do
      nil ->
        nil

      value when is_number(value) and value > 0 ->
        value

      value ->
        raise ArgumentError,
              ~s(<.trail id="#{assigns.id}">: #{attribute} must be a positive number of #{unit}, ) <>
                "or nil, got: #{inspect(value)}"
    end
  end

  defp maybe_put(map, _key, nil), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)
end
