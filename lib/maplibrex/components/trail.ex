defmodule MaplibreX.Components.Trail do
  @moduledoc """
  A trail of the last positions of a moving marker, or of each moving
  point of a `<.geojson_layer>`, drawn as a line.

  A fleet map shows where each vehicle has just been: a line behind it,
  growing at the head as it moves and shortening at the tail. The trail is
  kept in the browser, from the positions the map draws the vehicle at: the
  LiveView sends only the new positions, as it does without a trail, and
  never the history. The [Tracking a fleet](fleet-tracking.md) guide shows
  trails in a complete fleet map, of markers and of a layer.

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

  The trail of each vehicle of a fleet drawn as a layer, which gives each
  of its points a trail of its own:

      <.geojson_layer
        id="fleet"
        map_id="map"
        type="circle"
        data={@fleet}
        promote_id="vehicle_id"
        transition={5_000}
      />
      <.trail
        id="fleet-trail"
        map_id="map"
        layer="fleet"
        max_points={50}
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
  * While the marker moves with `transition`, the line goes to MapLibre
    right after MapLibre has drawn the map with the last change done, with
    the moving layers and other trails of the map, so the map still loads
    while the marker moves, which `map:loaded`, and the map's `curtain` and
    opening flight (`fly`), wait for, and fires `idle` while it moves,
    unless a symbol layer on the map moves too (see "Moving points over a
    time" in `MaplibreX.Components.GeoJSONLayer`). Positions that come in
    between go with the next change, and the last of a move goes at once:
    the line ends where the marker stops. The trail of a marker without
    `transition` is given to MapLibre at each jump.
  * The trail starts empty when the page loads, or when the LiveView is
    mounted again after a reconnect, from where the marker is then. It
    starts when the marker comes on the map, whichever of the two is
    rendered first.

  ## Following the points of a layer

  With `layer`, the id of a `<.geojson_layer>`, the trail keeps the last
  positions of each Point feature of that layer that has an id of its own
  (its `"id"`, or the `promote_id` property), each as a line of its own,
  following the rules above:

  * It follows the points where the layer draws them: on each frame of a
    move with the layer's `transition`, for new `data` and for
    `layer:update_data` pushes alike, and at once without it. While points
    move, the trails go to MapLibre with the layer's points, after the same
    frames (see "Moving points over a time" in
    `MaplibreX.Components.GeoJSONLayer`).
  * A point that comes gets a trail; the trail of a point that goes, or
    stops being a Point, goes with it.
  * Features without an id of their own (see "Updating part of the data"
    in `MaplibreX.Components.GeoJSONLayer`), and features of other
    geometries, have no trail. A new `promote_id` or `generate_id` on the
    layer starts every trail again.
  * The trails of a clustered layer follow its points as the data has
    them, whether or not a cluster hides them.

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

  * The trail is removed with what it follows: when the `<.marker>` is
    removed, its line goes, and a marker of the same id rendered again starts
    a new one; when the `<.geojson_layer>` is removed, all of its trails go.
    A new `marker` or `layer` attribute starts again for what it names.
  * A map style change keeps the trail: its source and layer come back with
    the line they had.
  * New `max_points`, `max_age` or `max_distance` apply at once: positions
    they no longer allow go.
  * Removing the component removes its source and layer.

  ## What it puts on the map

  The component owns a GeoJSON source, `"<id>-source"`, and a line layer
  `"<id>"` that draws it, like a `<.geojson_layer type="line">`. Each trail
  is a feature whose `"id"` is the id of what it follows, the marker's or
  the point's: a LineString from the oldest position to the newest, a
  MultiLineString once `max_distance` breaks it, and no feature while it
  has fewer than two positions. Its properties are empty: style all the
  trails of a layer alike, or pick some by `["id"]`, in a `filter` or a
  `"match"` expression. The
  source has `lineMetrics` on, so that a `"line-gradient"` paint, which
  goes from `0` at the tail to `1` at the head of each piece
  (`["line-progress"]`), can fade the line towards its tail.

  Each frame of a move gives the source the lines that changed: only those,
  with MapLibre's `updateData`, while they are fewer than half of the
  trails, and all of them otherwise, as `<.geojson_layer>` does with its
  data. A layer whose points all move at once gives its trail source all of
  its lines with each change of its points. The moving sources of a map,
  layers and trails, advance together (see "Moving points over a time" in
  `MaplibreX.Components.GeoJSONLayer`), so a layer with a trail advances
  as often as its trail can be written. Measured for 0.6.3 in headless
  Chromium with software WebGL (SwiftShader), every point of a circle
  layer moving, each trail keeping 30 positions: 100 points with their
  trail advanced about 58 times a second on maplibre-gl 6.20.0 and 5.24.1,
  300 points 28 to 32 times, and 1,000 points 13 to 14 times on 6.20.0 and
  12 to 13 on 5.24.1, about a quarter of the same layer without a trail.
  Most of that is the cost of the trail itself: written without pacing,
  the same trail let 1,000 points advance 17.6 times a second on 6.20.0
  and 16.5 on 5.24.1, so the pacing leaves about three quarters of that
  rate. The 60 times a
  second measured for 0.6.0 with 300 points were writes without pacing.
  Longer trails cost MapLibre more for each of those writes, so keep
  `max_points` low for a large fleet.

  Each trail of a marker is a source of its own, written with the other
  moving sources of the map, so many markers with trails cost the page
  frames. With 50 markers moving, each with a trail, the page drew 34 to 35
  frames a second on maplibre-gl 6.20.0 and 19 to 20 on 5.24.1, as many as
  before the trails were paced, against 60 without the trails; each trail
  was written 9 to 12 times a second, and its head ran behind its marker
  by about 6% of a move at the 90th percentile, and 16% at worst. With 3
  markers, the head stays within one frame's step of its marker. One
  `<.trail layer="...">` keeps the trails of a fleet drawn as a layer in a
  single source (see the [Tracking a fleet](fleet-tracking.md) guide).
  """

  use Phoenix.Component

  @doc """
  Renders the trail of a marker, or of the points of a GeoJSON layer.

  ## Attributes

  * `id` (required) - Unique identifier: the layer's id, and, with
    `-source` after it, its source's
  * `map_id` (required) - ID of the map to draw the trail on
  * `marker` - The `id` of the `<.marker>` whose positions the trail keeps
  * `layer` - The `id` of the `<.geojson_layer>` whose points' positions
    the trail keeps, a line for each point with an id, instead of a
    marker's (see "Following the points of a layer" in the module docs).
    Give `marker` or `layer`, not both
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
  * `filter` - Filter expression on the trails, whose ids (`["id"]`) are
    those of what they follow
  * `min_zoom` - Minimum zoom level to show the trail
  * `max_zoom` - Maximum zoom level to show the trail
  * `before_id` - ID of the layer to put the trail under

  Neither or both of `marker` and `layer`, a `max_points` that is not an
  integer of 2 or more, and a `max_age` or `max_distance` that is not a
  positive number raise an `ArgumentError`.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :marker, :string, default: nil, doc: "the id of the <.marker> to follow"

  attr :layer, :string,
    default: nil,
    doc: "the id of the <.geojson_layer> whose points to follow, instead of a marker"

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
        maxPoints: max_points!(assigns),
        paint: assigns.paint,
        layout: assigns.layout
      }
      |> Map.merge(followed!(assigns))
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

  # What the trail follows: `marker`, the id of a marker, or `layer`, the id
  # of a geojson layer; a non-empty string, one of the two.
  defp followed!(assigns) do
    case {given(assigns.marker), given(assigns.layer)} do
      {marker, nil} when marker != nil ->
        %{marker: marker}

      {nil, layer} when layer != nil ->
        %{layer: layer}

      {nil, nil} ->
        raise ArgumentError,
              ~s(<.trail id="#{assigns.id}">: give it marker, the id of the <.marker> to follow, ) <>
                "or layer, the id of the <.geojson_layer> whose points to follow, got: " <>
                "marker=#{inspect(assigns.marker)} and layer=#{inspect(assigns.layer)}"

      _both ->
        raise ArgumentError,
              ~s(<.trail id="#{assigns.id}">: give it marker or layer, not both, ) <>
                "got: marker=#{inspect(assigns.marker)} and layer=#{inspect(assigns.layer)}"
    end
  end

  defp given(id) when is_binary(id) and id != "", do: id
  defp given(_other), do: nil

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
