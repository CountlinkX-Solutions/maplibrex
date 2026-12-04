defmodule MaplibreX.Components.GeoJSONLayer do
  @moduledoc """
  GeoJSON Layer component for rendering GeoJSON data on MapLibre maps.

  This component allows you to display GeoJSON data with full styling control
  and support for various layer types including fill, line, circle, symbol, and heatmap.

  ## Examples

  Basic GeoJSON fill layer:

      <.geojson_layer
        id="countries"
        map_id="my-map"
        data={@countries_geojson}
        type="fill"
        paint={%{
          "fill-color" => "#088",
          "fill-opacity" => 0.4
        }}
      />

  Line layer with styling:

      <.geojson_layer
        id="routes"
        map_id="my-map"
        data={@routes_geojson}
        type="line"
        paint={%{
          "line-color" => "#f00",
          "line-width" => 3
        }}
        layout={%{
          "line-cap" => "round",
          "line-join" => "round"
        }}
      />

  Circle layer with data-driven styling:

      <.geojson_layer
        id="cities"
        map_id="my-map"
        data={@cities_geojson}
        type="circle"
        paint={%{
          "circle-radius" => [
            "interpolate", ["linear"], ["get", "population"],
            0, 4,
            1000000, 20
          ],
          "circle-color" => "#ff0000"
        }}
      />

  Heatmap layer:

      <.geojson_layer
        id="earthquake-heat"
        map_id="my-map"
        data={@earthquakes_geojson}
        type="heatmap"
        paint={%{
          "heatmap-weight" => ["get", "magnitude"],
          "heatmap-intensity" => 1,
          "heatmap-radius" => 20
        }}
      />

  Layer with clustering:

      <.geojson_layer
        id="poi-clusters"
        map_id="my-map"
        data={@poi_geojson}
        type="circle"
        cluster={true}
        cluster_max_zoom={14}
        cluster_radius={50}
        paint={%{
          "circle-color" => "#51bbd6",
          "circle-radius" => 10
        }}
      />

  Layer with event handling:

      def render(assigns) do
        ~H\"\"\"
        <.geojson_layer
          id="interactive-layer"
          map_id="my-map"
          data={@features}
          type="fill"
          paint={%{"fill-color" => "#088"}}
          events={["layer:feature_clicked"]}
        />
        \"\"\"
      end

      def handle_event("layer:feature_clicked", %{"layer_id" => id, "feature" => feature}, socket) do
        IO.inspect(feature, label: "Clicked feature")
        {:noreply, socket}
      end

  Data from a URL, which the browser fetches (see "Data" below):

      <.geojson_layer
        id="quakes"
        map_id="my-map"
        data="https://example.com/quakes.geojson"
        type="circle"
      />

  ## Data

  `data` takes the GeoJSON in one of three forms:

  * a map, encoded to JSON when the component renders;
  * JSON text, decoded when the component renders, so that invalid JSON
    raises there rather than in the browser;
  * a URL: an `http://` or `https://` URL, or a path from the root of your
    site, such as the one `~p"/data/quakes.geojson"` gives. The browser
    fetches it (MapLibre's `setData` with a URL), so the data does not go
    through the LiveView: from your own site, or from another one that
    allows your pages to fetch it with CORS headers.

  A string that starts with `http://`, `https://` or `/` is a URL, as no
  JSON text can start that way; any other string is JSON text. A string
  that is neither a URL of these kinds nor JSON raises an `ArgumentError`,
  a relative path such as `"data/quakes.geojson"` included; JSON text that
  starts with `{` and does not decode raises a `Jason.DecodeError`.

  A new URL goes to the source as new data does, and so does a switch
  between data and a URL, either way. `layer:source_loaded` comes once the
  data has loaded; a fetch that fails is a MapLibre error, which the map
  pushes as `map:error` when its `events` ask for it.

  ## Updating part of the data

  New `data` replaces what the layer shows. How it reaches the map depends
  on the features:

  * When every feature of the data the source has, and of the new data, has
    an id of its own (its `"id"`, or, with `promote_id`, that property, a
    string or a number), the layer works out in the browser which features
    came, went, moved or changed properties, and gives MapLibre only those
    (MapLibre's `updateData`) instead of the whole collection (`setData`),
    which MapLibre would hand to its worker and index again.
  * All of it goes, as before 0.6.0, when a feature has no id or shares one,
    when the data is a URL or a single Feature, for a layer with
    `generate_id` (MapLibre then numbers the features itself), and when the
    change touches more than half of the features, where all of the data
    costs MapLibre less. A new `promote_id` replaces the source, with all of
    the data.

  The source ends up with the same features either way, though not always
  in the same order: MapLibre puts the features it adds or changes at the
  end, which decides which of two overlapping features is drawn on top, or
  which of two colliding symbols is shown. Give the layer a sort key
  (`"circle-sort-key"`, `"symbol-sort-key"`, ...) when that matters. A new
  source, after a map style change or on a map rendered again, gets all of
  the data. New data that arrives while MapLibre is still working on the
  previous one waits for it, and the changes made meanwhile go as one.

  This saves the map's work, not the socket's: LiveView sends all of `data`
  again whenever it changes. A LiveView that knows which features changed
  can push only those instead, with `layer:update_data`:

      push_event(socket, "layer:update_data", %{
        layer_id: "fleet",
        add: [new_feature],
        update: [changed_feature],
        remove: [gone_id]
      })

  * `layer_id` - the layer's `id`.
  * `add` and `update` - whole GeoJSON Features, each with its id (its
    `"id"`, or the `promote_id` property). Each takes the place of the
    feature of its id, or, when there is none, is added after the others.
    An update gives the whole feature: properties it leaves out are gone.
  * `remove` - the ids of features to take out. An id the layer does not
    have is ignored.

  Each key is optional. The layer applies a push to the data it shows, in
  the order `remove`, `add`, `update`, and gives the map only what changed,
  as above. Only the push goes over the socket.

  The `data` attribute stays the whole state. Pushed changes are kept on
  top of it, through style changes and re-renders that leave `data` alone,
  as the other server commands are. Whenever `data` changes, its new value
  replaces everything, the pushed changes included. A push is refused, with
  one error in the browser console and nothing changed, when the layer's
  data is a URL or has features without an id of their own, when the
  payload has other keys or features without ids, and when no
  `<.geojson_layer>` with that `layer_id` is mounted on the page.

  For a fleet, assign the full state once, at mount, and push each change
  after it. The assign then never changes, so LiveView never sends it
  again. On a reconnect, or when the LiveView is mounted again, `mount/3`
  runs again and renders the full state of that moment, which replaces
  what the pushes built: read it from where the positions are kept (a
  database, an ETS table, a process), not from assigns.

      def mount(_params, _session, socket) do
        if connected?(socket), do: Phoenix.PubSub.subscribe(MyApp.PubSub, "fleet")
        {:ok, assign(socket, fleet: Fleet.feature_collection())}
      end

      def render(assigns) do
        ~H\"\"\"
        <.map id="map" />
        <.geojson_layer id="fleet" map_id="map" type="circle" data={@fleet} />
        \"\"\"
      end

      def handle_info({:vehicle_moved, vehicle}, socket) do
        {:noreply,
         push_event(socket, "layer:update_data", %{
           layer_id: "fleet",
           update: [Fleet.feature(vehicle)]
         })}
      end

  Assigning `@fleet` again for each report would send all of it again, and
  undo what the pushes did since.

  The [Tracking a fleet](fleet-tracking.md) guide has a complete LiveView
  fed this way, and the bytes and times measured for a push and for new
  `data`.

  ## Moving points over a time

  A layer given `transition` moves each Point feature that has an id of its
  own (its `"id"`, or the `promote_id` property) to a new position over that
  many milliseconds instead of jumping there, for new `data` and for
  `layer:update_data` pushes alike. It follows the rules of a `<.marker>`
  with `transition` (see "Moving over a time" in
  `MaplibreX.Components.Marker`), for a fleet drawn by the map itself, where
  a marker for each vehicle would be too many:

      <.geojson_layer
        id="fleet"
        map_id="my-map"
        type="symbol"
        data={@fleet}
        promote_id="vehicle_id"
        transition={5_000}
        transition_heading="heading"
        transition_max_distance={2_000}
        layout={%{"icon-image" => "truck", "icon-rotate" => ["get", "heading"]}}
      />

  * The path is a straight line on the map between two positions, at a
    steady speed, the short way round across the antimeridian. As for a
    marker, make `transition` the reporting interval: each point reaches a
    report as the next one arrives.
  * `transition_heading` names a numeric property, such as a heading in
    degrees, that turns the short way (from 350 to 10 it turns through 0)
    over the same time, so that an `"icon-rotate"` that reads it turns with
    the point. A heading that is not a number before or after the move
    changes at once. A new heading alone turns over the time too.
  * A position or heading that arrives during a move starts a new move
    from where the point is then: no jump, and no waiting for the move in
    progress.
  * Everything else changes at once, as without `transition`: the other
    properties of a moving point, features of other geometries, features
    that come or go, a point that becomes another geometry, and every
    feature of data that is a URL, has a feature without an id of its own,
    or belongs to a layer with `generate_id`.
  * The points of a clustered layer (`cluster`) jump. MapLibre clusters the
    whole collection again for each change it gets, and a point inside a
    cluster is not drawn, so moving them frame by frame would cost much and
    show little. Turning `cluster` on ends the moves in progress.
  * A move longer than `transition_max_distance` metres on the ground is a
    jump, so that a vehicle that reappears far away does not fly across
    the map. Without it, every move is animated.
  * For visitors who ask their system for less motion
    (`prefers-reduced-motion: reduce`), points jump. A change to that
    setting applies while the page is open: turning it on ends the moves in
    progress at their positions.
  * A map style change, a map rendered again with the same id, and the
    removal of the layer end the moves in progress: the source then holds
    the data as it is, and data that arrived during a style change applies
    at once.
  * Each frame gives MapLibre the moving points only (see "Updating part
    of the data"), right after MapLibre has drawn the map with the last
    change done. So the map still loads while points move, which
    `map:loaded`, and the map's `curtain` and opening flight (`fly`), wait
    for, and fires `idle` while they move. A moving symbol layer, drawing
    icons or labels, is the exception for `idle`: MapLibre holds `idle` back
    while it places symbols, so the map fires `idle` as it loads and not
    again until the symbols stop moving; `load` and `map:loaded` are not
    affected. While MapLibre is still working on the last change, no frame
    is worked out; the next one puts each point where the time has it.
    Nothing runs while no point moves, and a tab shown again after being
    hidden shows each point where the time elapsed puts it.
  * The moving layers of one map, and the trails of moving markers and
    points (`MaplibreX.Components.Trail`), advance together: their changes
    go right after MapLibre has drawn the map with every one of them done.
    So a small layer on a map with a large moving layer moves at the large
    layer's pace (see below).
  * The map can keep one of the points at its centre as it moves:
    `follow={{"fleet", id}}` on `<.map>`, the layer's id and the feature's
    (see "Following a feature of a layer" in `MaplibreX.Components.Map`).

  How many points can move. MapLibre indexes the source again in its
  worker for each change, and takes the next change only after that, so
  the number of points in the layer sets how often the points can advance.
  Measured for 0.6.0 in Chromium 159 with software WebGL (SwiftShader),
  maplibre-gl 6.20.0, every point in view and every point of the layer
  moving at once: 100 points advanced 45 to 61 times a second, and 1,000
  points 31 to 60 times, at under 1 ms and 1.2 to 2.2 ms of the page's
  time per frame. A layer of 10,000 points advanced 6.5 to 11.5 times a
  second with all of its points moving and 9 to 14 times with 1,000 of them
  moving, so its points moved in visible steps either way; with all 10,000
  moving, each step also held the page up for 25 to 50 ms. Since 0.6.3 the
  changes go right after MapLibre draws the map (see above), which costs
  large layers some of that rate. Measured again for 0.6.3, in two
  sessions, headless Chromium with SwiftShader, a circle layer without a
  trail, every point moving about 1 km every 2 seconds: 100 points still
  advanced about 60 times a second on maplibre-gl 6.20.0 and 5.24.1; 1,000
  points 41 to 53 times a second on 6.20.0 and 35 to 47 on 5.24.1, about
  0.78 and 0.74 times the rate of 0.6.2 run back to back; 10,000 points 6
  to 8 times a second on 6.20.0. The rates vary with how busy the machine
  is. A layer of 20 points beside a moving layer of 1,000 advanced with it,
  40 to 46 times a second on 6.20.0 and 37 to 38 on 5.24.1, where alone it
  advances about 60 times. A layer with a trail advances with its trail:
  with 30 positions kept per trail, 100 points about 58 times a second on
  both, 300 points 28 to 32 times, and 1,000 points 13 to 14 times on
  6.20.0 and 12 to 13 on 5.24.1, about a quarter of the same layer without
  a trail (see `MaplibreX.Components.Trail`). Use
  `transition` on layers of up to about a thousand points. A larger layer
  still ends its moves on time, in steps. A GPU makes the drawing cheaper,
  not the worker's indexing.

  ## Feature state

  A feature selected in a table, or one with an alert not yet acknowledged,
  changes how it is drawn far more often than its data changes. MapLibre
  keeps such visual state apart from the data, as feature state, which
  paint properties read with `["feature-state", "<key>"]`. Setting it sends
  no data, over the socket or to the map's worker.

  `feature_state` takes a map of feature id => state, each state a map of
  key => value:

      <.geojson_layer
        id="fleet"
        map_id="my-map"
        type="circle"
        data={@fleet}
        promote_id="vehicle_id"
        feature_state={%{"V-21" => %{selected: true, alert: true}}}
        paint={%{
          "circle-color" => ["case", ["boolean", ["feature-state", "alert"], false], "#e55e5e", "#3887be"],
          "circle-stroke-width" => ["case", ["boolean", ["feature-state", "selected"], false], 3, 0]
        }}
      />

  The layer works out in the browser what changed since the last value,
  and sets or removes only that. The value is rendered in an attribute of
  its own, so LiveView sends it to the browser only when it changes, and
  without the data.

  A LiveView that knows what changed can push only that:

      push_event(socket, "layer:set_feature_state", %{
        layer_id: "fleet",
        states: %{"V-21" => %{alert: false}}
      })

      push_event(socket, "layer:remove_feature_state", %{layer_id: "fleet", key: "selected"})

  * `layer:set_feature_state` - `layer_id`, and `states`, a map of feature
    id => state, merged into the state of each feature. A `nil` value
    removes that key.
  * `layer:remove_feature_state` - `layer_id`, and optionally `ids`, a list
    of feature ids, and `key`, the name of one key. It removes that key of
    those features; without `key`, every key the layer set on them;
    without `ids`, from every feature the layer set state on. It mirrors
    MapLibre's `removeFeatureState`, for the state the layer set.

  In the browser, with no round trip, `set_feature_state/3` and
  `remove_feature_state/2` do the same (see "JavaScript Commands" in
  `geojson_layer/1`).

  The attribute and the pushes set the same state, and whichever set a key
  last wins. A push that changes a key the attribute gave holds through
  re-renders that leave the attribute's value for that key alone; when that
  value changes, the attribute wins again.

  The layer sets and removes only the keys it set. State your own
  JavaScript sets on the layer's source with `map.setFeatureState`, as
  before 0.7.0, stays yours: the layer never clears it, and does not put it
  back (see "Feature state" in the JavaScript API guide). A layer component
  that names the layer's source, `"<id>-source"`, such as a
  `<.circle_layer>` drawing rings around its points, sets state on it too
  (see "Feature state" in `MaplibreX.Components.FillLayer`): when both set
  the same key of a feature, the value shown is the one set last, and when
  that layer takes it off, the value the other layer set shows again. The
  layer takes the state it set off when it goes.

  The state lasts as long as the layer. MapLibre keeps it with the source
  through new data, so a feature that leaves the data and comes back has
  its state again. A source added anew starts without any: after a map
  style change, a change the source cannot take in place (see "Updates" in
  `geojson_layer/1`), and on a map rendered again under its id. The layer
  then sets again all the state it set. A push that arrives before the map
  has the layer's source is kept, and set once it does.

  Feature state finds a feature by its id: its `"id"`, or the property
  `promote_id` names. MapLibre draws the state of a feature by its `"id"`
  only when that id is a number, or a string of one, such as `"21"`, which
  is the same feature as `21`. Give each id as it is in the data: state
  given under `"5.0"` or `" 7"` is drawn on feature 5 or 7, but the layer
  holds it under its own text, so removing `ids: [5]` does not clear it.
  For string ids such as `"V-21"`, give the layer `promote_id`, as above:
  without it, the layer warns once in the browser console when such an id
  gets state, or holds state when `promote_id` is taken off. An id that no feature has
  keeps its state, for a feature that comes with that id later. With
  `generate_id`, which numbers the features in the order of the data, an id
  does not stay with its feature: `feature_state` then raises an
  `ArgumentError`, and the browser refuses the pushes and commands with an
  error in the console. Turning `generate_id` on discards the state the
  layer held, pushed state included, and turning it off again does not
  bring it back. A push it does not take, or for a layer that no
  `<.geojson_layer>` on the page has, is refused the same way, as
  `layer:update_data` is.

  Layout properties cannot read feature state, and neither can `filter`:
  MapLibre lays out and filters the features before it reads their state.
  The paint properties that read a feature's properties read its state too,
  such as the colours, opacities, widths and radii, which the MapLibre
  style specification marks with `feature-state` among the parameters of
  their expressions. So the state can draw a feature larger, in another
  colour, or fainter, but cannot hide it, give it another icon or text, or
  change its sort key: for those, put the value in the feature's properties.

  #{MaplibreX.Components.Hover.section("geojson_layer", ~S|"fill-opacity" => ["case", ["boolean", ["feature-state", "hover"], false], 0.6, 0.3]|)}

  With `generate_id`, whose ids are not the application's, the pointer
  lights the features all the same, as MapLibre's own hover example does;
  `hover/2` is refused there, with an error in the browser console.

  #{MaplibreX.Components.HitWidth.section("geojson_layer")}
  ## Clusters

  With `cluster`, MapLibre draws the points that are close together on
  the screen as one cluster: a Point of its own, whose properties are
  `"cluster"` (`true`), `"cluster_id"`, `"point_count"` and
  `"point_count_abbreviated"` (such as `"1.2k"`), with the results of
  `cluster_properties` beside them. Paint properties tell the clusters
  from the points by them, such as
  `["case", ["has", "point_count"], 18, 6]` for a radius.

  `cluster_expand_on_click` opens a cluster on a click: the camera moves
  to the cluster at the zoom at which MapLibre breaks it apart, in the
  browser, with no round trip, as MapLibre's own example of clusters does.

      <.geojson_layer
        id="places"
        map_id="my-map"
        type="circle"
        data={@places}
        cluster
        cluster_expand_on_click
        paint={%{"circle-radius" => ["case", ["has", "point_count"], 18, 6]}}
      />

  * The camera eases there, and jumps for visitors who ask their system
    for less motion (`prefers-reduced-motion: reduce`), as the map's
    `fly_to/4` does.
  * A click on a single point does nothing new. `layer:feature_clicked`
    is pushed as before when `events` names it, for a cluster too.
  * The cursor is as without it: give `cursor="pointer"` for a pointer
    over the layer's features.
  * MapLibre is asked for the zoom when the click comes, and its answer is
    dropped when, by the time it comes, the layer is gone, the attribute
    is off, or the layer's source has changed (a map style change, a
    source replaced); a cluster MapLibre no longer has, after new data,
    moves nothing.
  * While the map follows a marker or a feature (`follow` on `<.map>`),
    the camera keeps it at the centre: the click zooms in about it.

  It needs `cluster`: given without it, it raises an `ArgumentError`.

  The click on a cluster tells the LiveView which cluster it is: the
  payload of `layer:feature_clicked` gains two keys, `"cluster_id"` and
  `"point_count"`, when the feature clicked is a cluster, and only then.
  Its `"feature"` is the cluster, whose `"id"` is its cluster id too, with
  `promote_id` as well. The payload of a click on a point is as it was.

  ### The points of a cluster

  A LiveView asks for the points a cluster holds, its leaves, with the
  push `layer:cluster_leaves`, and the layer answers with the event
  `layer:cluster_leaves_loaded`. This LiveView opens the clusters on a
  click, and lists the places of the cluster clicked, or the place:

      def mount(_params, _session, socket) do
        {:ok, assign(socket, places: Places.feature_collection(), listed: [])}
      end

      def render(assigns) do
        ~H\"\"\"
        <.map id="map" />
        <.geojson_layer
          id="places"
          map_id="map"
          type="circle"
          data={@places}
          promote_id="place_id"
          cluster
          cluster_expand_on_click
          events={["layer:feature_clicked"]}
          cursor="pointer"
          paint={%{"circle-radius" => ["case", ["has", "point_count"], 18, 6]}}
        />
        <ul>
          <li :for={place <- @listed}>{place["properties"]["name"]}</li>
        </ul>
        \"\"\"
      end

      def handle_event("layer:feature_clicked", %{"cluster_id" => id}, socket) do
        {:noreply,
         push_event(socket, "layer:cluster_leaves", %{layer_id: "places", cluster_id: id, limit: 50})}
      end

      def handle_event("layer:feature_clicked", %{"feature" => place}, socket) do
        {:noreply, assign(socket, listed: [place])}
      end

      def handle_event("layer:cluster_leaves_loaded", %{"features" => places}, socket) do
        {:noreply, assign(socket, listed: places)}
      end

      def handle_event("layer:cluster_leaves_loaded", %{"error" => _cluster_gone}, socket) do
        {:noreply, socket}
      end

  `layer:cluster_leaves` takes:

  * `layer_id` - the layer's `id`.
  * `cluster_id` - the cluster's id, a non-negative integer, as
    `layer:feature_clicked` gives it.
  * `limit` - how many points, a positive integer; `10` when left out.
    Nothing caps it: a large `limit` sends that many features over the
    socket. MapLibre gives them in the order of its index, so `limit` and
    `offset` page through a large cluster.
  * `offset` - how many points to skip first, a non-negative integer; `0`
    when left out.
  * `ref` - any value, given back in the answer, to tell which request it
    answers. Optional.

  `cluster_leaves/2,3` does the same from the browser, such as from a
  `phx-click`.

  The answer, `layer:cluster_leaves_loaded`, is pushed to the LiveView
  whether or not `events` names it: the LiveView asked for it. It carries
  `"layer_id"` (and `"layerId"`), `"cluster_id"`, `"limit"`, `"offset"`,
  `"ref"` when the request had one, and `"features"`: each point as a
  GeoJSON Feature, with `"type"`, `"geometry"`, `"properties"` and its
  `"id"`, the one feature state and `follow` take (the `promote_id`
  property, or the feature's `"id"`), and no `"id"` with `generate_id`,
  whose ids follow the order of the data. The coordinates come from
  MapLibre's clustering index, which keeps them projected: they can differ
  from the data's in the last decimal places, and lose an altitude.

  When MapLibre cannot answer, the answer has `"error"`, a short text, and
  no `"features"`: `"no cluster with that id"`, `"the layer is not
  clustered"`, `"the layer is not on the map"` (the map is not there yet,
  or its style is changing), or `"the layer's source changed before
  MapLibre answered"` (a map style change, or a source replaced). A
  layer removed before MapLibre answers sends nothing. A request the
  command does not take (another key, a `cluster_id`, `limit` or `offset`
  that is not such an integer) is refused with an error in the browser
  console and no answer, and so is one for a layer that no
  `<.geojson_layer>` on the page has.

  A cluster id names a cluster of the data and options the layer had when
  the cluster was drawn. A zoom keeps it; new `data`, a
  `layer:update_data` push, and a new `cluster_radius` or
  `cluster_max_zoom` cluster the points again, after which the id names
  another cluster or none. Ask for the leaves of a cluster when it is
  clicked, rather than keeping its id.

  ### Clusters drawn as HTML

  A paint property can colour a cluster or size it by a count, but cannot
  draw a small pie, a stacked chip or a badge. With a `:cluster_marker`
  slot, the layer draws each cluster as HTML instead: the slot is a
  template, rendered once, which the browser copies for each cluster
  MapLibre shows, as a marker at the cluster's position, and fills from
  the cluster's properties. A dispatch map that wants to see at a glance
  that a cluster of 40 vehicles has 3 in alarm:

      <.geojson_layer
        id="fleet"
        map_id="map"
        type="circle"
        data={@fleet}
        cluster
        cluster_properties={%{alarm: ["+", ["case", ["==", ["get", "state"], "alarm"], 1, 0]]}}
      >
        <:cluster_marker>
          <div class="cluster">
            <span data-cluster-text="point_count_abbreviated"></span>
            <span class="badge" data-cluster-show="alarm" data-cluster-text="alarm"></span>
          </div>
        </:cluster_marker>
      </.geojson_layer>

  The slot is not `:cluster`, as `cluster` is an attribute already, and a
  component cannot have a slot and an attribute of the same name.

  A cluster's properties are `point_count`, `point_count_abbreviated`
  (`"1.2k"` above 1,000), `cluster_id` and `cluster` (`true`), and the
  result of each of `cluster_properties`. The template reads them three
  ways:

  * `data-cluster-text="<property>"` - the element's text is that
    property, set as text: a property that holds markup shows as
    characters, and runs nothing;
  * `data-cluster-show="<property>"` - the element shows only when that
    property is there and not zero, `false` or empty, and is hidden
    otherwise, with `hidden` and an inline `display: none !important`, so
    that neither a stylesheet's `display` nor a screen reader shows it;
  * every property is a CSS custom property on the marker's root element,
    `--cluster-<property, underscores as dashes>`: a number as it is, such
    as `--cluster-point-count: 40`, a string as a quoted CSS string,
    `true` and `false` as `1` and `0`. The marker's root element is the
    library's own, `.maplibrex-cluster`, which holds the copy of the
    template: the template's elements inherit the properties, so a
    stylesheet reads them anywhere in the template, and a script reads
    them with `getComputedStyle`, not from the template's own `style`.

  So CSS alone can draw a pie of the share in alarm:

  ```css
  .cluster {
    --alarm-share: calc(var(--cluster-alarm) / var(--cluster-point-count) * 100%);
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: conic-gradient(#e55e5e 0 var(--alarm-share), #3887be var(--alarm-share) 100%);
  }
  ```

  The layer itself no longer draws the clusters while it has the slot: it
  leaves them out with its filter, and keeps the single points as `paint`,
  `layout` and `filter` say. Without the slot, it draws the clusters again.
  Only the layer's own drawing leaves them out: another layer on its
  source, such as a `<.symbol_layer>` of counts on `"<id>-source"`, still
  draws on the clusters, and is the application's to filter or to remove
  while the clusters are HTML.

  The markers follow the clusters. The browser asks MapLibre for the
  clusters at most once a frame, after the map moves and after the
  layer's source changes (new data, new tiles, new `cluster_radius` or
  `cluster_max_zoom`), once the source has loaded. A cluster that stays
  keeps its marker, filled again only when its properties change; one
  gone loses its marker, one new gets one. A cluster has a marker only
  while it is in the view or within 100 pixels of it, so that the
  clusters MapLibre holds past the edges cost nothing until the map moves
  them near, and a marker is there before it reaches the edge in a pan.
  During a zoom across a whole level, the markers of the old level stay
  until the tiles of the new level have loaded, and then change together
  (0.2 to 0.3 s on a fly, measured in a browser). In the same way, after
  the data changes (new `data`, `layer:update_data` moving points between
  clusters), the markers show the previous clustering for a few frames,
  until MapLibre has clustered the new data and the source has loaded,
  and then change together. A new template, from a re-render, fills the
  markers shown again. The markers come back after a
  map style change and on a map rendered again under its id, and go with
  the slot, with `cluster`, and with the layer.

  A click on a cluster's marker is a click on the cluster:
  `cluster_expand_on_click` opens it, and `layer:feature_clicked` is
  pushed, when `events` names it, with `"cluster_id"`, `"point_count"`
  and `"feature"`. The payload differs from a drawn cluster's in two
  things: its `"feature"` is the cluster as GeoJSON alone (`"type"`,
  `"id"`, its cluster id, `"geometry"`, `"properties"`), without the
  `"layer"`, `"source"` and `"state"` MapLibre adds to a drawn feature;
  and its `"lngLat"` and `"point"` are the cluster's position, not where
  the pointer was.

  A marker's accessible name is the `aria-label` of the template's root
  element, the one element of its top level, in which `{point_count}` and
  any other `{<property>}` are replaced by the cluster's, such as
  `aria-label="{point_count} vehicles, {alarm} in alarm"`; without one,
  `Cluster of 40 points`. A screen reader reads that name, not the text
  of the template: the marker is an image (`role="img"`), whose content
  is presentational, so give the template no links or buttons of its own.
  With `cluster_expand_on_click`, the marker is a button instead: Tab
  reaches it, Enter or Space opens the cluster, and, as the cluster's
  marker goes, the focus goes to the map, whose arrow keys then move it,
  and from which the next Tab goes on. A focused marker shows MapLibre's
  focus ring, blue, which `maplibrex.css` draws: around the template's
  root element when the template's top level is that one element,
  following its rounded corners (its `border-radius`); with bare text,
  text and elements, or several elements at the top level, around the
  marker's own box, which holds them all. `--maplibrex-cluster-focus-color`
  and `--maplibrex-cluster-focus-offset` (`2px`) change its colour and its
  distance.

  Limits:

  * `hover`, `feature_state` and `hit_width` do not reach the markers, nor
    do `layer:feature_mouseenter` and `layer:feature_mouseleave`: they act
    on what the layer draws, and the markers are HTML over the map. Style
    a marker's hover with CSS (`:hover`).
  * The template is the same for every cluster: what differs is filled
    from the properties. It is copied for each cluster: give it no `id`
    and no `phx-hook`, and no `:let`, as the server does not know the
    clusters.
  * Each marker is an element on the page, which MapLibre moves, and the
    browser restyles, on every frame the map moves. Measured in a browser
    over a 3-second pan: 34 markers cost about what clusters drawn with
    paint do; 212 markers, 972 ms of work against 287 ms; 733 markers,
    2,056 ms against 319 ms, about 28 ms a frame against 4, too much for a
    smooth pan. The library's own work was 3 to 23 ms of those. So a few
    hundred HTML clusters on screen is the practical limit: beyond that,
    raise `cluster_radius`, which makes fewer, larger clusters, or draw
    the clusters with paint.

  ## Label points

  A symbol layer drawn on the polygons themselves places each name where
  MapLibre works it out for each tile's piece of a polygon: a name can
  repeat, sit near an edge, or fall outside a concave shape. With
  `label_points`, the layer keeps, beside its own source, a second GeoJSON
  source with one point well inside each polygon, for a symbol layer to
  draw the names from, once each:

      <.geojson_layer id="zones" map_id="map" type="fill" data={@zones} label_points />

      <.symbol_layer
        id="zone-names"
        map_id="map"
        source_id="zones-labels"
        layout={%{"text-field" => ["get", "name"]}}
      />

  The layer's own source is `"<id>-source"`, and the source of its label
  points `"<id>-labels"`: `"zones-labels"` above. Both names are part of
  the component's interface (see "Other layers on its source"): a symbol
  layer can name them, and they stay the same from one release to the
  next. The symbol layer can come before
  or after the `<.geojson_layer>`, and both come back after a map style
  change and on a map rendered again under its id.

  * Each Polygon or MultiPolygon feature of the data gets one Point, with
    that feature's properties and its id: its `"id"`, or the property
    `promote_id` names, which the source of label points promotes too. So
    the symbol layer's `hover` and feature state find a label under the id
    of its polygon. Other geometries get no point. With `generate_id`, the
    source of label points numbers its own points, in their order: a
    point's id is then not its polygon's.
  * The point is the pole of inaccessibility: the point inside the polygon
    farthest from its outline, as the `polylabel` algorithm finds it, so
    that a name has the most room around it. A hole is outline too: the
    point is never in a hole, and keeps clear of it. A MultiPolygon gets
    the point of its largest polygon, by area, less its holes. The point is
    worked out as the map draws the polygon (Web Mercator), with a
    precision relative to the polygon's size: a parcel and a country both
    get a point within half a percent of the best.
  * The points follow the data: new `data`, `set_data/2` and
    `layer:update_data`. With an id on every feature, only the points of
    the features whose geometry changed are worked out again, and only the
    labels that changed go to the map; without, all of them.
  * Data given as a URL has no label points: the browser fetches it, and
    the library does not hold its features. The source of label points is
    then empty, and the browser console says why, once.
  * With `cluster`, the label points are not clustered.
  * Turning `label_points` off removes the source of label points. A layer
    still drawing it keeps it on the map, with its last points, until that
    layer is removed, as for any source a layer uses: remove the symbol
    layer with it.

  The points are worked out in the browser, as the data arrives: 1,000
  polygons of about 50 vertices each take some 50 to 90 ms, measured in
  Node 24 (Chrome's JavaScript engine) on a development machine, and new
  data that moves 10 of them some 10 to 20 ms. Each polygon's search is
  bounded: one with very many vertices, such as a detailed coastline, gets
  a coarser search, and still a point well inside it.

  ## Other layers on its source

  The layer's source is `"<id>-source"`: `"fleet-source"` for a layer with
  `id="fleet"`. That name is part of the component's interface, as the
  name of its source of label points is (see "Label points"): the other
  layer components can draw the source by naming it in `source_id`, and the
  name stays the same from one release to the next. Here a symbol layer
  writes each vehicle's id under its circle:

      <.geojson_layer
        id="fleet"
        map_id="map"
        type="circle"
        data={@fleet}
        promote_id="vehicle_id"
        transition={5_000}
      />

      <.symbol_layer
        id="fleet-ids"
        map_id="map"
        source_id="fleet-source"
        layout={%{
          "text-field" => ["to-string", ["get", "vehicle_id"]],
          "text-anchor" => "top",
          "text-offset" => [0, 0.8]
        }}
      />

  * The other layer draws what the source holds, which is what this layer
    draws. With `transition`, that is each moving point where it is drawn,
    frame by frame, and the property `transition_heading` names as it
    turns: the ids above move with their circles. With `cluster`, it is the
    clusters, with their `"point_count"`, in place of the points inside
    them: a `filter` such as `["!", ["has", "point_count"]]` keeps the
    clusters out of the other layer.
  * Feature state belongs to the source: each layer's paint reads the state
    either of them sets, `hover` included, and each layer takes off only
    what it set (see "Feature state").
  * A change the source takes in place (new data, `cluster` turned on, a
    new `cluster_radius` or `cluster_max_zoom`) leaves the other layer as
    it is. One that replaces the source (a new `promote_id` or
    `generate_id`, `cluster` turned off, new `cluster_properties`) takes
    every layer on the source off the map, the other layer included, and
    puts them back as they were, each in its place among the layers. After
    a map style change, each component puts its own layer back.
  * The other layer can come before or after the `<.geojson_layer>` in the
    template: it waits for the source.

  The [Tracking a fleet](fleet-tracking.md) guide has a complete LiveView
  with such a layer, what it does with `hover` and `hit_width`, and how
  MapLibre chooses between the labels of two layers that overlap.
  """

  use Phoenix.Component
  use MaplibreX.Components.FeatureState
  use MaplibreX.Components.Hover
  alias MaplibreX.Components.{Cursor, Events, FeatureState, HitWidth, Hover}
  alias Phoenix.LiveView.JS

  @valid_types ~w(fill line circle symbol heatmap fill-extrusion)

  # The events this component can push; `events` takes these names (#45).
  # `layer:cluster_leaves_loaded` (#178) is pushed whatever `events` says:
  # it answers `layer:cluster_leaves`, which the LiveView sends itself.
  @events ~w(layer:feature_clicked layer:feature_mouseenter layer:feature_mouseleave layer:source_loaded layer:cluster_leaves_loaded)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a GeoJSON layer on the map.

  ## Attributes

  * `id` (required) - Unique identifier for the layer
  * `map_id` (required) - ID of the map to add the layer to
  * `data` (required) - GeoJSON data: a map, JSON text, or a URL the
    browser fetches (see "Data" in the module docs). With an id on every
    feature, only what changed goes to the map (see "Updating part of the
    data")
  * `type` (required) - Layer type: `"fill"`, `"line"`, `"circle"`, `"symbol"`, `"heatmap"`, or `"fill-extrusion"`
  * `paint` - Paint properties for styling the layer
  * `layout` - Layout properties for the layer
  * `filter` - Filter expression to show only specific features
  * `min_zoom` - Minimum zoom level to show the layer
  * `max_zoom` - Maximum zoom level to show the layer
  * `before_id` - ID of layer to insert this layer before
  * `source_layer` - For vector sources, the source layer to use
  * `cluster` - Enable point clustering. Defaults to `false`
  * `cluster_max_zoom` - Maximum zoom to cluster points. Defaults to `14`
  * `cluster_radius` - Cluster radius in pixels. Defaults to `50`
  * `cluster_properties` - Aggregate properties for clusters
  * `generate_id` - Generate unique IDs for features. Defaults to `false`
  * `promote_id` - The name of a feature property that MapLibre takes each
    feature's id from, such as `"uuid"`; passed to the source as
    `promoteId`. Feature state then addresses a feature by that property,
    in `feature_state` and from your own JavaScript:
    `map.setFeatureState({source: "<id>-source", id: feature.properties.uuid}, ...)`.
    It excludes `generate_id`, which numbers the features in order, so that
    their ids change with the data: giving both raises an `ArgumentError`.
    The ids it gives also let the layer give the map only what changed in
    new `data` (see "Updating part of the data").
  * `feature_state` - A map of feature id, a string or an integer, to a
    map of state, such as `%{"V-21" => %{selected: true}}`, which paint
    properties read with `["feature-state", "selected"]`. The layer sets
    and removes in the browser only what changed (see "Feature state" in
    the module docs). `nil` (the default) sets none. It needs feature ids
    that stay with their features: with `generate_id`, or for anything but
    such a map, it raises an `ArgumentError`
  #{Hover.attribute_doc()}
  #{HitWidth.attribute_doc()}
  * `cluster_expand_on_click` - Whether a click on a cluster moves the
    camera to the cluster, at the zoom at which MapLibre breaks it apart,
    in the browser (see "Clusters" in the module docs). Defaults to
    `false`. It needs `cluster`: without it, it raises an `ArgumentError`
  * `label_points` - Whether the layer keeps, beside its own source, a
    source of label points, `"<id>-labels"`: one Point well inside each
    Polygon or MultiPolygon feature of the data, with that feature's id
    and properties, for a `MaplibreX.Components.SymbolLayer` to draw names
    from (see "Label points" in the module docs). Defaults to `false`.
    Anything but a boolean raises an `ArgumentError`
  * `transition` - How long a Point feature with an id takes to move to a
    new position, in milliseconds: instead of jumping, it goes from where
    it is drawn to the new position in a straight line over that time (see
    "Moving points over a time" in the module docs). `nil` (the default) or
    `0` jumps, as before. Anything but a non-negative integer raises an
    `ArgumentError`
  * `transition_heading` - The name of a numeric feature property, such as
    `"heading"`, that turns the short way over the time of a move, so that
    an `"icon-rotate"` that reads it turns with the point. `nil` (the
    default): it changes at once. Anything but a non-empty string raises an
    `ArgumentError`
  * `transition_max_distance` - The longest move, in metres on the ground:
    a point sent further than this jumps there. `nil` (the default) for no
    limit. Anything but a positive number raises an `ArgumentError`
  * `events` - #{Events.doc(@events)}
  * `cursor` - #{Cursor.doc()}

  ## Slots

  * `:cluster_marker` - HTML drawn for each cluster instead of the layer's
    own symbol: a template the browser copies for each cluster MapLibre
    shows and fills from the cluster's properties, with
    `data-cluster-text`, `data-cluster-show` and the `--cluster-*` CSS
    custom properties (see "Clusters drawn as HTML" in the module docs). It
    needs `cluster`: without it, it raises an `ArgumentError`

  ## Events

  The layer emits the following events:

  * `layer:feature_clicked` - Fired when a feature is clicked; for a
    cluster, with `"cluster_id"` and `"point_count"` too (see "Clusters"
    in the module docs)
  * `layer:feature_mouseenter` - Fired when mouse enters a feature
  * `layer:feature_mouseleave` - Fired when mouse leaves a feature
  * `layer:source_loaded` - Fired once, with `sourceId`, the first time the
    layer's own source has loaded (not again on a map rendered again with
    the same id)
  * `layer:cluster_leaves_loaded` - The points of a cluster the LiveView
    asked for (see "Clusters" in the module docs), pushed to it
    whatever `events` says, as the answer to its own request; naming it
    in `events` changes nothing

  Every event identifies the layer with `"layer_id"`, the same key the other
  layer components use. `"layerId"` carries the same value and is kept for
  compatibility with code written against 0.1.0.

  ## Updates

  The component owns a GeoJSON source, `"<id>-source"`, and the layer drawing
  it; other layer components can draw that source too, by its name (see
  "Other layers on its source" in the module docs). Both follow every
  attribute. New `data`, turning `cluster` on, and new
  `cluster_radius` or `cluster_max_zoom` values are applied to the source in
  place; any other source change, a new `generate_id` or `promote_id` among
  them, replaces the source under the layer. A
  paint or layout property, or the filter, removed from the attributes goes
  back to its default. The source and the layer come back after a map style
  change.

  The data and the other attributes update independently. The data is
  rendered in an attribute of its own, `data-geojson`, apart from the others
  in `data-config`, so LiveView sends it to the browser only when `data`
  changes: a new paint value, from a slider say, is sent without the data
  and leaves the source as it is, and new `data` goes to the source (see
  "Updating part of the data") and changes nothing else.

  ## JavaScript Commands

  These functions return `Phoenix.LiveView.JS` commands that change the layer
  in the browser, with no round trip to the server, like the map's
  `MaplibreX.Components.Map.fly_to/4`. Use them in `phx-click` and the other
  bindings:

      # Update layer paint properties
      MaplibreX.Components.GeoJSONLayer.set_paint_property("layer-id", "fill-color", "#ff0000")

      # Update layer layout properties
      MaplibreX.Components.GeoJSONLayer.set_layout_property("layer-id", "visibility", "none")

      # Update layer filter
      MaplibreX.Components.GeoJSONLayer.set_filter("layer-id", ["==", ["get", "type"], "park"])

      # Update source data
      MaplibreX.Components.GeoJSONLayer.set_data("layer-id", new_geojson_data)

      # Show or hide the layer
      MaplibreX.Components.GeoJSONLayer.hide("layer-id")

      # Set or remove feature state
      MaplibreX.Components.GeoJSONLayer.set_feature_state("layer-id", "V-21", %{selected: true})
      MaplibreX.Components.GeoJSONLayer.remove_feature_state("layer-id", ids: ["V-21"], key: "selected")

      # Light one feature from outside the map, and take it off
      MaplibreX.Components.GeoJSONLayer.hover("layer-id", "V-21")
      MaplibreX.Components.GeoJSONLayer.unhover("layer-id")

      # Ask for the points of a cluster, answered with layer:cluster_leaves_loaded
      MaplibreX.Components.GeoJSONLayer.cluster_leaves("layer-id", 101, limit: 50)

  Each one dispatches a DOM event to the layer's element, which its hook
  handles: `maplibrex:layer_set_paint_property`,
  `maplibrex:layer_set_layout_property`, `maplibrex:layer_set_filter`,
  `maplibrex:layer_set_data`, `maplibrex:layer_set_feature_state`,
  `maplibrex:layer_remove_feature_state`, `maplibrex:layer_hover`,
  `maplibrex:layer_unhover` or `maplibrex:layer_cluster_leaves`, with the
  payload of the server command of the same name below as its `detail`.
  Your own JavaScript can dispatch them too.

  From the server, push the same commands with `Phoenix.LiveView.push_event/3`:
  `layer:set_paint_property` (`layer_id`, `property`, `value`),
  `layer:set_layout_property` (the same), `layer:set_filter` (`layer_id`,
  `filter`), `layer:set_data` (`layer_id`, `data`),
  `layer:set_feature_state` (`layer_id`, `states`),
  `layer:remove_feature_state` (`layer_id`, `ids`, `key`), `layer:hover`
  (`layer_id`, `feature_id`), `layer:unhover` (`layer_id`) and
  `layer:cluster_leaves` (`layer_id`, `cluster_id`, `limit`, `offset`,
  `ref`), which the layer answers with an event (see "Clusters" in the
  module docs). One more is
  pushed from the server only: `layer:update_data` (`layer_id`, `add`,
  `update`, `remove`), for part of the data (see "Updating part of the
  data").

  What a command sets, from either side, is kept on top of the rendered
  attributes, so it survives style changes and re-renders that leave that
  property alone; a re-render that changes the same property, or a later
  command, wins. A `nil` value resets the property to its default. Feature
  state follows the same rule, key by key (see "Feature state" in the
  module docs).
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :data, :any, required: true
  attr :type, :string, required: true
  attr :paint, :map, default: %{}
  attr :layout, :map, default: %{}
  attr :filter, :any, default: nil
  attr :min_zoom, :integer, default: nil
  attr :max_zoom, :integer, default: nil
  attr :before_id, :string, default: nil
  attr :source_layer, :string, default: nil
  attr :cluster, :boolean, default: false
  attr :cluster_max_zoom, :integer, default: 14
  attr :cluster_radius, :integer, default: 50
  attr :cluster_properties, :map, default: nil
  attr :generate_id, :boolean, default: false
  attr :promote_id, :string, default: nil
  attr :rest, :global
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  attr :cursor, :string,
    default: nil,
    doc: "a CSS cursor to show over the features, such as `\"pointer\"`"

  attr :transition, :integer,
    default: nil,
    doc:
      "how long a point feature with an id takes to move to a new position, in milliseconds; nil or 0 jumps"

  attr :transition_heading, :string,
    default: nil,
    doc:
      "the name of the property holding a point's heading, which turns the short way during a move"

  attr :transition_max_distance, :any,
    default: nil,
    doc: "the longest move, in metres on the ground: a longer one jumps; nil for no limit"

  attr :feature_state, :map,
    default: nil,
    doc: "a map of feature id => map of state, which paint properties read with `feature-state`"

  attr :hit_width, :any,
    default: nil,
    doc:
      "a number of pixels: the layer answers the pointer within that many pixels of what it draws"

  attr :hover, :boolean,
    default: false,
    doc: "whether the feature under the pointer has the feature state `hover`, set in the browser"

  attr :cluster_expand_on_click, :boolean,
    default: false,
    doc: "whether a click on a cluster moves the camera to where it breaks apart, in the browser"

  attr :label_points, :boolean,
    default: false,
    doc:
      "whether the layer keeps a source of points, `\"<id>-labels\"`, one inside each polygon, for labels"

  # Not `:cluster`: Phoenix takes no slot with the name of an attribute, and `cluster` is one.
  slot :cluster_marker,
    doc:
      "HTML drawn for each cluster, a template filled in the browser from the cluster's properties; needs `cluster`"

  def geojson_layer(assigns) do
    # Validate layer type
    unless assigns.type in @valid_types do
      raise ArgumentError,
            "Invalid layer type: #{assigns.type}. Must be one of: #{Enum.join(@valid_types, ", ")}"
    end

    feature_state!(assigns)
    cluster_marker!(assigns)

    # Build source configuration; the data has an attribute of its own
    source_config =
      %{
        type: "geojson",
        generateId: assigns.generate_id
      }
      |> maybe_put(:promoteId, promote_id!(assigns))
      |> maybe_put(:cluster, assigns.cluster)
      |> maybe_put(:clusterMaxZoom, assigns.cluster && assigns.cluster_max_zoom)
      |> maybe_put(:clusterRadius, assigns.cluster && assigns.cluster_radius)
      |> maybe_put(:clusterProperties, assigns.cluster_properties)

    # Build layer configuration
    layer_config =
      %{
        id: assigns.id,
        type: assigns.type,
        source: "#{assigns.id}-source",
        paint: assigns.paint,
        layout: assigns.layout
      }
      |> maybe_put(:filter, assigns.filter)
      |> maybe_put(:minzoom, assigns.min_zoom)
      |> maybe_put(:maxzoom, assigns.max_zoom)
      |> maybe_put(:"source-layer", assigns.source_layer)

    # Build complete configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        source: source_config,
        layer: layer_config,
        beforeId: assigns.before_id
      }
      |> maybe_put(:transition, transition!(assigns))
      |> maybe_put(:transitionHeading, transition_heading!(assigns))
      |> maybe_put(:transitionMaxDistance, transition_max_distance!(assigns))
      |> maybe_put(:clusterExpandOnClick, cluster_expand_on_click!(assigns))
      |> maybe_put(:labelPoints, label_points!(assigns))

    config =
      config
      |> Events.put(assigns, @events)
      |> Cursor.put(assigns, :geojson_layer)
      |> Hover.put(assigns, :geojson_layer)
      |> HitWidth.put(assigns, :geojson_layer)

    assigns = assign(assigns, :config, Jason.encode!(config))

    # `data-geojson` is an expression of `@data` alone: LiveView evaluates it,
    # and sends it to the browser, only when `data` changes (#47). So is
    # `data-feature-state` of `@feature_state` (#170); nil renders none. The
    # `:cluster_marker` slot is rendered once, as HTML text, in
    # `data-cluster-template` (#194): the hook parses it into an inert
    # `<template>` and copies it for each cluster. Not a `<template>` element
    # of the page: LiveView's patches do not reach a template's content.
    ~H"""
    <div
      id={@id}
      phx-hook="GeoJSONLayerHook"
      data-config={@config}
      data-geojson={encode_data!(@data)}
      data-feature-state={@feature_state && Jason.encode!(@feature_state)}
      data-cluster-template={@cluster_marker != [] && html_text(render_slot(@cluster_marker))}
      style="display: none;"
      {@rest}
    />
    """
  end

  # What a slot rendered, as HTML text.
  defp html_text(rendered), do: rendered |> Phoenix.HTML.Safe.to_iodata() |> IO.iodata_to_binary()

  defp cluster_marker!(%{cluster_marker: [_ | _], cluster: cluster} = assigns)
       when cluster != true do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: the cluster_marker slot needs cluster={true}: ) <>
            "only a clustered layer has clusters to draw, got: cluster=#{inspect(cluster)}"
  end

  defp cluster_marker!(_assigns), do: :ok

  # The data as JSON (see "Data" in the moduledoc): a map; a URL, as a JSON
  # string, which the browser fetches (#102); or JSON text, decoded first so
  # that invalid JSON raises here rather than in the browser.
  defp encode_data!(data) when is_map(data), do: Jason.encode!(data)

  defp encode_data!(data) when is_binary(data) do
    if url?(data), do: Jason.encode!(data), else: decode_json!(data)
  end

  defp encode_data!(data), do: raise_invalid_data!(data)

  # An http or https URL with a host, or a path from the root of the site,
  # as `~p` gives. JSON text cannot start like either.
  defp url?(text) do
    case URI.new(text) do
      {:ok, %URI{scheme: scheme, host: host}} when scheme in ["http", "https"] ->
        host not in [nil, ""]

      {:ok, %URI{scheme: nil}} ->
        String.starts_with?(text, "/")

      _ ->
        false
    end
  end

  # Text that starts with `{` is meant as a GeoJSON document, and keeps the
  # decoder's error; any other string that is not JSON is not data at all.
  defp decode_json!(text) do
    case Jason.decode(text) do
      {:ok, value} ->
        Jason.encode!(value)

      {:error, error} ->
        if String.starts_with?(String.trim_leading(text), "{"),
          do: raise(error),
          else: raise_invalid_data!(text)
    end
  end

  defp raise_invalid_data!(data) do
    raise ArgumentError,
          "data must be a GeoJSON map or JSON string, or a URL: an http:// or https:// URL, " <>
            "or a path that starts with /, got: #{inspect(data, limit: 5, printable_limit: 100)}"
  end

  # The property MapLibre takes each feature's id from (#108): a property
  # name, or nil. `generate_id` gives the features ids of its own, so the
  # two exclude each other.
  defp promote_id!(%{promote_id: nil}), do: nil

  defp promote_id!(%{promote_id: name, generate_id: true} = assigns) when is_binary(name) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: promote_id and generate_id exclude each other: ) <>
            "promote_id takes each feature's id from a property, generate_id numbers the " <>
            "features in order; give one of them, got: promote_id=#{inspect(name)} " <>
            "and generate_id={true}"
  end

  defp promote_id!(%{promote_id: name}) when is_binary(name) and name != "", do: name

  defp promote_id!(%{promote_id: other} = assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: promote_id must be the name of a feature ) <>
            "property, a non-empty string, got: #{inspect(other)}"
  end

  # `feature_state` (#170): a map of feature id, a string or an integer, to a
  # map of state, keyed by atoms or strings; nil for none. `generate_id`
  # numbers the features in the order of the data, so an id does not stay
  # with its feature: the two exclude each other.
  defp feature_state!(%{feature_state: nil}), do: nil

  defp feature_state!(%{generate_id: true} = assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: feature_state needs ids that stay with their features, ) <>
            "and generate_id numbers the features in the order of the data, so that an id passes to " <>
            ~s(another feature when one before it comes or goes: give the features ids of their own, an "id" ) <>
            "or a property named by promote_id, instead of generate_id={true}"
  end

  defp feature_state!(%{feature_state: states} = assigns),
    do: FeatureState.check!("geojson_layer", assigns.id, states)

  # `transition` (#138): how long a point's move takes, in milliseconds, a
  # non-negative integer; nil for none. `attr` checks the type of a literal
  # only.
  defp transition!(%{transition: nil}), do: nil
  defp transition!(%{transition: ms}) when is_integer(ms) and ms >= 0, do: ms

  defp transition!(assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: transition must be a non-negative integer of milliseconds, ) <>
            "or nil, got: #{inspect(assigns.transition)}"
  end

  # `transition_heading` (#138): the property that holds a point's heading,
  # a non-empty string; nil for none.
  defp transition_heading!(%{transition_heading: nil}), do: nil

  defp transition_heading!(%{transition_heading: name}) when is_binary(name) and name != "",
    do: name

  defp transition_heading!(assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: transition_heading must be the name of a feature ) <>
            "property, a non-empty string, or nil, got: #{inspect(assigns.transition_heading)}"
  end

  # `transition_max_distance` (#138): the longest move, in metres on the
  # ground, a positive number; nil for no limit.
  defp transition_max_distance!(%{transition_max_distance: nil}), do: nil

  defp transition_max_distance!(%{transition_max_distance: metres})
       when is_number(metres) and metres > 0,
       do: metres

  defp transition_max_distance!(assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: transition_max_distance must be a positive number of metres, ) <>
            "or nil, got: #{inspect(assigns.transition_max_distance)}"
  end

  # `cluster_expand_on_click` (#178): true for a clustered layer; false for
  # none, which leaves the config as 0.6.3 rendered it.
  defp cluster_expand_on_click!(%{cluster_expand_on_click: expand}) when expand in [false, nil],
    do: nil

  defp cluster_expand_on_click!(%{cluster_expand_on_click: true, cluster: true}), do: true

  defp cluster_expand_on_click!(%{cluster_expand_on_click: true} = assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: cluster_expand_on_click needs cluster={true}: ) <>
            "only a clustered layer has clusters to expand, got: cluster=#{inspect(assigns.cluster)}"
  end

  defp cluster_expand_on_click!(assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: cluster_expand_on_click must be true or false, ) <>
            "got: #{inspect(assigns.cluster_expand_on_click)}"
  end

  defp label_points!(%{label_points: label_points}) when label_points in [false, nil], do: nil
  defp label_points!(%{label_points: true}), do: true

  defp label_points!(assigns) do
    raise ArgumentError,
          ~s(<.geojson_layer id="#{assigns.id}">: label_points must be true or false, ) <>
            "got: #{inspect(assigns.label_points)}"
  end

  # Private helper to conditionally add keys to a map
  defp maybe_put(map, _key, nil), do: map
  defp maybe_put(map, _key, false), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)

  @doc """
  Sets a paint property on a layer, in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.GeoJSONLayer.set_paint_property("layer-id", "fill-color", "#ff0000")}>
        Change Color
      </button>
  """
  @spec set_paint_property(String.t(), String.t(), term()) :: JS.t()
  def set_paint_property(layer_id, property, value) do
    command(layer_id, "set_paint_property", %{property: property, value: value})
  end

  @doc """
  Sets a layout property on a layer, in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.GeoJSONLayer.set_layout_property("layer-id", "visibility", "none")}>
        Hide Layer
      </button>
  """
  @spec set_layout_property(String.t(), String.t(), term()) :: JS.t()
  def set_layout_property(layer_id, property, value) do
    command(layer_id, "set_layout_property", %{property: property, value: value})
  end

  @doc """
  Sets a filter on a layer, in the browser; `nil` removes it.

  ## Examples

      <button phx-click={MaplibreX.Components.GeoJSONLayer.set_filter("layer-id", ["==", ["get", "type"], "park"])}>
        Show Parks Only
      </button>
  """
  @spec set_filter(String.t(), term()) :: JS.t()
  def set_filter(layer_id, filter) do
    command(layer_id, "set_filter", %{filter: filter})
  end

  @doc """
  Replaces the source data for a layer, in the browser.

  The data goes into the page with the command (in the `phx-click`
  attribute, say), so keep it small; for large or changing data, update
  the `data` assign instead.

  ## Examples

      <button phx-click={MaplibreX.Components.GeoJSONLayer.set_data("layer-id", @new_data)}>
        Update Data
      </button>
  """
  @spec set_data(String.t(), map()) :: JS.t()
  def set_data(layer_id, data) do
    command(layer_id, "set_data", %{data: data})
  end

  @doc """
  Shows a layer by setting visibility to "visible", in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.GeoJSONLayer.show("layer-id")}>
        Show Layer
      </button>
  """
  @spec show(String.t()) :: JS.t()
  def show(layer_id) do
    set_layout_property(layer_id, "visibility", "visible")
  end

  @doc """
  Hides a layer by setting visibility to "none", in the browser.

  ## Examples

      <button phx-click={MaplibreX.Components.GeoJSONLayer.hide("layer-id")}>
        Hide Layer
      </button>
  """
  @spec hide(String.t()) :: JS.t()
  def hide(layer_id) do
    set_layout_property(layer_id, "visibility", "none")
  end

  @doc """
  Asks for the points of the cluster `cluster_id` of a clustered layer, in
  the browser; the layer answers with the event
  `layer:cluster_leaves_loaded`, pushed to the LiveView whatever the
  layer's `events` say (see "Clusters" in the module docs). It does what
  the server push `layer:cluster_leaves` does.

  Options:

  * `limit` - How many points, a positive integer. Defaults to `10`.
    Nothing caps it: the answer carries that many features over the
    socket
  * `offset` - How many points to skip first, for pages of a large
    cluster, a non-negative integer. Defaults to `0`
  * `ref` - Any value, given back as `"ref"` in the answer, to tell
    which request it answers

  A cluster id that is not a non-negative integer, and any other option or
  value, raise an `ArgumentError`.

  ## Examples

      <button phx-click={MaplibreX.Components.GeoJSONLayer.cluster_leaves("places", 101, limit: 50)}>
        List the places
      </button>
  """
  @spec cluster_leaves(String.t(), non_neg_integer(), keyword()) :: JS.t()
  def cluster_leaves(layer_id, cluster_id, options \\ [])

  def cluster_leaves(layer_id, cluster_id, options)
      when is_integer(cluster_id) and cluster_id >= 0 and is_list(options) do
    payload = Enum.reduce(options, %{cluster_id: cluster_id}, &leaves_option!/2)
    command(layer_id, "cluster_leaves", payload)
  end

  def cluster_leaves(_layer_id, cluster_id, options) do
    raise ArgumentError,
          "cluster_leaves/3 takes the id of a cluster, a non-negative integer, and a keyword " <>
            "list of options, got: #{inspect(cluster_id)} and #{inspect(options)}"
  end

  defp leaves_option!({:limit, limit}, payload) when is_integer(limit) and limit > 0,
    do: Map.put(payload, :limit, limit)

  defp leaves_option!({:offset, offset}, payload) when is_integer(offset) and offset >= 0,
    do: Map.put(payload, :offset, offset)

  defp leaves_option!({:ref, ref}, payload), do: Map.put(payload, :ref, ref)

  defp leaves_option!(option, _payload) do
    raise ArgumentError,
          "cluster_leaves/3 takes limit: a positive integer, offset: a non-negative integer, " <>
            "and ref: any value, got: #{inspect(option)}"
  end

  # The DOM event the layer's hook takes for `name`, dispatched to its
  # element with the payload of the `layer:<name>` server command (#22).
  defp command(layer_id, name, payload) do
    JS.dispatch("maplibrex:layer_#{name}",
      to: "##{layer_id}",
      detail: Map.put(payload, :layer_id, layer_id)
    )
  end
end
