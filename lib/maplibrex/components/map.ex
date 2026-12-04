defmodule MaplibreX.Components.Map do
  @moduledoc """
  Map component for rendering MapLibre GL JS maps in Phoenix LiveView.

  ## Examples

  Basic map:

      <.map
        id="my-map"
        center={[-74.5, 40]}
        zoom={9}
        style="https://demotiles.maplibre.org/style.json"
        class="h-96"
      />

  Map with all options:

      <.map
        id="detailed-map"
        center={[-74.5, 40]}
        zoom={9}
        style="https://demotiles.maplibre.org/style.json"
        min_zoom={5}
        max_zoom={15}
        bearing={0}
        pitch={0}
        interactive={true}
        attribution_control={true}
        class="h-screen w-full"
      />

  Map with event handling. The map pushes only the events its `events`
  attribute names, so the LiveView needs a clause for those only:

      def render(assigns) do
        ~H\"\"\"
        <.map
          id="interactive-map"
          center={@center}
          zoom={@zoom}
          style={@map_style}
          events={["map:clicked", "map:moved"]}
          class="h-96"
        />
        \"\"\"
      end

      def handle_event("map:clicked", %{"lngLat" => lngLat}, socket) do
        IO.inspect(lngLat, label: "Map clicked at")
        {:noreply, socket}
      end

      def handle_event("map:moved", %{"center" => center, "zoom" => zoom}, socket) do
        {:noreply, assign(socket, center: center, zoom: zoom)}
      end

  `events={:all}` pushes every event the map emits; a LiveView that uses
  it needs a clause for each of them.

  ## Nesting components

  Components can be nested in the map. They behave exactly as they do when
  rendered right after it:

      <.map id="my-map" center={@center} zoom={@zoom} class="h-96">
        <.vector_tile_source id="places" map_id="my-map" url={@tiles_url} />
        <.circle_layer
          :if={@show_places}
          id="places-points"
          map_id="my-map"
          source_id="places"
          source_layer="place"
          paint={@places_paint}
        />
        <.marker :for={pin <- @pins} id={pin.id} map_id="my-map" lng_lat={pin.coords} />
      </.map>

  Every nested component still names its map with `map_id`.

  The slot is rendered right after the map element, as its sibling, not
  inside it. The map element is `phx-update="ignore"`, because MapLibre owns
  its DOM, so LiveView never patches anything inside it; next to it, nested
  components follow their assigns and mount and unmount with `:if` and `:for`
  like any other component.

  Visible slot content is therefore laid out after the map, not on top of it,
  and is not part of the map in fullscreen. To show your own content on the
  map, use the `control`, `control_button` and `control_group` components:
  MapLibre places them in its control corners, inside the map. Or position it
  yourself in a wrapper of your own (give the wrapper's id to
  `fullscreen_control` as `container_id` to take it into fullscreen):

      <div class="relative">
        <.map id="my-map" class="h-96" />
        <div class="absolute bottom-8 left-2 rounded bg-white p-2 shadow">Legend</div>
      </div>

  ## Opening flight

  A map given `fly` opens far out and, once its first render is complete
  (MapLibre's first `idle` event), flies to its camera, the opening known
  from Google Earth. It is off by default:

      <.map id="map" center={[-9.14, 38.72]} zoom={11} fly />

  `fly` is `true`, or a map of these options, each optional, with atom or
  string keys (`nil` counts as not given, an unknown key raises):

    * `from` - the camera the flight starts from: `center`
      (`[longitude, latitude]`), `zoom`, `bearing` and `pitch`. Any of them
      not given takes its default: `[80, -20]`, a point over the Indian Ocean
      from which Africa and South Asia are in view, zoom `0.8`, bearing and
      pitch `0`
    * `duration` - how long the flight takes, in milliseconds. Defaults to
      `2800` when `speed` is not given
    * `speed` - MapLibre's flight speed instead, `1.2` unless given: the
      flight then takes as long as its length needs at that speed. MapLibre
      ignores the speed when a duration is given, so `duration` and `speed`
      together raise an `ArgumentError`
    * `curve` - MapLibre's flight curve, `1.42` unless given: how far the map
      zooms out on the way. Goes with either `duration` or `speed`

  For example:

      <.map
        id="map"
        center={[-9.14, 38.72]}
        zoom={11}
        fly={%{from: %{center: [80, -20], zoom: 0.8}, duration: 2800}}
      />

  The flight lands where the map would have opened without `fly`: on its
  `center`, `zoom`, `bearing` and `pitch`, or the configured `default_center`
  and `default_zoom` when it has no `center` or `zoom`, or on its `bounds`,
  fitted as the map opens on them. The starting camera is kept within
  `min_zoom`, `max_zoom`, `min_pitch`, `max_pitch` and `max_bounds`. A map
  that has no camera of its own and none configured (`default_center: nil`
  and `default_zoom: nil`) opens at the camera of its style and does not fly.
  The flight pushes no event of its own: like any move, it ends with one
  `map:moved` where the map lands.

  The flight runs once, when the map mounts, and gives way to everything
  else:

    * When the user's system asks for reduced motion
      (`prefers-reduced-motion: reduce`), the map opens at its camera and
      does not fly. The opening flight is never essential: the camera
      commands, `fly_to/4` and `fit_bounds/3`, give way to reduced motion
      too, unless the application marks them `essential: true`.
    * The user moving the map, or a camera command (`fly_to/4`, `jump_to/4`,
      `fit_bounds/3`, `zoom_in/1`, `zoom_out/1`, `reset_north/1`, or one
      pushed from the server), stops the flight, or keeps it from starting,
      and the map stays where they put it. It does not resume.
    * A `center`, `zoom`, `bearing`, `pitch` or `bounds` the LiveView changes
      before or during the flight wins: the flight is abandoned, and the map
      goes at once where it would be without `fly`, with the new value. A
      re-render that changes another attribute, or that renders back the
      camera the map reported in `map:moved`, leaves the flight alone, and so
      does a style change. A value that differs from the one before only by
      float noise, or by the rounding of `map:moved`, is not a change: a map
      replaced by one with the same `id` and `fly` keeps its flight when the
      LiveView renders it the camera the old map reported.
    * `fly` is read when the map mounts only: changing it, adding it or
      removing it later does nothing.

  The flight looks best on a globe. Give the map `projection="globe"` (see
  "Projection"): the globe is in place before the flight starts, with any
  style:

      <.map id="map" center={[-9.14, 38.72]} zoom={11} projection="globe" fly />

  With `curtain` (see "Loading curtain"), the flight starts once the curtain
  is gone, so that the visitor sees it from its start.

  ## Projection

  Without `projection`, the style decides the projection: the one it
  declares in its own `projection`, or mercator, the flat map. With it, the
  map is drawn in that projection, whatever its style declares (MapLibre GL
  JS 5 and later):

      <.map id="map" center={[-9.14, 38.72]} zoom={2} projection="globe" />

  `projection` is the name of one of MapLibre's projections, as a string or
  an atom: `"mercator"`; `"globe"`, which draws the Earth as a sphere when
  zoomed out and turns into mercator as the map zooms in, between zoom 11
  and 12; `"vertical-perspective"`, the sphere at every zoom. Names are not
  checked here, so that a projection a later MapLibre adds works as well:
  MapLibre logs a warning for a name it does not know and draws mercator.
  For anything beyond a name, `projection` is a map, passed to MapLibre as
  its projection specification, such as a globe that turns flat at other
  zoom levels:

      projection={%{type: ["interpolate", ["linear"], ["zoom"], 4, "vertical-perspective", 6, "mercator"]}}

  The map sets its projection once its style has loaded, and again on every
  new style, whether it comes from a new `style`, `set_style/2` or a pushed
  `map:set_style`: each style brings its own projection, or none. A new
  `projection` after mount applies at once, or once the style that is
  loading has loaded. Without `projection` again, the map goes back to the
  projection its current style declares, or mercator.

  On a globe the camera follows the assigns as on a flat map: a new
  `center` keeps the map's zoom, and a new `min_zoom` or `max_zoom` zooms a
  map outside the new range into it at once. MapLibre's globe alone changes
  the zoom with the latitude of a new centre, to keep the planet's apparent
  size (a centre moved from Madrid to Nairobi at zoom 11 would land at
  11.39), and keeps a zoom past a new limit until the map next moves. The
  pushed `map:fly_to` and `map:jump_to` events reach MapLibre as they are:
  one without a `zoom` gets the zoom MapLibre's globe works out.

  3D terrain is drawn on a globe too, with one limit of MapLibre 5 and 6:
  while the globe is drawn as a sphere, MapLibre logs once "terrain is not
  fully supported on vertical perspective projection" and, when the map has
  moved, does not bring the centre of the map onto the terrain's surface,
  as it does on a flat map.

  ## Loading curtain

  While a map draws for the first time, its tiles arrive and are redrawn at
  one level of detail after another. A map given `curtain` hides that: an
  opaque cover with a loader stands over the map until its first render is
  complete (MapLibre's first `idle` event), then fades out. It is off by
  default:

      <.map id="map" center={[-9.14, 38.72]} zoom={11} curtain />

  The curtain is rendered inside the map element, so it is there from the
  first paint, before any JavaScript runs; the map element keeps its `id`,
  its hook and its class, and MapLibre draws the map behind the curtain.
  While the curtain covers the map, the map element has `aria-busy="true"`,
  and the curtain is a `role="status"` with a text for assistive technology,
  "Loading map". Once the map has rendered, `aria-busy` goes, the curtain at
  once stops taking focus and pointer events (it becomes `inert`) and fades
  out, and it is then hidden (`hidden`).

  `curtain` is `true`, or a map of these options, each optional, with atom
  or string keys (`nil` counts as not given, an unknown key raises):

    * `timeout` - the longest the curtain covers the map, in milliseconds,
      `8000` unless given. A map whose first render has not completed by
      then (a tile server that does not answer, a network that is gone) is
      shown as it is
    * `label` - the status text for assistive technology, `"Loading map"`
      unless given

  For example:

      <.map id="map" curtain={%{timeout: 5000, label: "Cargando el mapa"}} />

  The curtain also lifts at once when the map's style cannot be loaded, or
  MapLibre cannot create the map: such a map does not render, and the
  curtain would only hide that. An error about a tile or a source leaves it
  in place: the map still renders.

  ### Your own loader

  The `loader` slot replaces the built-in loader, a turning ring, with
  markup of your own. The label is still there for assistive technology, so
  mark your loader `aria-hidden="true"` unless it says something the label
  does not:

      <.map id="map" curtain>
        <:loader>
          <img src="/images/logo.svg" alt="" aria-hidden="true" class="size-12 motion-safe:animate-pulse" />
        </:loader>
      </.map>

  Without `curtain`, the slot is ignored. Components for the map still go in
  the default slot, which is rendered after the map element as always.

  ### Styles

  The curtain's styles are in the library's stylesheet, `maplibrex.css`
  (see the README). Restyle the curtain with these CSS custom properties,
  set on `:root`, on a wrapper or on the map element; the stylesheet never
  sets them, so no `!important` is needed:

    * `--maplibrex-curtain-background` - the curtain's background, `Canvas`
      unless set: the background of a page in the color scheme the page
      uses (its CSS `color-scheme`), white on a light page and near black
      on a dark one, which follows a theme toggle that sets `color-scheme`.
      A page that is dark without declaring `color-scheme` gets a white
      curtain: set this property for it
    * `--maplibrex-loader-color` - the colour of the built-in loader,
      `#3498db` unless set
    * `--maplibrex-curtain-fade` - how long the curtain fades out, `300ms`
      unless set; `0s` for no fade

  For example, for a dark basemap on a light page:

  ```css
  #map {
    --maplibrex-curtain-background: #050810;
    --maplibrex-loader-color: #f8fafc;
  }
  ```

  With `prefers-reduced-motion: reduce`, the curtain does not fade and the
  built-in loader does not turn: the curtain covers the map, then
  disappears. For other changes, the curtain is `.maplibrex-curtain`, the
  built-in loader `.maplibrex-loader` and the label
  `.maplibrex-curtain-label`; while it fades out, the curtain is
  `.maplibrex-curtain[inert]`, and once gone `.maplibrex-curtain[hidden]`.
  The stylesheet stacks it above MapLibre's controls, which it covers too.

  A page without the library's stylesheet has no cover: the curtain is then
  an unstyled element at the top of the map element, under MapLibre's
  canvas, and its label shows as plain text until the map draws over it.
  It is hidden once the map has rendered, as always: `hidden` needs no
  stylesheet.

  ### With `fly` and `projection`

  With `fly`, the flight starts once the curtain is gone, so that the
  visitor sees it from its start. When the timeout lifts the curtain before
  the map's first render, the flight still waits for that render, as it
  does without a curtain. With `projection`, the map is already drawn in
  its projection when the curtain lifts.

  ### Once, at mount

  The curtain is for the map's first render. `curtain` is read when the map
  mounts only, like `fly`: adding, changing or removing it later does
  nothing, and the curtain never comes back, on a new style or for anything
  else. A map removed before its curtain is gone leaves no timer or listener
  behind. The curtain pushes no event of its own: `map:loaded` and the
  others are pushed when they would be without it.

  ## Following a marker

  A map given `follow`, the id of a `<.marker>` on it, keeps that marker at
  its centre as it moves, until the user takes the map back. With a marker
  that has `transition` (see "Moving over a time" in
  `MaplibreX.Components.Marker`), the camera moves with it on every frame,
  so that the map travels with the vehicle instead of jumping from one
  report to the next:

      <.map id="map" follow={@followed && "vehicle-\#{@followed}"} events={["map:follow_ended"]}>
        <.marker
          :for={v <- @vehicles}
          id={"vehicle-\#{v.id}"}
          map_id="map"
          lng_lat={v.lng_lat}
          transition={5_000}
        />
      </.map>

      def handle_event("map:follow_ended", _params, socket) do
        {:noreply, assign(socket, :followed, nil)}
      end

  * When following starts, the camera glides onto the marker over half a
    second, or jumps to it when the marker is off screen or the map has not
    loaded yet. The zoom, bearing and pitch stay as they are.
  * The user zooming (the mouse wheel, a pinch, a double-click, the zoom
    keys or buttons), rotating or tilting the map keeps following: the
    marker stays at the centre while they do, so a zoom is about the marker.
    The camera holds still while a finger is on the map, and for half a
    second after a tap, in case a second tap or a drag follows to zoom: a
    zoom puts the marker back at the centre at once, and the camera glides
    back onto it afterwards.
  * The user dragging the map, with the mouse or one finger, panning it with
    the arrow keys, zooming to a box (shift and drag), or the geolocate
    control moving it takes the map back: following ends, and the map
    pushes `map:follow_ended` with
    `%{"mapId" => id, "markerId" => marker_id, "reason" => "user"}`.
  * The LiveView moving the centre ends following too, with
    `"reason" => "command"`: a new `center` or `bounds`, or a camera command
    with a centre or bounds: `fly_to/4` or `jump_to/4` with a `center`,
    `fit_bounds/3`, or the same pushed from the server. A new `zoom`,
    `bearing` or `pitch`, and the commands that only zoom or turn the map,
    keep following. A new `follow` in the same render as a new `center`
    wins: the map then follows the marker.
  * Once following has ended, the map follows again only when `follow`
    changes. Render `nil` when `map:follow_ended` arrives, as above, and the
    marker's id again to follow it. A map that does not ask for
    `map:follow_ended` is not told, and rendering the same `follow` again
    then does nothing.
  * A new `follow` moves the camera to that marker, and `nil` stops
    following where the camera is. Neither pushes `map:follow_ended`.
  * A marker that is not on the map yet is followed as soon as it is. A
    marker that leaves the map (removed, or given another `map_id`) leaves
    the camera where it is, and is followed again if a marker with that id
    comes back. While the user drags the followed marker itself, the camera
    stays still, and centres the marker where it is dropped.
  * For visitors who ask for less motion (`prefers-reduced-motion: reduce`),
    markers jump, and the camera jumps with them.
  * With `fly`, the opening flight gives way to following, as it does to a
    camera command.
  * While the camera follows a marker that keeps moving, the map pushes
    `map:moved` when the camera stops, as after any move.

  While it follows a marker, the map keeps the centre of every camera
  change on it through MapLibre's camera update function
  (`transformCameraUpdate`). One your own JavaScript set on the map is
  kept: it runs first, and is the map's again when following stops. A
  camera move your own JavaScript makes keeps the marker at the centre too:
  render `follow={nil}` to move the map elsewhere.

  The [Tracking a fleet](fleet-tracking.md) guide has a complete LiveView
  that follows the vehicle the user clicks.

  ## Following a feature of a layer

  `follow` also takes a tuple of the id of a `<.geojson_layer>` on the map
  and the id of one of its Point features. The map then keeps that feature
  at its centre by every rule of following a marker above: the camera moves
  on every frame of a move with `transition`, the user's zoom, rotation and
  tilt keep following, a drag ends it, the camera glides onto the feature
  or jumps to it. A layer suits a fleet of hundreds of vehicles, where
  markers would be too many:

      <.map id="map" follow={@followed && {"fleet", @followed}} events={["map:follow_ended"]}>
        <.geojson_layer
          id="fleet"
          map_id="map"
          type="circle"
          data={@fleet}
          promote_id="vehicle_id"
          transition={5_000}
        />
      </.map>

      def handle_event("map:follow_ended", _params, socket) do
        {:noreply, assign(socket, :followed, nil)}
      end

  * The feature's id is its id in the layer's data: its `"id"`, or the
    property `promote_id` names. It is a string or an integer, compared as
    the data has it: `21` and `"21"` are different ids.
  * The camera keeps the point at the centre where the map draws it. The
    layer gives MapLibre each frame of a move as new data, which MapLibre
    draws once it has worked it out, a moment later; the camera moves onto
    each frame as MapLibre draws it. Measured in Chromium with maplibre-gl
    6.20.0 and 5.24.1, 100 and 1,000 points moving, at zoom 14 and 16, the
    point stayed within a few hundredths of a pixel of the centre in 95% of
    frames. In under 1% of frames the camera can be a step off the drawn
    point, a step being how far the point moves between two changes the
    layer gives MapLibre. At zoom 16 a pixel is about 1.2 m at the equator,
    and at 60 changes a second a point at 150 m/s moves 2.5 m a change,
    about 2 pixels, and a vehicle at 30 m/s (108 km/h) 0.5 m, under half a
    pixel; a large layer, which changes less often, takes larger steps.
  * When following ends, the map pushes `map:follow_ended` with
    `%{"mapId" => id, "layerId" => layer_id, "featureId" => feature_id, "reason" => reason}`,
    for the same reasons as for a marker. `"featureId"` is the id as
    `follow` gives it.
  * A feature that is not in the layer's data yet is followed once the map
    draws it, as a marker that is not on the map yet. A feature that leaves
    the data, and a layer that is removed, leave the camera where it is,
    and the feature is followed again when it comes back. A feature that is
    not a Point is not followed until it is one, and the browser console
    says so.
  * In a clustered layer (`cluster`), the camera follows the point's own
    position, also while the map draws it inside a cluster.
  * Only a `<.geojson_layer>` whose features have ids of their own can be
    followed. With `generate_id`, whose ids follow the order of the data,
    with data given as a URL, which the browser fetches, and for the other
    layer components (`<.circle_layer>` and the rest), whose features the
    browser does not hold, nothing is followed: the camera stays where it
    is, as for a marker that is not on the map, and the browser console
    says why, once for each feature followed. A feature or a layer that is
    not there yet may come, and nothing is said of it.
  * A new `follow` moves the camera to the marker or the feature it names,
    from a marker to a feature or back, to another feature or to a feature
    of another layer, gliding or jumping as when following starts. `nil`
    stops following.

  ## Errors

  The map pushes `map:error` when MapLibre reports an error, with these
  params:

    * `"mapId"` - the map's id
    * `"type"` - `"error"`
    * `"error"` - the message of the error, `"Unknown error"` when it has
      none
    * `"sourceId"` - the id of the source the error belongs to: its TileJSON
      or its data could not be loaded, or one of its tiles. An error of the
      style itself, such as its style document or its sprite failing to
      load, has none
    * `"status"` - for a request that failed, the HTTP status of the
      response, or `0` when no response came (the network failed, or the
      browser refused the response, as it does without the CORS headers)
    * `"url"` - for a request that failed, the URL requested
    * `"tile"` - for a tile that could not be loaded, its coordinates, as
      `%{"z" => z, "x" => x, "y" => y}`

  `"mapId"`, `"type"` and `"error"` are always there. Each of the others is
  there only when MapLibre gives it, never as `nil`, so a clause can match
  on it to tell a map that could not load from one tile that failed:

      def handle_event("map:error", params, socket) do
        case params do
          %{"tile" => _tile} ->
            # One tile failed; the map shows the rest.
            {:noreply, socket}

          %{"sourceId" => source_id} ->
            {:noreply, put_flash(socket, :error, "Could not load the map data " <> source_id)}

          %{"status" => _status} ->
            # A request of the style itself, its style document or its sprite
            {:noreply, put_flash(socket, :error, "Could not load the map")}

          _ ->
            {:noreply, socket}
        end
      end

  The URL is the one MapLibre requested, query string included: an access
  token your application puts in its style or tile URLs, such as the key of
  a tile provider, is in `"url"`, as it is in the message of the error.
  Both arrive in the LiveView in the event's params, which Phoenix logs at
  the `:debug` level unless the LiveView's `:log` option says otherwise
  (see `Phoenix.LiveView`).

  MapLibre does not report every failure. A tile the server answers with
  404 is taken as one that does not exist: MapLibre shows that area from
  tiles of other zoom levels where it can, and fires no error. From
  maplibre-gl 5.11, a range of glyphs (the font of the labels) that fails
  to load is drawn with a local font instead, with a warning in the browser
  console and no error; before 5.11 it fails the tile that needed it, which
  is reported as any failed tile is.
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events
  alias Phoenix.LiveView.JS

  @type center :: {float(), float()} | list(float())
  @type bounds :: {center(), center()} | list(center())

  # The events this component can push; `events` takes these names (#45).
  @events ~w(map:moved map:clicked map:loaded map:zoom_changed map:error map:follow_ended)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a MapLibre GL JS map component.

  ## Attributes

  After mount, the map follows a change to any of these attributes except
  `id` and `class`; each entry says what a change does. A value that did not
  change between two renders is never re-applied.

  * `id` (required) - Unique identifier for the map
  * `center` - Map center coordinates as `[longitude, latitude]`. Without it,
    or with `nil`, the map opens at the configured `default_center`, `[0, 0]`
    unless configured (see `MaplibreX`). A new value after mount moves the
    map there at once, at the zoom it has, also on a globe (see
    "Projection"); `nil` after mount leaves the map where it is. A
    centre the map itself has just reported in `map:moved`, rendered back by
    the LiveView, is not applied to it again
  * `zoom` - Zoom level, fractional values allowed. Without it, or with `nil`,
    the map opens at the configured `default_zoom`, `10` unless configured.
    After mount it behaves as `center`
  * `style` - Map style URL or style object. Without it, or with `nil`, the
    configured `default_style`. A new value after mount replaces the style;
    the layers, sources and terrain of the map's components come back on the
    new style, and changes to them that arrive while it loads (in the same
    update, say) are applied once it is in place
  * `min_zoom` - Minimum zoom level. Optional: without it, 0. A new value
    after mount applies at once and, when the map is outside the new range,
    zooms it into the range (which pushes `map:moved`); no longer giving it
    goes back to 0. MapLibre's own default is -2, at which a globe is
    about 30 pixels wide: give `min_zoom={-2}` for it
  * `max_zoom` - Maximum zoom level. Optional. After mount as `min_zoom`; no
    longer giving it restores MapLibre's default, 22
  * `min_pitch` - Minimum pitch in degrees. Optional. After mount as
    `min_zoom`, for the pitch; no longer giving it restores MapLibre's
    default, 0
  * `max_pitch` - Maximum pitch in degrees, up to 180 (MapLibre GL JS 5 and
    6 refuse more). Optional. MapLibre caps pitch at 60 by default and
    silently clamps anything above it, so a 3D terrain view that wants a
    steeper camera has to raise this. After mount as `min_pitch`; no longer
    giving it restores the default, 60
  * `bearing` - Bearing (rotation). Defaults to `0`. After mount it behaves
    as `center`
  * `pitch` - Pitch (tilt). Defaults to `0`. After mount it behaves as
    `center`
  * `bounds` - Fit map to bounds `[[west, south], [east, north]]`. Optional.
    The map opens on them, whatever `center` and `zoom` say. New bounds after
    mount fit the map to them at once, with no animation and no padding, as
    when it opens, and win over a `center` or `zoom` changed in the same
    render; no longer giving them leaves the map where it is. For an
    animated fit, use `fit_bounds/3`
  * `max_bounds` - Maximum bounds the map can be panned to. Optional. A new
    value after mount applies at once; no longer giving it lifts the limit
  * `interactive` - Whether the user can move the map with the mouse, touch
    and the keyboard. Defaults to `true`. After mount, `false` turns off
    every one of MapLibre's interaction handlers and `true` turns them all
    on again, also on a map created with `false`. The JS and server-pushed
    commands move the map either way
  * `attribution_control` - Show MapLibre's attribution control, in the
    bottom-right corner. Defaults to `true`. After mount, `false` removes it
    and `true` adds it back. An `<.attribution_control>`
    (`MaplibreX.Components.AttributionControl`) on the map takes its place
    while it is there, so that the map shows one attribution control
  * `fly` - Open the map with a camera flight: it starts far out and flies
    to the map's camera once its first render is complete. `true`, or a map
    of `from` (the starting camera), `duration` or `speed`, and `curve`; see
    "Opening flight" in the module documentation. Off by default. Read when
    the map mounts only: a change after mount does nothing
  * `projection` - The map's projection: a name, `"globe"`, `"mercator"`,
    `"vertical-perspective"` or any other MapLibre knows, as a string or an
    atom, or a map, MapLibre's projection specification. Without it, or with
    `nil` or `false`, the style decides. Any other value raises an
    `ArgumentError`. The map keeps it through style changes. A new value
    after mount applies at once; no longer giving it goes back to the
    projection the style declares, or mercator. See "Projection" in the
    module documentation
  * `curtain` - Cover the map with a loader until its first render is
    complete. `true`, or a map of `timeout` (milliseconds, `8000` unless
    given) and `label` (the status text for assistive technology,
    `"Loading map"` unless given); see "Loading curtain" in the module
    documentation. Off by default. Read when the map mounts only: a change
    after mount does nothing
  * `follow` - What the camera keeps at the centre as it moves, until the
    user drags the map: the id of a `<.marker>` on this map, or a tuple of
    the id of a `<.geojson_layer>` on this map and the id of one of its
    features, a string or an integer, such as `{"fleet", 21}`. `nil` or
    `false`, the default, follows nothing, so `@followed && "vehicle-1"`
    can be given as it is. A new value after mount follows that marker or
    feature instead, or stops following. Any other value raises an
    `ArgumentError`. See "Following a marker" and "Following a feature of a
    layer" in the module documentation
  * `debug` - Log MaplibreX's lifecycle messages (`[MaplibreX] ...`) in the
    browser console. Defaults to `false`. Debug output is for the whole
    page, every map and component on it: it is on while any map on the
    page has `debug`, or while `window.__MAPLIBREX_DEBUG__` is `true` (see
    the README). A map without it does not turn off another's. A change
    after mount turns the output on or off at once. Warnings and errors are
    always logged
  * `class` - CSS classes for the map container. Read when the map mounts
    only: LiveView does not patch the attributes of the map element, which is
    `phx-update="ignore"`, except its `data-*` ones. Put classes that change
    on a wrapper element
  * `testid` - Test ID for the map element (`data-testid`), patched like
    any `data-*` attribute
  * `events` - #{Events.doc(@events)}

  ## Events

  The map emits the following events to LiveView:

  * `map:moved` - Fired when the map is moved (pan, zoom, rotate, pitch)
  * `map:clicked` - Fired when the map is clicked
  * `map:loaded` - Fired when the map finishes loading
  * `map:zoom_changed` - Fired when zoom level changes
  * `map:error` - Fired when MapLibre reports an error, such as a style,
    a source or a tile that could not be loaded. Besides the message, its
    params name the source, the HTTP status, the URL and the tile when
    MapLibre gives them. See "Errors" in the module documentation
  * `map:follow_ended` - Fired when following the marker or the feature
    `follow` names ends while `follow` still names it: the user took the map
    (`"reason" => "user"`), or a camera command moved its centre
    (`"reason" => "command"`). Its params name the marker
    (`"markerId"`), or the layer and the feature (`"layerId"` and
    `"featureId"`). See "Following a marker" and "Following a feature of a
    layer" in the module documentation

  ## Slots

  * `inner_block` - Optional content, typically other MaplibreX components
    for this map. It is rendered right after the map element, as its
    sibling, not inside the map container: see "Nesting components" in the
    module documentation
  * `loader` - Optional markup that replaces the built-in loader of the
    curtain; ignored without `curtain`. See "Loading curtain" in the module
    documentation
  """
  attr :id, :string, required: true
  attr :center, :list, default: nil
  attr :zoom, :any, default: nil, doc: "number"
  attr :style, :any, default: nil
  attr :min_zoom, :any, default: nil, doc: "number"
  attr :max_zoom, :any, default: nil, doc: "number"
  attr :min_pitch, :any, default: nil, doc: "number, degrees"
  attr :max_pitch, :any, default: nil, doc: "number, degrees, up to 180"
  attr :bearing, :any, default: 0, doc: "number, degrees"
  attr :pitch, :any, default: 0, doc: "number, degrees"
  attr :bounds, :list, default: nil
  attr :max_bounds, :list, default: nil
  attr :interactive, :boolean, default: true
  attr :attribution_control, :boolean, default: true

  attr :fly, :any,
    default: nil,
    doc: "`true`, or a map of `:from`, `:duration` or `:speed`, and `:curve`; read at mount only"

  attr :projection, :any,
    default: nil,
    doc:
      "a projection name, such as `\"globe\"` or `:globe`, or MapLibre's projection specification as a map"

  attr :curtain, :any,
    default: nil,
    doc: "`true`, or a map of `:timeout` and `:label`; read at mount only"

  attr :follow, :any,
    default: nil,
    doc:
      "the id of a marker on the map, or `{layer_id, feature_id}` for a feature of a `<.geojson_layer>`, which the camera keeps at the centre; `nil` or `false` for none"

  attr :debug, :boolean,
    default: false,
    doc: "log MaplibreX's lifecycle messages in the browser console, for the whole page"

  attr :class, :string, default: "maplibrex-map"
  attr :testid, :string, default: nil
  attr :rest, :global
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  slot :inner_block, required: false

  slot :loader,
    doc: "replaces the curtain's built-in loader; ignored without `curtain`"

  def map(assigns) do
    # The loading curtain (#57): its timeout goes to MapHook in the config,
    # its label into the markup.
    curtain = curtain_options(assigns.curtain, assigns.id)

    # The attributes default to nil, so the configured defaults are filled in
    # here (#25). The style is resolved at once. The camera defaults travel in
    # their own keys: MapHook opens the map at them, while `center` and `zoom`
    # stay nil, so that after mount a camera value the app does not give
    # leaves the map where the user put it.
    config =
      %{
        id: assigns.id,
        center: assigns.center,
        zoom: assigns.zoom,
        style: if(is_nil(assigns.style), do: MaplibreX.default_style(), else: assigns.style),
        bearing: assigns.bearing,
        pitch: assigns.pitch,
        interactive: assigns.interactive,
        attributionControl: assigns.attribution_control
      }
      |> put_default(:defaultCenter, assigns.center, &MaplibreX.default_center/0)
      |> put_default(:defaultZoom, assigns.zoom, &MaplibreX.default_zoom/0)
      |> maybe_put(:minZoom, assigns.min_zoom)
      |> maybe_put(:maxZoom, assigns.max_zoom)
      |> maybe_put(:minPitch, assigns.min_pitch)
      |> maybe_put(:maxPitch, assigns.max_pitch)
      |> maybe_put(:bounds, assigns.bounds)
      |> maybe_put(:maxBounds, assigns.max_bounds)
      |> maybe_put(:fly, fly_config(assigns.fly, assigns.id))
      |> maybe_put(:projection, projection_config(assigns.projection, assigns.id))
      |> maybe_put(:curtain, curtain && Map.take(curtain, [:timeout]))
      |> maybe_put(:follow, follow!(assigns))
      # Only when asked for: MapHook reads a missing key as no debug output (#21).
      |> maybe_put(:debug, if(assigns.debug, do: true))

    assigns =
      assigns
      |> assign(:config, Jason.encode!(Events.put(config, assigns, @events)))
      |> assign(:curtain_label, curtain && curtain.label)

    ~H"""
    <%!--
      phx-update="ignore" is required, not optional. MapLibre GL JS builds its
      canvas inside this container and adds its own classes to it. Without it,
      any LiveView re-render that touches this element's dynamics patches the
      container and destroys the map — leaving a blank div and a live Map
      instance rendering into a detached node.

      LiveView still merges `data-*` attributes onto ignored elements, so
      `data-config` keeps flowing and MapHook.updated/0 stays reactive.

      The same rule means LiveView never patches anything inside the map
      element, so the slot is rendered right after it, as its sibling: nested
      components follow their assigns, mount and unmount like any other (#15).

      The loading curtain (#57) is the one thing rendered inside it: it is
      there from the first paint, before any JavaScript runs, MapLibre adds
      its own elements after it without touching it, and LiveView leaves it,
      and `aria-busy`, which is not a `data-*` attribute, to MapHook from
      then on. Without `curtain` the element is empty, as before.
    --%>
    <div
      id={@id}
      phx-hook="MapHook"
      phx-update="ignore"
      data-config={@config}
      data-testid={@testid || "maplibrex-map-#{@id}"}
      class={@class}
      aria-busy={@curtain_label && "true"}
      {@rest}
    ><div :if={@curtain_label} class="maplibrex-curtain" role="status"><%= if @loader == [] do %><span class="maplibrex-loader" aria-hidden="true"></span><% else %><%= render_slot(@loader) %><% end %><span class="maplibrex-curtain-label"><%= @curtain_label %></span></div></div><%= render_slot(@inner_block) %>
    """
  end

  @doc """
  Creates a JS command to fly the map to a specific location.

  ## Options

    * `:duration` - how long the flight takes, in milliseconds. Defaults
      to `1000`
    * `:bearing`, `:pitch` - the bearing and pitch to fly to; without them
      the map keeps its own
    * `:essential` - `true` to fly also for a visitor whose system asks for
      reduced motion (`prefers-reduced-motion: reduce`). Without it,
      MapLibre moves such a visitor's map there at once, with no animation.
      Give it only when the animation itself is what the visitor needs

  ## Examples

      <button phx-click={MaplibreX.Components.Map.fly_to("my-map", [-74.5, 40], 12)}>
        Fly to NYC
      </button>

  With custom duration:

      fly_to("my-map", [-74.5, 40], 12, duration: 3000)
  """
  @spec fly_to(String.t(), center(), integer(), keyword()) :: Phoenix.LiveView.JS.t()
  def fly_to(map_id, center, zoom, opts \\ []) do
    duration = Keyword.get(opts, :duration, 1000)
    bearing = Keyword.get(opts, :bearing)
    pitch = Keyword.get(opts, :pitch)

    payload =
      %{center: center, zoom: zoom, duration: duration}
      |> maybe_put(:bearing, bearing)
      |> maybe_put(:pitch, pitch)
      |> put_essential(opts)

    JS.dispatch("maplibrex:fly_to", to: "##{map_id}", detail: payload)
  end

  @doc """
  Creates a JS command to jump the map to a specific location (no animation).

  ## Examples

      <button phx-click={MaplibreX.Components.Map.jump_to("my-map", [-74.5, 40], 12)}>
        Jump to NYC
      </button>
  """
  @spec jump_to(String.t(), center(), integer(), keyword()) :: Phoenix.LiveView.JS.t()
  def jump_to(map_id, center, zoom, opts \\ []) do
    bearing = Keyword.get(opts, :bearing)
    pitch = Keyword.get(opts, :pitch)

    payload =
      %{center: center, zoom: zoom}
      |> maybe_put(:bearing, bearing)
      |> maybe_put(:pitch, pitch)

    JS.dispatch("maplibrex:jump_to", to: "##{map_id}", detail: payload)
  end

  @doc """
  Creates a JS command to fit the map to specific bounds.

  ## Examples

      <button phx-click={MaplibreX.Components.Map.fit_bounds("my-map", [[-74, 40], [-73, 41]])}>
        Fit to bounds
      </button>

  With padding and max zoom:

      fit_bounds("my-map", bounds, padding: 50, max_zoom: 15)

  ## Options

    * `:padding` - pixels to leave around the bounds. Defaults to `50`
    * `:max_zoom` - the highest zoom the fit may reach
    * `:duration` - how long the animation takes, in milliseconds. Defaults
      to `1000`
    * `:essential` - `true` to animate also for a visitor whose system asks
      for reduced motion, as for `fly_to/4`. Without it, MapLibre fits such
      a visitor's map at once
  """
  @spec fit_bounds(String.t(), bounds(), keyword()) :: Phoenix.LiveView.JS.t()
  def fit_bounds(map_id, bounds, opts \\ []) do
    padding = Keyword.get(opts, :padding, 50)
    max_zoom = Keyword.get(opts, :max_zoom)
    duration = Keyword.get(opts, :duration, 1000)

    payload =
      %{bounds: bounds, padding: padding, duration: duration}
      |> maybe_put(:maxZoom, max_zoom)
      |> put_essential(opts)

    JS.dispatch("maplibrex:fit_bounds", to: "##{map_id}", detail: payload)
  end

  @doc """
  Creates a JS command to set the map style.

  ## Examples

      <button phx-click={MaplibreX.Components.Map.set_style("my-map", "new-style-url")}>
        Change Style
      </button>
  """
  @spec set_style(String.t(), String.t() | map()) :: Phoenix.LiveView.JS.t()
  def set_style(map_id, style) do
    JS.dispatch("maplibrex:set_style", to: "##{map_id}", detail: %{style: style})
  end

  @doc """
  Creates a JS command to zoom in.
  """
  @spec zoom_in(String.t()) :: Phoenix.LiveView.JS.t()
  def zoom_in(map_id) do
    JS.dispatch("maplibrex:zoom_in", to: "##{map_id}")
  end

  @doc """
  Creates a JS command to zoom out.
  """
  @spec zoom_out(String.t()) :: Phoenix.LiveView.JS.t()
  def zoom_out(map_id) do
    JS.dispatch("maplibrex:zoom_out", to: "##{map_id}")
  end

  @doc """
  Creates a JS command to reset the map's bearing to north.
  """
  @spec reset_north(String.t()) :: Phoenix.LiveView.JS.t()
  def reset_north(map_id) do
    JS.dispatch("maplibrex:reset_north", to: "##{map_id}")
  end

  # Private helper to conditionally add keys to a map
  defp maybe_put(map, _key, nil), do: map
  defp maybe_put(map, key, value), do: Map.put(map, key, value)

  # `essential: true` only when the command asks for it: MapHook then lets
  # MapLibre animate for a visitor who asks for reduced motion too (#61).
  defp put_essential(payload, opts) do
    if Keyword.get(opts, :essential) == true,
      do: Map.put(payload, :essential, true),
      else: payload
  end

  # The configured default under `key`, only when the attribute is not given.
  defp put_default(config, key, nil, default), do: maybe_put(config, key, default.())
  defp put_default(config, _key, _given, _default), do: config

  # `follow` (#139): the id of the marker the camera follows, a non-empty
  # string, which goes to the browser as it is; or a feature of a
  # `<.geojson_layer>` (#172), `{layer_id, feature_id}`, which goes as
  # `%{layerId: ..., featureId: ...}`; nil or false for none, so that
  # `@followed && "vehicle-..."` can be given as it is. `attr` checks the
  # type of a literal only.
  defp follow!(%{follow: follow}) when follow in [nil, false], do: nil
  defp follow!(%{follow: id}) when is_binary(id) and id != "", do: id

  defp follow!(%{follow: {layer_id, feature_id}})
       when is_binary(layer_id) and layer_id != "" and
              (is_integer(feature_id) or (is_binary(feature_id) and feature_id != "")),
       do: %{layerId: layer_id, featureId: feature_id}

  defp follow!(assigns) do
    raise ArgumentError,
          ~s(<.map id="#{assigns.id}">: follow must be the id of a marker on the map, a non-empty string, ) <>
            "or a tuple of the id of a <.geojson_layer> on the map and the id of one of its features, " <>
            "a non-empty string or an integer, or nil or false, got: #{inspect(assigns.follow)}"
  end

  # `projection` as MapHook takes it (#68): nil for none, which leaves the
  # projection to the style; a name as a string; a map as given, MapLibre's
  # projection specification. Names are not checked: MapLibre decides, warns
  # about one it does not know and draws mercator, and a later MapLibre may
  # know more than this version does.
  defp projection_config(projection, _id) when projection in [nil, false], do: nil
  defp projection_config(name, _id) when is_binary(name), do: name

  defp projection_config(name, _id) when is_atom(name) and not is_boolean(name),
    do: Atom.to_string(name)

  defp projection_config(specification, _id)
       when is_map(specification) and not is_struct(specification),
       do: specification

  defp projection_config(other, id) do
    raise ArgumentError,
          "#{tag(id)}: projection must be a name, as a string or an atom, " <>
            "or a map (MapLibre's projection specification), got: #{inspect(other)}"
  end

  # The loading curtain (#57): the longest it covers the map when the map's
  # first render never completes (a tile server that does not answer, say),
  # and the status it gives assistive technology.
  @curtain_timeout 8000
  @curtain_label "Loading map"

  # `curtain` resolved: nil for none; otherwise its timeout, which MapHook
  # takes in the config, and its label, which stays in the markup. Keys may
  # be atoms or strings; a nil value counts as not given.
  defp curtain_options(curtain, _id) when curtain in [nil, false], do: nil
  defp curtain_options(true, id), do: curtain_options(%{}, id)

  defp curtain_options(curtain, id) when is_map(curtain) and not is_struct(curtain) do
    options = take_options!(curtain, [:timeout, :label], "curtain option", id)

    %{
      timeout: curtain_timeout(Map.get(options, :timeout, @curtain_timeout), id),
      label: curtain_label(Map.get(options, :label, @curtain_label), id)
    }
  end

  defp curtain_options(other, id) do
    raise ArgumentError,
          "#{tag(id)}: curtain must be true, false, nil or a map, got: #{inspect(other)}"
  end

  defp curtain_timeout(timeout, _id) when is_number(timeout) and timeout > 0, do: timeout

  defp curtain_timeout(other, id) do
    raise ArgumentError,
          "#{tag(id)}: curtain :timeout must be a number > 0 (milliseconds), got: #{inspect(other)}"
  end

  defp curtain_label(label, _id) when is_binary(label) and label != "", do: label

  defp curtain_label(other, id) do
    raise ArgumentError,
          "#{tag(id)}: curtain :label must be a non-empty string, got: #{inspect(other)}"
  end

  # The opening flight (#56): the camera it starts from, a point over the
  # Indian Ocean from which Africa and South Asia are in view (the values of
  # the original proposal in #1), and how long it takes when neither a
  # duration nor a speed is given.
  @fly_from %{center: [80, -20], zoom: 0.8, bearing: 0, pitch: 0}
  @fly_duration 2800

  # `fly` as MapHook takes it: nil for no flight; otherwise the starting
  # camera, with the defaults for what is not given, and either a duration or
  # a speed (MapLibre ignores a speed given with a duration), plus the curve
  # when given. Keys may be atoms or strings; a nil value counts as not given.
  defp fly_config(fly, _id) when fly in [nil, false], do: nil
  defp fly_config(true, id), do: fly_config(%{}, id)

  defp fly_config(fly, id) when is_map(fly) and not is_struct(fly) do
    options = take_options!(fly, [:from, :duration, :speed, :curve], "fly option", id)

    timing =
      options
      |> Map.take([:duration, :speed, :curve])
      |> Map.new(fn {key, value} -> {key, check_timing!(key, value, id)} end)

    if Map.has_key?(timing, :duration) and Map.has_key?(timing, :speed) do
      raise ArgumentError,
            "#{tag(id)}: give either :duration or :speed, not both, in fly; " <>
              "MapLibre ignores :speed when a :duration is given"
    end

    timing
    |> default_duration()
    |> Map.put(:from, fly_from(options[:from], id))
  end

  defp fly_config(other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly must be true, false, nil or a map, got: #{inspect(other)}"
  end

  # A flight given neither a duration nor a speed takes the default duration.
  defp default_duration(%{speed: _} = timing), do: timing
  defp default_duration(timing), do: Map.put_new(timing, :duration, @fly_duration)

  defp fly_from(nil, _id), do: @fly_from

  defp fly_from(from, id) when is_map(from) and not is_struct(from) do
    given =
      from
      |> take_options!([:center, :zoom, :bearing, :pitch], "fly :from option", id)
      |> Map.new(fn {key, value} -> {key, check_from!(key, value, id)} end)

    Map.merge(@fly_from, given)
  end

  defp fly_from(other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :from must be a map of :center, :zoom, :bearing and :pitch, got: #{inspect(other)}"
  end

  defp check_from!(:center, [lng, lat] = center, _id)
       when is_number(lng) and is_number(lat) and lat >= -90 and lat <= 90,
       do: center

  defp check_from!(:center, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :from :center must be [longitude, latitude], " <>
            "with the latitude between -90 and 90, got: #{inspect(other)}"
  end

  defp check_from!(_key, value, _id) when is_number(value), do: value

  defp check_from!(key, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :from #{inspect(key)} must be a number, got: #{inspect(other)}"
  end

  defp check_timing!(:duration, value, _id) when is_number(value) and value >= 0, do: value

  defp check_timing!(:duration, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly :duration must be a number >= 0 (milliseconds), got: #{inspect(other)}"
  end

  defp check_timing!(_key, value, _id) when is_number(value) and value > 0, do: value

  defp check_timing!(key, other, id) do
    raise ArgumentError,
          "#{tag(id)}: fly #{inspect(key)} must be a number > 0, got: #{inspect(other)}"
  end

  # The entries of `map` under `keys`, given as atoms or strings, with atom
  # keys; nil values are left out, and any other key raises.
  defp take_options!(map, keys, what, id) do
    Enum.reduce(map, %{}, fn {key, value}, options ->
      case Enum.find(keys, &(&1 == key or Atom.to_string(&1) == key)) do
        nil ->
          raise ArgumentError,
                "#{tag(id)}: unknown #{what} #{inspect(key)}; expected #{expected(keys)}"

        _known when is_nil(value) ->
          options

        known ->
          Map.put(options, known, value)
      end
    end)
  end

  defp expected(keys) do
    {init, [last]} = keys |> Enum.map(&inspect/1) |> Enum.split(-1)
    Enum.join(init, ", ") <> " or " <> last
  end

  defp tag(id), do: ~s(<.map id="#{id}">)
end
