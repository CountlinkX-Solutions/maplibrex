# Tracking a fleet

A live fleet map shows where each vehicle is as its reports come in. This
guide builds one with MaplibreX: a position goes from the vehicle to the
server, through `Phoenix.PubSub` to each LiveView that shows the map, and
from there to the map in the browser.

It starts with the choice every fleet map makes first, markers or a layer,
and gives a complete LiveView for each. Then it takes the parts one by one:
how positions travel, moving between reports, following a vehicle, trails,
a route travelled and to go, icons, a second layer on the fleet's source,
vehicle labels over zone names, geofences, and what to use at each size of
fleet. The numbers it gives were measured; the last sections say how, and
what the library does not do.

## Markers or a layer

A `<.marker>` for each vehicle is an HTML element on the map. It can hold
any HEEx: an image, an inline SVG, elements animated with CSS, which
LiveView patches where they are (see "Content" in
`MaplibreX.Components.Marker`). A click on it pushes `marker:clicked`, the
map can keep it at its centre (`follow`), and a `<.trail>` can draw where it
has been. Each marker with content is a few elements on the page, which
suits tens of vehicles, or a few hundred.

A `<.geojson_layer>` draws every vehicle as a feature of one GeoJSON
source, on the map's canvas: a circle, or an icon from `<.image>` in a
symbol layer, turned to its heading and chosen by its state with
expressions. It suits hundreds or thousands of vehicles. It can take only
the vehicles that changed from the server (`layer:update_data`), one
`<.trail>` keeps a trail for each of its points, and the map can keep one
of them at its centre (`follow`, with the layer's id and the vehicle's).
Its points have no HTML content.

| | Markers | A layer |
| --- | --- | --- |
| Vehicles | tens, a few hundred | hundreds, thousands |
| Drawn as | HTML: any HEEx, CSS animations | circles or icons, drawn by the map |
| Moving between reports | `transition` | `transition`, on up to about a thousand points |
| New positions | a new `lng_lat` for each marker | new `data`, or only the changed features with `layer:update_data` |
| Following a vehicle | `follow={"vehicle-21"}` on the map | `follow={{"fleet", 21}}` on the map |
| Trails | `<.trail marker="...">`, one per marker | `<.trail layer="...">`, one for the layer |
| Clicks | `marker:clicked` | `layer:feature_clicked` |
| Hover | CSS `:hover` on the content | `hover`: the vehicle under the pointer has the feature state `hover`, with no round trip |

## From the report to the page

How reports reach the server, from an HTTP endpoint the vehicles call or
from a message queue, is the application's. Wherever they arrive, give
them to one process that keeps the last position of each vehicle and
broadcasts the ones that moved once per interval, as one message:

```elixir
defmodule MyApp.Fleet do
  @moduledoc "The last position of each vehicle, broadcast once per interval."
  use GenServer

  @topic "fleet"
  @interval 5_000

  def start_link(opts), do: GenServer.start_link(__MODULE__, opts, name: __MODULE__)

  @doc """
  Takes a report: a map with `id`, `name`, `lng_lat` (`[longitude, latitude]`),
  `heading` (whole degrees, clockwise from north) and `alert`.
  """
  def report(vehicle), do: GenServer.cast(__MODULE__, {:report, vehicle})

  @doc "The last position of every vehicle."
  def vehicles, do: for({_id, vehicle} <- :ets.tab2list(__MODULE__), do: vehicle)

  @doc "Subscribes the caller to `{:vehicles_moved, vehicles}`, at most once per interval."
  def subscribe, do: Phoenix.PubSub.subscribe(MyApp.PubSub, @topic)

  @impl true
  def init(_opts) do
    :ets.new(__MODULE__, [:named_table, :protected, read_concurrency: true])
    :timer.send_interval(@interval, :broadcast)
    {:ok, %{}}
  end

  @impl true
  def handle_cast({:report, vehicle}, moved) do
    :ets.insert(__MODULE__, {vehicle.id, vehicle})
    {:noreply, Map.put(moved, vehicle.id, vehicle)}
  end

  @impl true
  def handle_info(:broadcast, moved) do
    if moved != %{} do
      Phoenix.PubSub.broadcast(MyApp.PubSub, @topic, {:vehicles_moved, Map.values(moved)})
    end

    {:noreply, %{}}
  end
end
```

Start it in `lib/my_app/application.ex`, after the PubSub:

```elixir
children = [
  # ...
  {Phoenix.PubSub, name: MyApp.PubSub},
  MyApp.Fleet,
  # ...
  MyAppWeb.Endpoint
]
```

Three things in it matter for the map:

* It sends one message per interval, not one per report. Each LiveView
  then renders or pushes once per interval, however many reports came in,
  and a burst of reports is one update of the page. A vehicle that reports
  every second goes out once per interval, at its last position: the
  browser does not need every GPS fix.
* The positions are kept outside the LiveViews, in an ETS table here; a
  database or another process does as well. A LiveView reads them when it
  mounts, and again on a reconnect, when `mount/3` runs again. It
  subscribes before it reads, so that no broadcast falls in between.
* The interval is the time the map has to move each vehicle to its next
  position. Give `transition` the same value (see
  [Moving between reports](#moving-between-reports)).

## A fleet of markers

Each vehicle is a marker drawn as an image, turned to its heading, moving
between reports, with a trail of the last five minutes. A click on a
vehicle makes the map follow it:

```elixir
defmodule MyAppWeb.FleetLive do
  use MyAppWeb, :live_view
  import MaplibreX.Components

  @impl true
  def mount(_params, _session, socket) do
    if connected?(socket), do: MyApp.Fleet.subscribe()
    vehicles = Map.new(MyApp.Fleet.vehicles(), &{&1.id, &1})
    {:ok, assign(socket, vehicles: vehicles, followed: nil)}
  end

  @impl true
  def render(assigns) do
    ~H"""
    <button :if={@followed} phx-click="stop_following">Stop following</button>

    <.map
      id="fleet-map"
      center={[-3.70, 40.42]}
      zoom={12}
      class="h-[80vh] w-full"
      follow={@followed}
      events={["map:follow_ended"]}
    >
      <.marker
        :for={{id, vehicle} <- @vehicles}
        id={"vehicle-#{id}"}
        map_id="fleet-map"
        lng_lat={vehicle.lng_lat}
        rotation={vehicle.heading}
        transition={5_000}
        transition_max_distance={2_000}
        events={["marker:clicked"]}
      >
        <img
          src="/images/truck.svg"
          alt={vehicle.name}
          width="32"
          height="32"
          class={vehicle.alert && "vehicle-alert"}
        />
      </.marker>
      <.trail
        :for={{id, _vehicle} <- @vehicles}
        id={"trail-#{id}"}
        map_id="fleet-map"
        marker={"vehicle-#{id}"}
        max_age={300}
        max_distance={2_000}
        paint={%{"line-color" => "#2563eb", "line-width" => 2}}
      />
    </.map>
    """
  end

  @impl true
  def handle_info({:vehicles_moved, moved}, socket) do
    vehicles = Enum.reduce(moved, socket.assigns.vehicles, &Map.put(&2, &1.id, &1))
    {:noreply, assign(socket, :vehicles, vehicles)}
  end

  @impl true
  def handle_event("marker:clicked", %{"markerId" => marker_id}, socket) do
    {:noreply, assign(socket, :followed, marker_id)}
  end

  def handle_event("map:follow_ended", _params, socket) do
    {:noreply, assign(socket, :followed, nil)}
  end

  def handle_event("stop_following", _params, socket) do
    {:noreply, assign(socket, :followed, nil)}
  end
end
```

* `transition={5_000}` is the interval of `MyApp.Fleet`: each marker
  reaches a position as the next one arrives, so it keeps moving, one
  report behind its vehicle.
* `transition_max_distance={2_000}` makes a vehicle that reappears more
  than 2 km away, after a tunnel or a lost signal, jump there instead of
  crossing the map.
* `rotation` turns the marker, its content included, to the heading, the
  short way and over the same time as the move. It takes whole degrees.
* The trail keeps the last five minutes of each vehicle's path
  (`max_age={300}`), and `max_distance`, the same as
  `transition_max_distance`, breaks it where the marker jumps. Each trail
  is a source of its own, written with the other moving sources of the
  map, so many markers with trails cost the page frames: see
  [Trails](#trails).
* `.vehicle-alert` is a class of your stylesheet. The docs of
  `MaplibreX.Components.Marker` have a pulsing ring made with CSS only
  ("A pulsing marker, with CSS only").

## A fleet in a layer

The same fleet drawn by the map, as icons in a symbol layer. The LiveView
assigns the full state once, at mount, and after that pushes only the
vehicles that moved. A click on a vehicle makes the map follow it, as in
the marker LiveView:

```elixir
defmodule MyAppWeb.FleetLayerLive do
  use MyAppWeb, :live_view
  import MaplibreX.Components

  @impl true
  def mount(_params, _session, socket) do
    if connected?(socket), do: MyApp.Fleet.subscribe()
    {:ok, assign(socket, fleet: feature_collection(MyApp.Fleet.vehicles()), followed: nil)}
  end

  @impl true
  def render(assigns) do
    ~H"""
    <button :if={@followed} phx-click="stop_following">Stop following</button>

    <.map
      id="fleet-map"
      center={[-3.70, 40.42]}
      zoom={11}
      class="h-[80vh] w-full"
      follow={@followed && {"fleet", @followed}}
      events={["map:follow_ended"]}
    >
      <.image id="truck" map_id="fleet-map" url="/images/truck.png" pixel_ratio={2} />
      <.image id="alert" map_id="fleet-map" animation={:pulse} color="#ef4444" size={72} pixel_ratio={2} />
      <.geojson_layer
        id="fleet"
        map_id="fleet-map"
        type="symbol"
        data={@fleet}
        promote_id="vehicle_id"
        transition={5_000}
        transition_heading="heading"
        transition_max_distance={2_000}
        cursor="pointer"
        events={["layer:feature_clicked"]}
        layout={%{
          "icon-image" => ["case", ["get", "alert"], "alert", "truck"],
          "icon-rotate" => ["get", "heading"],
          "icon-rotation-alignment" => "map",
          "icon-allow-overlap" => true
        }}
      />
      <.trail
        id="fleet-trail"
        map_id="fleet-map"
        layer="fleet"
        before_id="fleet"
        max_points={20}
        max_distance={2_000}
        paint={%{"line-color" => "#2563eb", "line-width" => 2}}
      />
    </.map>
    """
  end

  @impl true
  def handle_info({:vehicles_moved, moved}, socket) do
    {:noreply,
     push_event(socket, "layer:update_data", %{
       layer_id: "fleet",
       update: Enum.map(moved, &feature/1)
     })}
  end

  @impl true
  def handle_event("layer:feature_clicked", %{"feature" => %{"properties" => %{"vehicle_id" => id}}}, socket) do
    {:noreply, assign(socket, :followed, id)}
  end

  def handle_event("map:follow_ended", _params, socket) do
    {:noreply, assign(socket, :followed, nil)}
  end

  def handle_event("stop_following", _params, socket) do
    {:noreply, assign(socket, :followed, nil)}
  end

  defp feature_collection(vehicles) do
    %{type: "FeatureCollection", features: Enum.map(vehicles, &feature/1)}
  end

  defp feature(vehicle) do
    %{
      type: "Feature",
      geometry: %{type: "Point", coordinates: vehicle.lng_lat},
      properties: %{vehicle_id: vehicle.id, heading: vehicle.heading, alert: vehicle.alert}
    }
  end
end
```

* `promote_id="vehicle_id"` gives each feature its id. The push, the
  movement, the trails and `follow` all find a vehicle by it. While one feature of
  the data has no id of its own, the layer refuses pushes, every point
  jumps, and that feature has no trail.
* Each feature in `update` replaces the feature of its id, or is added
  when there is none, so a vehicle that reports for the first time appears.
  A vehicle taken off the map goes with `remove`, which takes ids:
  `push_event(socket, "layer:update_data", %{layer_id: "fleet", remove: [id]})`.
* `@fleet` is assigned once and never changes, so LiveView never sends it
  again. Assigning it again would send all of it, and replace what the
  pushes did since. On a reconnect, `mount/3` reads the positions of that
  moment from `MyApp.Fleet`, and they replace what the pushes built.
* `transition_heading="heading"` turns the heading property with the move,
  so that the icon, which `"icon-rotate"` turns by it, turns the short way.
  `alert` changes at once, and the icon with it.
* `<.trail layer="fleet">` keeps a trail for each point, under the icons
  (`before_id="fleet"`). `max_points={20}` keeps each trail short, which
  costs MapLibre less on every frame of a move.
* `follow={@followed && {"fleet", @followed}}` keeps the clicked vehicle at
  the centre. The click gives the feature as MapLibre has it, and its
  `vehicle_id` property is its id, as the data has it: a vehicle whose id
  is the integer `21` is followed as `{"fleet", 21}`, not `{"fleet", "21"}`.

## How positions travel

A marker gets a new position through a render: a new `lng_lat`. A layer
gets new positions in one of three ways:

1. **New `data`, features without ids.** LiveView sends all of `data` over
   the socket, and the layer gives all of it to MapLibre, which indexes it
   again in its worker. This is how 0.5.0 worked.
2. **New `data`, every feature with an id** (its `"id"`, or the
   `promote_id` property). LiveView still sends all of `data`, but the
   layer works out in the browser which features came, went, moved or
   changed, and gives MapLibre only those. This saves the map's work, not
   the socket's. A change to more than half of the features goes whole.
   The code is the simplest: assign the collection again for each batch.

   ```elixir
   def handle_info({:vehicles_moved, _moved}, socket) do
     {:noreply, assign(socket, :fleet, feature_collection(MyApp.Fleet.vehicles()))}
   end
   ```

3. **A `layer:update_data` push**, as in the layer LiveView above. Only the
   changed features go over the socket, and only they go to MapLibre.

For a layer, use the second way or the third, not both: new `data`
replaces everything, the pushes included. See "Updating part of the data" in
`MaplibreX.Components.GeoJSONLayer` for the rules of each.

The same change, 10 points moved, sent as new `data` (the second way) and
as a push. The bytes are the websocket frames the browser received, in
five samples; the time runs from the frame's arrival in the page to the
source loaded again, as a median of five:

| Points in the layer | Changed | `data` patch | Push | `data` patch time | Push time |
| --- | --- | --- | --- | --- | --- |
| 1,000 | 10 | 251,797 to 251,836 bytes | 1,390 to 1,439 bytes | 16.9 ms | 11.4 ms |
| 10,000 | 10 | 2,586,667 to 2,586,706 bytes | 1,390 to 1,439 bytes | 159.4 ms | 107.3 ms |

The times vary on that machine from one minute to the next: the same
10,000-point `data` patch measured 122.7 ms a few minutes earlier, in the
same run, on the same page. The bytes hardly vary: with the push, what
goes over the socket grows with the vehicles that moved, not with the
fleet. See [What was measured, and how](#what-was-measured-and-how).

## Moving between reports

`transition` on a `<.marker>`, or on a `<.geojson_layer>` for its Point
features with ids, moves a vehicle to its new position over that many
milliseconds instead of jumping there. The rules are in "Moving over a
time" in `MaplibreX.Components.Marker` and "Moving points over a time" in
`MaplibreX.Components.GeoJSONLayer`. For a fleet:

* Make `transition` the interval at which a vehicle's positions reach the
  page, here the interval of `MyApp.Fleet`. Each vehicle then reaches a
  position as the next one arrives. A position that arrives early starts a
  new move from where the vehicle is drawn, without a jump; one that arrives
  late leaves the vehicle waiting at the last one.
* The path between two positions is a straight line on the map, at a
  steady speed. A vehicle that turns a corner between two reports cuts it.
* Give `transition_max_distance` a distance no vehicle covers in one
  interval: a longer move is a jump.
* Visitors who ask their system for less motion
  (`prefers-reduced-motion: reduce`) see the vehicles jump.
* A hidden tab draws no frames. Shown again, it draws each vehicle where
  the time elapsed puts it.
* The points of a clustered layer (`cluster`) jump. MapLibre clusters the
  whole collection again for each change.

For a layer, the number of points sets how often they can advance:
MapLibre indexes the whole source again in its worker for each change, and
takes the next change only after that. With every point of a circle layer
in view, each moving about 1 km over 2 s:

| Points in the layer | Moving | Source updates a second | Page frames a second |
| --- | --- | --- | --- |
| 100 | 100 | 45 to 61 | 44 to 60 |
| 1,000 | 1,000 | 31 to 60 | 37 to 59 |
| 10,000 | 10,000 | 6.5 to 11.5 | 32 to 56 |
| 10,000 | 1,000 | 9 to 14 | 36 to 60 |

At 10,000 points the vehicles move in visible steps, however many of them
move, and with all of them moving each step held the page up for 25 to 50
ms. Use `transition` on layers of up to about a thousand points. A larger
layer still ends its moves on time, in steps. The indexing runs in
MapLibre's worker, on the CPU, so a GPU would make the drawing cheaper but
not the indexing; no GPU was measured.

The table is from MaplibreX 0.6.0. Since 0.6.3, a layer with `transition`
gives MapLibre each change right after MapLibre has drawn the map with the
last one done, so that the map loads while the points move
([#181](https://github.com/CountlinkX-Solutions/maplibrex/issues/181)),
and fires `idle` while they move. A moving symbol layer, drawing icons or
labels, is the exception for `idle`: MapLibre holds `idle` back while it
places symbols, so the map fires `idle` as it loads and not again until
the symbols stop moving. `load` and `map:loaded` are not affected: with
the demo application's fleet of icons moving, the map loaded in 0.84 to
1.10 s.

The change costs large layers some of their rate. Measured again with it,
with all the points of a circle layer moving and no trail, in two
sessions (see [What was measured, and how](#what-was-measured-and-how)):
100 points still advanced about 60 times a second on maplibre-gl 6.20.0
and 5.24.1; 1,000 points 41 to 53 times a second on 6.20.0 and 35 to 47 on
5.24.1; 10,000 points 6 to 8 times a second on 6.20.0. The rates vary with
how busy the machine is. Run back to back with 0.6.2, 1,000 points
advanced about 0.78 times as often as with 0.6.2 on 6.20.0, and 0.74
times as often on 5.24.1.

The moving sources of one map advance together: the layers with
`transition` whose points move, and the trails of moving markers and
points ([#185](https://github.com/CountlinkX-Solutions/maplibrex/issues/185)).
Their changes go to MapLibre right after it has drawn the map with every
one of them done, so a small layer on a map with a large moving layer
moves at the large layer's pace. Measured: a layer of 20 points beside a
layer of 1,000, both moving, advanced 40 to 46 times a second on
maplibre-gl 6.20.0 and 37 to 38 on 5.24.1, both layers alike, where the
20-point layer alone advances about 60 times a second. A layer with a
trail advances with its trail, which costs a large layer much of its rate
(see [Trails](#trails)).

## Following a vehicle

`follow` on `<.map>` keeps a vehicle at the centre as it moves: the id of
a marker, or, for a vehicle of a layer, a tuple of the layer's id and the
vehicle's feature id, `{"fleet", 21}`. With `transition` on the marker or
the layer, the camera moves with the vehicle on every frame, so the map
travels with it instead of jumping from one report to the next. Both
LiveViews above follow the vehicle the user clicks.

* The user zooming, rotating or tilting the map keeps following. Dragging
  the map, panning it with the arrow keys, a box zoom or the geolocate
  control ends it, and so does a new `center` or `bounds`, or a camera
  command with a centre or bounds. The map then pushes
  `map:follow_ended`, with `"reason"` `"user"` or `"command"`.
* Once following has ended, the map follows again only when `follow`
  changes. That is why the LiveView sets `@followed` to `nil` on
  `map:follow_ended`: the next click sets it again, and the map follows
  that vehicle.
* The camera keeps its bearing: the map does not turn with the vehicle's
  heading.
* For a layer, the camera keeps the vehicle at the centre where the map
  draws it. The layer gives MapLibre each frame of a move as new data,
  which MapLibre draws once it has worked it out; the camera moves onto
  each frame as it is drawn. Measured with 100 and 1,000 points moving, on
  maplibre-gl 6.20.0 and 5.24.1 at zoom 14 and 16, the vehicle stayed
  within a few hundredths of a pixel of the centre in 95% of frames, and
  in under 1% of frames the camera could be a step off it. A step is how
  far the vehicle moves between two changes of the layer: at zoom 16,
  where a pixel is about 1.2 m at the equator, and 60 changes a second,
  about 2 pixels at 150 m/s and under half a pixel at 30 m/s (108 km/h).
  A large layer advances in fewer, larger steps (see
  [Moving between reports](#moving-between-reports)), and the camera moves
  with each of them.
* A vehicle that leaves the layer's data, or a layer that is removed,
  leaves the camera where it is, and the vehicle is followed again when it
  comes back. In a clustered layer the camera follows the vehicle's own
  position, also while it is drawn inside a cluster. Only a Point of a
  `<.geojson_layer>` whose features have ids of their own (`promote_id`,
  or an `"id"`) can be followed. For a vehicle that cannot be as its layer
  is, the browser console says why, once; one not in the data yet may
  come, and nothing is said.

See "Following a marker" and "Following a feature of a layer" in
`MaplibreX.Components.Map` for the rest.

## Trails

`<.trail>` draws where a vehicle has just been, as a line behind it: with
`marker`, the path of one marker; with `layer`, a line for each point of a
`<.geojson_layer>` that has an id. The trail is kept in the browser, from
where the map draws the vehicle: the LiveView sends the new positions only,
as it does without a trail, and never the history.

* With `transition`, the line grows under the vehicle on every frame. A
  straight move is one segment, so `max_points` counts the places where a
  vehicle turned, stopped or jumped, not frames.
* While the vehicle moves, the line goes to MapLibre right after MapLibre
  has drawn the map with the last change done, with the other moving
  sources of the map (see [Moving between reports](#moving-between-reports)),
  so the map still loads while vehicles move, and fires `idle` while they
  move unless a symbol layer on the map moves too. It ends where the
  vehicle stops.
* `max_age`, in seconds, shows only the last part of the path. Without it,
  a trail keeps `max_points` positions, 100 unless given, so its memory
  stays bounded however long the page is open.
* `max_distance` breaks the line at a longer step. Give it the value of
  `transition_max_distance`, so that the line breaks where the vehicle
  jumps.
* The trail starts empty when the page loads, and again when the LiveView
  mounts again after a reconnect.

For a layer, each frame of a move gives the trail's source only the lines
that changed, or all of them when more than half did, together with the
layer's points, so the layer advances as often as its trail can be
written. Measured with every point of a circle layer moving and each trail
keeping 30 positions: 100 points with their trail advanced about 58 times
a second on maplibre-gl 6.20.0 and 5.24.1; 300 points 28 to 32 times; 1,000
points 13 to 14 times on 6.20.0 and 12 to 13 on 5.24.1, about a quarter of
the rate of the same layer without a trail. Most of that is the cost of
the trail itself: with the trail written without pacing, the same 1,000
points advanced 17.6 times a second on 6.20.0 and 16.5 on 5.24.1, so the
pacing leaves about three quarters of that rate. The 60 writes a second
measured for 0.6.0 with 300 points were not paced either. Longer trails
cost MapLibre more for each of those writes: keep `max_points` low for a
large fleet. Trails on more than 1,000 points were not measured.

Each `<.trail marker="...">` is a source of its own, and the moving
sources of a map are written together, after a render that saw all of
them settled, so many markers with trails cost the page frames. With 50
markers moving, each with a trail, the page drew 34 to 35 frames a second
on maplibre-gl 6.20.0 and 19 to 20 on 5.24.1, as many as before the trails
were paced, against 60 with the same markers without trails. Each trail
was written 9 to 12 times a second, and a trail's head ran behind its
marker by about 6% of a move at the 90th percentile, and 16% at worst (0
to 10% before the trails were paced, when that map did not load while the
markers moved). With 3 markers, a
trail's head stays within one frame's step of its marker. For hundreds of
vehicles, [At each size of fleet](#at-each-size-of-fleet) gives a layer
with one `<.trail layer="...">`, which keeps all the trails in one source.

See `MaplibreX.Components.Trail` for every attribute, and for a trail that
fades towards its tail.

## A route, travelled and to go

A vehicle on a delivery shows its route in two parts: the part it has
travelled and the part still to go. The route stays the same while the
vehicle moves along it, so it goes to the map once; with each report only
one number changes, the progress, from 0 at the start of the route to 1 at
its end.

MapLibre colours a line along its length with `line-gradient`, which reads
`["line-progress"]`: 0 at the line's first position, 1 at its last. A
`step` with the progress as its one stop gives the travelled part one
colour and the rest another:

```elixir
"line-gradient" => ["step", ["line-progress"], "#94a3b8", @progress, "#2563eb"]
```

MapLibre draws `line-gradient` only on a GeoJSON source with `lineMetrics`
on (see `line-gradient` in the MapLibre style specification). No component
turns it on for an application's line: `<.trail>` does for its own source
only, and `<.geojson_layer>` has no attribute for it. So a hook of the
application keeps the route's source on the map, and a `<.line_layer>`
draws it. The hook, in `assets/js/route_source.js`:

```javascript
// assets/js/route_source.js
import { followMap } from "maplibrex"

// A GeoJSON source with line metrics, named after the element's id, on the
// map that data-map-id names, holding the GeoJSON of data-route.
export const RouteSource = {
  mounted() {
    this.stop = followMap(this.el.dataset.mapId, map => {
      // Once the style has loaded, and again after each style change.
      const put = () => {
        if (map.getSource(this.el.id) || !map.getStyle()) return
        const data = JSON.parse(this.el.dataset.route)
        map.addSource(this.el.id, {type: "geojson", lineMetrics: true, data})
      }
      map.on("styledata", put)
      put()
      this.map = map
      return mapRemoved => {
        this.map = undefined
        if (!mapRemoved) map.off("styledata", put)
      }
    })
  },

  updated() {
    this.map?.getSource(this.el.id)?.setData(JSON.parse(this.el.dataset.route))
  },

  destroyed() {
    this.stop()
  }
}
```

In `assets/js/app.js`, import it,
`import { RouteSource } from "./route_source"`, and give it to the
`LiveSocket` with the other hooks, before `MapHooks`:
`hooks: {...colocatedHooks, RouteSource, ...MapHooks}` (see "Register the
hooks" in the README).

The LiveView follows one vehicle along its route. `MyApp.Routes.route/1`
stands for the application's routing: it gives the route as a list of
`[longitude, latitude]` positions. The map's `center` is assigned once, at
mount: a `center` that changed with each report would move the camera to
it each time.

```elixir
defmodule MyAppWeb.DeliveryLive do
  use MyAppWeb, :live_view
  import MaplibreX.Components

  @impl true
  def mount(%{"vehicle_id" => vehicle_id}, _session, socket) do
    if connected?(socket), do: MyApp.Fleet.subscribe()
    vehicle_id = String.to_integer(vehicle_id)
    vehicle = Enum.find(MyApp.Fleet.vehicles(), &(&1.id == vehicle_id))
    route = MyApp.Routes.route(vehicle_id)

    {:ok,
     assign(socket,
       center: vehicle.lng_lat,
       vehicle: vehicle,
       route: route,
       progress: MyApp.Routes.progress(route, vehicle.lng_lat)
     )}
  end

  @impl true
  def render(assigns) do
    ~H"""
    <.map id="fleet-map" center={@center} zoom={14} class="h-[80vh] w-full">
      <div
        id="route"
        phx-hook="RouteSource"
        data-map-id="fleet-map"
        data-route={Jason.encode!(%{type: "LineString", coordinates: @route})}
        hidden
      ></div>
      <.line_layer
        id="route-line"
        map_id="fleet-map"
        source_id="route"
        layout={%{"line-cap" => "round", "line-join" => "round"}}
        paint={%{
          "line-width" => 6,
          "line-gradient" => ["step", ["line-progress"], "#94a3b8", @progress, "#2563eb"]
        }}
      />
      <.marker
        id="vehicle"
        map_id="fleet-map"
        lng_lat={@vehicle.lng_lat}
        transition={5_000}
        transition_max_distance={2_000}
      />
    </.map>
    """
  end

  @impl true
  def handle_info({:vehicles_moved, moved}, socket) do
    case Enum.find(moved, &(&1.id == socket.assigns.vehicle.id)) do
      nil ->
        {:noreply, socket}

      vehicle ->
        progress = MyApp.Routes.progress(socket.assigns.route, vehicle.lng_lat)
        {:noreply, assign(socket, vehicle: vehicle, progress: progress)}
    end
  end
end
```

The progress is worked out on the server, as MapLibre measures
`line-progress`: as a share of the line's length on the map, in Web
Mercator, not on the ground (`@maplibre/geojson-vt` measures the line once
projected, in its `convertLine`):

```elixir
defmodule MyApp.Routes do
  @doc """
  The share of `route`, a list of `[longitude, latitude]` positions, that
  lies before the point of the route nearest to `lng_lat`: 0.0 at the first
  position, 1.0 at the last, measured as MapLibre's `line-progress` is.
  """
  def progress(route, lng_lat) do
    points = Enum.map(route, &project/1)
    segments = Enum.zip(points, tl(points))
    total = segments |> Enum.map(fn {a, b} -> distance(a, b) end) |> Enum.sum()
    point = project(lng_lat)

    {_off, along, _before} =
      Enum.reduce(segments, {nil, 0.0, 0.0}, fn {a, b}, {best, along, before} ->
        length = distance(a, b)
        t = if length > 0, do: share_along(point, a, b, length), else: 0.0
        off = distance(point, between(a, b, t))

        if best == nil or off < best,
          do: {off, before + t * length, before + length},
          else: {best, along, before + length}
      end)

    if total > 0, do: along / total, else: 0.0
  end

  # Web Mercator, without its constant factors, which a share does not need.
  defp project([lng, lat]) do
    {lng * :math.pi() / 180, :math.log(:math.tan(:math.pi() / 4 + lat * :math.pi() / 360))}
  end

  # Where `point` falls on the segment from `a` to `b`, as a share of it.
  defp share_along({px, py}, {ax, ay}, {bx, by}, length) do
    t = ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / (length * length)
    min(max(t, 0.0), 1.0)
  end

  defp between({ax, ay}, {bx, by}, t), do: {ax + t * (bx - ax), ay + t * (by - ay)}

  defp distance({ax, ay}, {bx, by}), do: :math.sqrt((bx - ax) ** 2 + (by - ay) ** 2)
end
```

What each report costs:

* Over the socket, the attributes of the `<.line_layer>`, which hold the
  new `paint`, a few hundred bytes, and the marker's new position. Not the
  route: `data-route` is an expression of `@route` alone, which LiveView
  sends again only when the route changes, and the hook then gives the
  source the new route (`setData`).
* In the browser, the line layer changes its `line-gradient` with
  MapLibre's `setPaintProperty`. `line-gradient` reads nothing of the
  features, so MapLibre gives the source no data and lays none of its
  tiles out again in its worker: on the next frame it renders the gradient
  again, as a texture for each tile the route crosses
  (`StyleLayer.setPaintProperty`, `LineStyleLayer` and `draw_line.ts`, in
  maplibre-gl 6.5.0 and 6.20.0). The time this takes was not measured.

And its limits:

* `line-gradient` has no transition (the style specification gives it
  `"transition": false`): the cut between the two colours moves to the new
  progress at once, while the marker takes `transition` to get there. The
  travelled part reaches each report before the vehicle does. Assign the
  progress of the report before instead, and the cut stays one report
  behind the vehicle.
* One progress for a layer, not for each feature: `line-gradient` reads
  only `line-progress`, no property and no feature state, so every line a
  layer draws gets the same gradient, each from its own start to its own
  end. For several vehicles, keep their routes in one source, each with a
  property that names its vehicle, and give each route a `<.line_layer>`
  of its own, with a `filter` such as `["==", ["get", "vehicle_id"], 21]`
  and its own progress.
* A route is one LineString. With line metrics, each part of a
  MultiLineString goes from 0 to 1 on its own (`@maplibre/geojson-vt`
  splits it into LineStrings, in `convertMultiLineStringFeature`).
* A progress measured in metres on the ground, as most routing gives it,
  puts the cut a little off on a long route that runs north or south,
  where a metre is not the same length on the map from one end to the
  other. `MyApp.Routes.progress/2` measures on the map, as MapLibre does.
* The route's source is the hook's, not a component's. The hook puts it
  back after each change of the map's style, and on a map rendered again
  under its id (`followMap`, see the [JavaScript API](javascript-api.md)
  guide); the line layer waits for it, and says so once in the browser's
  console while it waits (`Source "route" not found … Layer will be added
  when source is available`). When the hook's element goes, the source
  stays on the map: render the hook for as long as the map.

## Icons, state and alerts

* For a layer, `<.image>` gives symbol layers your icons, by vehicle type
  or state, and `animation={:pulse}` a pulsing dot for alerts. The example
  of `MaplibreX.Components.Image` draws a fleet with one icon per vehicle
  type, turned to the heading, and the pulse under vehicles with an alert.
  While a layer draws the pulse, the map repaints on every frame.
* For markers, the content is HEEx: give it the classes of its state, and
  animate them with CSS (see "Content" in `MaplibreX.Components.Marker`).

## A second layer on the fleet's source

A `<.geojson_layer>` keeps its data in a GeoJSON source named after it,
`"<id>-source"`: `"fleet-source"` for the layer `fleet`. The name is part
of the component's interface (see "Other layers on its source" in
`MaplibreX.Components.GeoJSONLayer`), so the other layer components can
draw the same vehicles by naming it in `source_id`, without a second copy
of the data. Here the fleet is drawn as circles, and a `<.symbol_layer>`
writes each vehicle's id under its circle:

```elixir
defmodule MyAppWeb.FleetIdsLive do
  use MyAppWeb, :live_view
  import MaplibreX.Components

  @impl true
  def mount(_params, _session, socket) do
    if connected?(socket), do: MyApp.Fleet.subscribe()
    {:ok, assign(socket, fleet: feature_collection(MyApp.Fleet.vehicles()))}
  end

  @impl true
  def render(assigns) do
    ~H"""
    <.map id="fleet-map" center={[-3.70, 40.42]} zoom={12} class="h-[80vh] w-full">
      <.geojson_layer
        id="fleet"
        map_id="fleet-map"
        type="circle"
        data={@fleet}
        promote_id="vehicle_id"
        transition={5_000}
        transition_max_distance={2_000}
        hover
        paint={%{
          "circle-radius" => 7,
          "circle-color" => ["case", ["get", "alert"], "#ef4444", "#2563eb"],
          "circle-stroke-color" => "#ffffff",
          "circle-stroke-width" => ["case", ["boolean", ["feature-state", "hover"], false], 3, 1]
        }}
      />
      <.symbol_layer
        id="fleet-ids"
        map_id="fleet-map"
        source_id="fleet-source"
        layout={%{
          "text-field" => ["to-string", ["get", "vehicle_id"]],
          "text-anchor" => "top",
          "text-offset" => [0, 0.8],
          "text-size" => 12
        }}
        paint={%{
          "text-color" => ["case", ["boolean", ["feature-state", "hover"], false], "#2563eb", "#1f2937"],
          "text-halo-color" => "#ffffff",
          "text-halo-width" => 1.5
        }}
      />
    </.map>
    """
  end

  @impl true
  def handle_info({:vehicles_moved, moved}, socket) do
    {:noreply,
     push_event(socket, "layer:update_data", %{
       layer_id: "fleet",
       update: Enum.map(moved, &feature/1)
     })}
  end

  defp feature_collection(vehicles) do
    %{type: "FeatureCollection", features: Enum.map(vehicles, &feature/1)}
  end

  defp feature(vehicle) do
    %{
      type: "Feature",
      geometry: %{type: "Point", coordinates: vehicle.lng_lat},
      properties: %{vehicle_id: vehicle.id, heading: vehicle.heading, alert: vehicle.alert}
    }
  end
end
```

What the second layer draws is what the source holds, which is what the
fleet layer draws:

* With `transition`, the fleet layer gives MapLibre each frame of a move as
  new data for its source: each moving point where it is drawn, and the
  property `transition_heading` names at the angle it has turned to. The
  ids move with their circles, in the same frames, and an icon of a second
  layer turned by `["get", "heading"]` turns with them. At the end of a
  move the source holds each point as its data has it again.
* New `data` and `layer:update_data` pushes reach the second layer the
  same way: it draws whatever the source holds, and is given nothing
  itself.
* With `cluster` on the fleet layer, the source holds the clusters in
  place of the points inside them, and the second layer draws them too:
  `filter={["!", ["has", "point_count"]]}` keeps it to the vehicles.

Feature state belongs to the source, so both layers' paint reads it.
Above, the fleet layer's `hover` lights the circle under the pointer, and
its id with it: the id's `"text-color"` reads the same `hover`. Each layer
sets state of its own, from its `feature_state`, its commands and its
`hover`, and takes off only what it set: where both set the same key of a
vehicle, the value shown is the one set last (see "Feature state" in
`MaplibreX.Components.SymbolLayer`).

* `hover` on the second layer lights the vehicle whose id is under the
  pointer, for both layers to draw. Ids that are strings, such as
  `"V-21"`, need `promote_id` on the fleet layer, for the second layer as
  for the first: it knows the data of the layer whose source it draws, and
  warns once in the browser console without it (see "Hover" in
  `MaplibreX.Components.SymbolLayer`).
* `hit_width` on the second layer widens the reach of its own symbols,
  measured from the box MapLibre keeps around each text (see "Pointer
  target" in `MaplibreX.Components.SymbolLayer`). Its clicks and hover
  events carry its own `layer_id`, `"fleet-ids"`.

When the fleet layer's source changes:

* New `data`, `layer:update_data`, `cluster` turned on, and a new
  `cluster_radius` or `cluster_max_zoom` go to the source in place: the
  second layer stays, and draws what changed.
* A new `promote_id` or `generate_id`, `cluster` turned off, or new
  `cluster_properties` replace the source with a new one. Every layer on
  it, the second one included, is taken off the map and put back as it
  was, in its place among the layers. The new source starts without
  feature state: each layer sets again the state it set, a hover ends, and
  the moves in progress end, the points then drawn where their data puts
  them. A change of the map's style also puts a new source on the map:
  each component puts its source or its layer back, each layer sets its
  state again, and the moves in progress end.

The symbol layers of this guide give no `"text-font"`, so MapLibre asks
the style's glyphs for its default fonts (Open Sans Regular and Arial
Unicode MS Regular). A style whose glyphs do not serve those logs a failed
glyph request and draws the text in a font of the browser's: give
`"text-font"` a font your style serves, as its own label layers do.

## Vehicle labels over zone names

Zone names and vehicle ids are both symbols, and MapLibre does not draw
two symbols over each other unless a layer allows it: where two would
overlap, it shows one and hides the other. It does that across layers and
sources: the maps MaplibreX creates keep MapLibre's `crossSourceCollisions`
option at its default, `true`. What decides which one is shown:

* **The order of the layers**, between two layers. MapLibre places the
  symbols layer by layer, from the top of the map down
  (`PauseablePlacement`, `src/style/pauseable_placement.ts` in maplibre-gl
  6.5.0 and 6.20.0): the labels of the upper layer take their room first,
  and a label of a lower layer that would overlap one of them is hidden.
* **`text-allow-overlap` and `icon-allow-overlap`**, and `text-overlap` and
  `icon-overlap`, which take their place when given: a layer's texts or
  icons are drawn even where they overlap a symbol placed before them.
  They still take their room, so the symbols of the layers placed after
  them, below, give way to them, unless those allow overlap too, or the
  upper layer has `text-ignore-placement` or `icon-ignore-placement`.
* **`symbol-sort-key`**, within one layer: its symbols with the lower key
  are placed first, and win where two of them overlap; with
  `text-allow-overlap` or `icon-allow-overlap`, the higher key is drawn on
  top. It does not order the symbols of two layers: each layer is placed
  whole, in the order of the layers.
* **`symbol-z-order`**, within one layer too: the order its symbols are
  drawn over one another in. `"auto"`, the default, follows
  `symbol-sort-key` when the layer has one, and their place on the screen
  otherwise; `"viewport-y"` always their place on the screen; `"source"`
  follows `symbol-sort-key` when the layer has one, and the order of the
  data otherwise.
* **`text-optional`**, for a symbol with both an icon and a text: `true`
  shows the icon alone where its text would be hidden. For a vehicle drawn
  as an icon with its id beside it, in one symbol layer, that keeps the
  icon and drops the id; left `false`, its default, the icon and the id
  are shown or hidden together.

So to keep the vehicles' labels, put the layer that writes them above the
zone names, and let its texts overlap. Here is the LiveView of the section
above with zones added. `MyApp.Zones.feature_collection/0` stands for the
application's zones: a FeatureCollection of Polygons, each with a `name`
property.

```elixir
defmodule MyAppWeb.FleetZonesLive do
  use MyAppWeb, :live_view
  import MaplibreX.Components

  @impl true
  def mount(_params, _session, socket) do
    if connected?(socket), do: MyApp.Fleet.subscribe()

    {:ok,
     assign(socket,
       fleet: feature_collection(MyApp.Fleet.vehicles()),
       zones: MyApp.Zones.feature_collection()
     )}
  end

  @impl true
  def render(assigns) do
    ~H"""
    <.map id="fleet-map" center={[-3.70, 40.42]} zoom={12} class="h-[80vh] w-full">
      <.geojson_layer
        id="fleet"
        map_id="fleet-map"
        type="circle"
        data={@fleet}
        promote_id="vehicle_id"
        transition={5_000}
        transition_max_distance={2_000}
        paint={%{
          "circle-radius" => 7,
          "circle-color" => ["case", ["get", "alert"], "#ef4444", "#2563eb"],
          "circle-stroke-color" => "#ffffff",
          "circle-stroke-width" => 1
        }}
      />
      <.symbol_layer
        id="fleet-ids"
        map_id="fleet-map"
        source_id="fleet-source"
        layout={%{
          "text-field" => ["to-string", ["get", "vehicle_id"]],
          "text-anchor" => "top",
          "text-offset" => [0, 0.8],
          "text-size" => 12,
          "text-allow-overlap" => true
        }}
        paint={%{"text-color" => "#1f2937", "text-halo-color" => "#ffffff", "text-halo-width" => 1.5}}
      />
      <.geojson_layer
        id="zones"
        map_id="fleet-map"
        type="fill"
        data={@zones}
        label_points
        before_id="fleet"
        paint={%{"fill-color" => "#f59e0b", "fill-opacity" => 0.15}}
      />
      <.symbol_layer
        id="zone-names"
        map_id="fleet-map"
        source_id="zones-labels"
        before_id="fleet"
        layout={%{"text-field" => ["get", "name"], "text-size" => 14}}
        paint={%{"text-color" => "#92400e", "text-halo-color" => "#ffffff", "text-halo-width" => 1}}
      />
    </.map>
    """
  end

  @impl true
  def handle_info({:vehicles_moved, moved}, socket) do
    {:noreply,
     push_event(socket, "layer:update_data", %{
       layer_id: "fleet",
       update: Enum.map(moved, &feature/1)
     })}
  end

  defp feature_collection(vehicles) do
    %{type: "FeatureCollection", features: Enum.map(vehicles, &feature/1)}
  end

  defp feature(vehicle) do
    %{
      type: "Feature",
      geometry: %{type: "Point", coordinates: vehicle.lng_lat},
      properties: %{vehicle_id: vehicle.id, heading: vehicle.heading, alert: vehicle.alert}
    }
  end
end
```

* The zones and their names go under the fleet (`before_id="fleet"`),
  whatever order they come to the map in, and the ids go on top: from the
  top down, the ids, the circles, the zone names, the zones. MapLibre
  places the ids before the zone names, so an id is never hidden by a
  name. A layer whose `before_id` is not on the map yet goes on top, with
  a warning in the browser console, and moves under that layer once it
  comes: render the fleet first, as here.
* `"text-allow-overlap" => true` keeps every vehicle's id, also where
  vehicles crowd together and their ids overlap. Without it, MapLibre
  shows one of two ids that overlap and hides the other, still before any
  zone name, and `"symbol-sort-key"` decides which: the lower key wins, so
  `["case", ["get", "alert"], 0, 1]` keeps the ids of the vehicles with an
  alert.
* The zone names keep MapLibre's defaults: where a vehicle's id is, the
  zone's name is hidden, and MapLibre shows it again once the vehicle has
  moved on. A name given `"text-allow-overlap" => true` would be drawn
  through the ids instead.
* `label_points` gives each zone one name, at a point well inside it (see
  "Label points" in `MaplibreX.Components.GeoJSONLayer`); a symbol layer
  on the zones' own source would place a name on each tile's piece of a
  zone, and could repeat it.

## Geofences

`<.draw>` lets the user draw and edit geofences on the map, and shows the
ones the LiveView gives it. "Geofences, from start to end" in
`MaplibreX.Components.Draw` stores them and puts them back.

Test the positions against the geofences on the server, as the reports
arrive, in `MyApp.Fleet` or next to it, not in the browser: the browser has
only the positions sent to the page, only while a page is open, and every
open page would test them again. A round geofence from `<.draw>` is a
centre and a radius in metres, so its test is a distance. A polygon needs
a point-in-polygon test, from a geometry library, or from PostGIS
(`ST_Contains`) when the geofences are in PostgreSQL. An alert raised there
reaches the map as the vehicle's `alert`, with its next position.

## A legend, and layers the user turns off

`<.legend>` says what the colours of the fleet mean: build its items and
the layer's `match` expression from one palette, as "Keeping the legend
and the layers in step" in `MaplibreX.Components.Legend` shows.
`<.layer_switcher>` lets the user change the base map and turn
layers off, in the browser, with nothing sent to the server, and
`remember` gives the choice back on the next visit:

```heex
<.legend id="legend" map_id="map" position="bottom-left" title="Status">
  <:item :for={{_value, color, label} <- @statuses} color={color} shape={:circle} label={label} />
</.legend>
<.layer_switcher id="layers" map_id="map" remember>
  <:base label="Streets" style="https://example.com/streets.json" />
  <:base label="Satellite" style="https://example.com/satellite.json" />
  <:overlay label="Geofences" layers={["geofences"]} />
  <:overlay label="Trails" layers={["truck-trail"]} visible={false} />
</.layer_switcher>
```

A layer the user turned off stays off as positions arrive and the layers
are rendered again, and after a base change, until the LiveView gives it
another `visibility` itself. See "Hiding and showing layers" in
`MaplibreX.Components.Legend` and `MaplibreX.Components.LayerSwitcher`.

## At each size of fleet

* **Tens of vehicles, up to a few hundred.** Markers, with content, a
  `transition` equal to the interval, `follow`, and a trail per marker.
  Each of those trails is a source of its own, and the more there are the
  fewer frames the page draws (see [Trails](#trails)).
* **Hundreds, up to about a thousand.** A symbol layer with ids, icons from
  `<.image>`, `transition`, `follow` with the layer's id and the vehicle's,
  and one `<.trail layer="...">` with a low `max_points`, whose pace the
  layer then moves at (see [Trails](#trails)).
  New `data` works, but sends the whole fleet for each
  batch: 251,797 to 251,836 bytes for 1,000 points in the measure above,
  where a push of the 10 that moved was 1,390 to 1,439 bytes.
* **Thousands.** A layer fed with pushes. `transition` moves the points in
  visible steps there: leave it off, or accept the steps. The points of a
  clustered layer jump. Trails at this size were not measured. A
  clustered layer opens a cluster on a click with
  `cluster_expand_on_click`, `layer:cluster_leaves` lists the vehicles a
  cluster holds, and a `:cluster_marker` slot draws each cluster as HTML,
  such as its count with a badge for the vehicles in alarm (see "Clusters"
  in `MaplibreX.Components.GeoJSONLayer`).

Whatever the size, send positions once per interval, and keep the interval
and `transition` the same.

## What was measured, and how

The numbers in this guide were taken while MaplibreX 0.6.0 was developed,
on one machine (WSL2, 16 GB of RAM, under memory pressure), in headless
Chromium 159 with WebGL from SwiftShader, a software renderer, and
maplibre-gl 6.20.0:

* the bytes and times of a `data` patch and a push: the demo application
  (Phoenix LiveView 1.2.15) and a LiveView made for the measure, on a map of
  1000 by 700 pixels with every point in view;
* the source updates a second: a page that mounts the layer's hook on a
  real map, without Phoenix, on a map of 1280 by 800 pixels, three runs for
  each case, the ranges covering all three. One run came before the last
  change to how the layer works out its frames, and one ran while the demo
  application's server was running, which made it slower;
* the trails: the demo application, 300 points moving at once.

The rates measured again for 0.6.3 (source updates a second) were taken
on the same machine, in two sessions, busy with other work (a load average
of 4 to 21), in headless Chromium with WebGL from SwiftShader, with
maplibre-gl 6.20.0 and 5.24.1: the demo application, a circle layer on a
map of 1280 by 800 pixels with every point in view, each point moving
about 1 km every 2 seconds, several runs for each case and each version,
the ranges covering all of them. The comparison with 0.6.2 ran the two
versions back to back, and the two layers that share a pace moved on one
map. The layers with a trail kept 30 positions in each trail, and were
compared with the same trail written without pacing. The markers with
trails moved from the moment the page connected, 3 or 50 of them, with
and without trails. The demo application's fleet of icons, a moving
symbol layer, measured when the map loaded and how often `idle` came.

Not measured: a GPU, other browsers, phones, a page over a real network,
many pages open at once, more than 50 markers moving at once, and trails
on more than 1,000 points.

## What the library does not do

* **Map matching.** Between two positions a vehicle moves in a straight
  line. Following the roads is the server's work: match the positions to
  the road network there, and send the matched positions.
* **Storage and history.** MaplibreX keeps no positions on the server.
  Where they are kept, and for how long, is the application's.
* **Trails from the past.** A trail starts empty on a page load and on a
  reconnect, and the server sends no history for it. To show where a
  vehicle was before the page opened, draw its stored positions yourself,
  as a line in a `<.geojson_layer type="line">`.
* **Batching.** The library applies each position it is given. How often
  positions go to the page is the server's choice, as in `MyApp.Fleet`
  above.
* **Turning the map with the heading.** `follow` keeps the map's bearing,
  for a marker and for a point of a layer.
* **Geofence tests and routing.** `<.draw>` edits the shapes; testing
  positions against them, and routes, are the server's work.
