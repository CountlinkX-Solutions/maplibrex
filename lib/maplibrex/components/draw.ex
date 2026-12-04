defmodule MaplibreX.Components.Draw do
  @moduledoc """
  Lets the user draw and edit shapes on the map, such as the geofences of a
  fleet, and sends them to the LiveView as GeoJSON features; shows and lets
  the user edit the shapes the LiveView gives it, such as the geofences it
  has stored.

  The drawing is done by [Terra Draw](https://terradraw.io), which MapLibre
  uses in its own examples. With `toolbar`, the component puts its own
  buttons on the map, one for each mode; otherwise the LiveView sets `mode`
  from buttons of its own (see A toolbar, below).

      <.draw
        id="geofences"
        map_id="map"
        modes={[:polygon, :rectangle, :circle, :select]}
        toolbar="top-left"
        features={@geofences}
        events={["draw:created", "draw:updated", "draw:deleted"]}
      />

  ## Installation

  The component's hook is not in `MapHooks`: it comes from `maplibrex/draw`,
  which imports Terra Draw, so that an application that does not draw never
  needs Terra Draw, nor a build flag for it. An application that draws
  installs Terra Draw and its MapLibre adapter, optional peer dependencies of
  MaplibreX:

  ```bash
  npm install --prefix assets terra-draw terra-draw-maplibre-gl-adapter
  ```

  and, in `assets/js/app.js`, adds `DrawHooks` to the LiveSocket's hooks,
  next to `MapHooks`:

  ```javascript
  import { MapHooks } from "maplibrex"
  import { DrawHooks } from "maplibrex/draw"

  const liveSocket = new LiveSocket("/live", Socket, {
    // ...
    hooks: {...colocatedHooks, ...MapHooks, ...DrawHooks},
  })
  ```

  `maplibrex/draw` resolves as `maplibrex` does (see the README); with a
  `path:` dependency, import `priv/static/assets/js/draw.js` by its path.
  The hook imports Terra Draw when the first `<.draw>` mounts, so with an
  esbuild profile that splits code (`--splitting`) Terra Draw is loaded only
  then. The component needs Terra Draw 1.40 or later and its adapter 1.5 or
  later, which support maplibre-gl 5 and 6.

  A `<.draw>` rendered without `DrawHooks` draws nothing. LiveView logs
  `unknown hook found for "DrawHook"` in the browser console, and the
  `maplibrex` bundle, which imports no Terra Draw, adds which lines to add,
  with a LiveView that reports the missing hook to the page (1.2.15
  does).

  ## Modes

  `mode` is what a click on the map does; `nil`, the default, is none: the
  shapes are shown, and nothing can be drawn or edited.

  * `:polygon` - each click adds a corner; a click on the first or the last
    corner, or Enter, closes the polygon
  * `:rectangle` - a click sets a corner, the pointer moves the opposite one,
    and a second click finishes it
  * `:circle` - a click sets the centre, the pointer sets the radius, and a
    second click finishes it
  * `:line` - each click adds a point; a click on the last point, or Enter,
    finishes the line
  * `:point` - each click adds a point
  * `:select` - a click selects a shape, and a click elsewhere or Escape
    deselects it. A selected shape can be dragged to move it, and deleted
    with the Delete key. The corners of a polygon and the points of a line
    can be dragged, deleted with a right click, and added by dragging or
    clicking the midpoint of an edge. Dragging a corner of a rectangle
    resizes it from the opposite corner, and dragging a point on the edge of
    a circle resizes it around its centre: a rectangle stays a rectangle,
    and a circle a circle

  Escape gives up the shape being drawn. `modes` lists the modes the user
  can draw in, and `mode` takes one of them; the select mode edits the
  shapes of the drawing modes listed with it. A shape of another mode, given
  in `features` or drawn before `modes` changed, is shown, and cannot be
  selected.

  A new `mode` applies to the drawing as it is: the shapes stay, and only a
  shape still being drawn is given up. A shape being dragged in the select
  mode stays where the drag left it, and its edit is pushed (see Events);
  that drag is over, and the next drag in the select mode starts afresh.
  When the select mode comes back after a drag that a change of mode
  interrupted, the drawing is started again and the shapes are redrawn,
  absent for a frame or two.
  The shapes also stay through a map style change and on a map rendered
  again under the same id. They are kept in the browser: to keep them
  across reloads, the LiveView stores them from the events below, and gives
  them back in `features`.

  ## Events

  The component pushes, as its `events` ask:

  * `draw:created` - The user finished drawing a shape
  * `draw:updated` - The user edited a shape in the select mode, once the
    edit ends: a drag released, a corner deleted or added. A drag pushes
    once, at its end, not as the pointer moves; so does the drag of the
    midpoint of an edge, which adds a corner and moves it. A new `mode`
    during a drag ends it: the shape is pushed then, if the drag changed it
  * `draw:deleted` - The user deleted a shape
  * `draw:started` - The user placed the first point of a new polygon,
    line, rectangle or circle. A point, finished by the click that places
    it, has none
  * `draw:cancelled` - A shape under way was given up, and is no shape:
    Escape, the toolbar's cancel button, a new `mode`, or the drawing set
    up again (a new `modes`, a map style change) or removed before the
    shape was finished
  * `draw:mode_changed` - A button of the toolbar set the mode, or, with
    `mode` given, asks the LiveView for it (see A toolbar)

  The payload of the first three is
  `%{"draw_id" => id, "feature" => feature}`: the component's id, and the
  shape as a GeoJSON feature, as it is after the edit, or as it was when it
  was deleted. Its `"id"` is the id `features` gave it, unchanged, an
  integer or a string; a shape the user drew has a UUID, which
  stays the same through its edits, until the LiveView replies to its
  `draw:created` with an id of its own (see Features). Its `"properties"` hold `"mode"`,
  the mode it was drawn in (`"polygon"`, `"rectangle"`, `"circle"`,
  `"line"` or `"point"`), and, for a circle, its centre and its radius in
  metres, which a geofence is often stored as:

      %{
        "draw_id" => "geofences",
        "feature" => %{
          "type" => "Feature",
          "id" => "6c1f1f43-8e2f-4c1e-9c3b-3a0f4b2d9e51",
          "geometry" => %{"type" => "Polygon", "coordinates" => [[[-3.70, 40.42], ...]]},
          "properties" => %{"mode" => "circle", "center" => [-3.7038, 40.4168], "radius" => 250.0}
        }
      }

  A circle is drawn as a polygon of 64 points, its `"geometry"`; `"center"`
  is `[lng, lat]`, and `"radius"` the mean distance from the centre to those
  points, in metres, to the centimetre. A rectangle is a polygon of 4
  corners, a line a `LineString` and a point a `Point`. The other properties
  of a feature given in `features` come back as they were given.

  `draw:started` and `draw:cancelled` carry
  `%{"draw_id" => id, "mode" => mode}`, the mode the shape is drawn in
  (`"polygon"`, `"rectangle"`, `"circle"` or `"line"`). Each
  `draw:started` is followed by exactly one `draw:created`, when the user
  finishes the shape, or one `draw:cancelled`; editing a shape in the
  select mode pushes neither. A component removed with a shape under way
  pushes `draw:cancelled` as it goes, which is dropped when its LiveView is
  going too. These two are pushed only when `events` names them:
  `events={:all}` leaves them out, as a LiveView written for it before
  0.7.1 has no clause for them. A form beside the map can follow the shape
  being drawn:

      <.draw
        id="geofences"
        map_id="map"
        mode={@mode}
        events={["draw:started", "draw:cancelled", "draw:created"]}
      />

      def handle_event("draw:started", %{"mode" => mode}, socket) do
        {:noreply, assign(socket, :form, %{mode: mode})}
      end

      def handle_event("draw:cancelled", %{"mode" => _mode}, socket) do
        {:noreply, assign(socket, :form, nil)}
      end

      def handle_event("draw:created", %{"feature" => feature}, socket) do
        {:noreply, socket |> assign(:form, nil) |> update(:geofences, &[feature | &1])}
      end

  `draw:mode_changed` carries `%{"draw_id" => id, "mode" => mode}`, the mode
  a button of the toolbar set or asks for, a mode name or `nil` for none.
  Like the two above, it is pushed only when `events` names it (see A
  toolbar).

  ## Features

  `features` gives the drawing the shapes to show and edit, such as stored
  geofences: a list of GeoJSON Features, maps with string or atom keys. Each
  has

  * an `"id"` of the LiveView's, an integer or a non-empty string such as
    its database id, given once: the events give it back unchanged;
  * a geometry the component draws: a Polygon of one ring (no holes), a
    LineString or a Point;
  * the mode it is shown and edited in, `"mode"` in its properties:
    `"polygon"`, `"rectangle"`, `"circle"`, `"line"` or `"point"`. Without
    one, the geometry says it: a Polygon is a polygon, a LineString a line,
    a Point a point.

  A feature exactly as an event delivered it can be given back, and shows
  the same shape in the same mode. A circle can also be given as its centre,
  as geofences are often stored: a Point of mode `"circle"` with its
  `"radius"` in metres in its properties is drawn as the polygon the user
  would have drawn, and its events carry that polygon, with `"center"` and
  `"radius"`:

      %{
        "type" => "Feature",
        "id" => 42,
        "geometry" => %{"type" => "Point", "coordinates" => [-3.7038, 40.4168]},
        "properties" => %{"mode" => "circle", "radius" => 500, "name" => "Depot"}
      }

  Anything else raises an `ArgumentError` when the component renders: a
  feature without an id, an id given twice (`42` and `"42"` are one id), a
  geometry or a mode it cannot draw.

  `features` is the truth for the ids it names. When it changes, a feature
  the drawing does not hold, or holds as another shape, is added or replaced,
  and one whose id `features` no longer names is removed; none of that pushes
  an event. A shape the user drew keeps its id, and stays on the map as long
  as `features` has never named that id; once `features` names it, it
  follows `features` like the others.

  To store a shape the user drew under an id of its own, such as the
  primary key the database gives it, the LiveView replies to `draw:created`
  with that id and gives the shape back in `features` under it:

  ```elixir
  def handle_event("draw:created", %{"feature" => feature}, socket) do
    geofence = Geofences.create!(feature)
    stored = Map.put(feature, "id", geofence.id)
    {:reply, %{id: geofence.id}, update(socket, :geofences, &[stored | &1])}
  end
  ```

  The shape on the map takes that id before the re-render that names it is
  shown, so it never shows twice, and its later events carry the new id.
  Without the reply (`{:noreply, socket}`), the shape keeps its id, and given
  back under another one, it shows twice. An id the reply gives that is not
  an integer or a non-empty string, or that another shape has, is refused,
  with a warning in the browser console, and the shape keeps its own.
  Replies need LiveView 1.1 or later.

  The user edits the shapes of `features` as any other, in the select mode.
  A shape being dragged is left as it is until the drag ends (it is
  released, or `mode` changes), whatever `features` does meanwhile, so it
  never jumps under the pointer. Its `draw:updated` (or `draw:deleted`) is
  then pushed, and once the LiveView has answered, the shape follows
  `features` again: it stays as the user left it if the LiveView put the
  edit in `features`, and goes back to the LiveView's version if not; a
  deleted shape comes back unless the LiveView took it out. A shape edited
  again before the LiveView has answered stays as the user left it, and
  follows `features` once the LiveView has answered its last edit. Without
  the event in `events`, it goes back at once: the user cannot change a
  shape of `features` the LiveView does not take. (LiveView 1.0 does not
  say when it has answered: there, an edit stays until `features`
  changes.) A drag under way when the drawing is set up again, by a new
  `modes` or a map style change, is given up without an event, and the
  shape shows as `features` hold it then.

  With `mode={nil}`, every shape is shown, and none can be drawn or edited:

      <.draw id="zones" map_id="map" features={@zones} />

  ## A toolbar

  `toolbar` puts a toolbar on the map, in the corner it names: a button for
  each mode of `modes`, in their order, and one that cancels the shape
  being drawn, as Escape does (`draw:cancelled` follows), disabled while
  none is. The button of the mode drawn in is pressed, and a second press
  of it sets no mode. The toolbar is a map control built as MapLibre's own
  are, which `maplibrex.css`, already imported (see the README), makes look
  like them: nothing else to add. A new `toolbar` moves it, `nil` takes it
  away; it follows `modes` and `toolbar_labels`, and stays through a map
  style change and on a map rendered again.

  Without `mode`, the toolbar sets the mode, in the browser, at once: no
  round trip. It starts with none, as a `<.draw>` without `mode` does, and
  `draw:mode_changed` tells the LiveView of each change, when `events`
  names it, also when a new `modes` without the mode set leaves none:

      <.draw
        id="geofences"
        map_id="map"
        modes={[:polygon, :circle, :select]}
        toolbar="top-left"
        events={["draw:created", "draw:mode_changed"]}
      />

  With `mode`, even `nil`, the mode is the LiveView's, as without a
  toolbar: a button changes nothing by itself, but asks for its mode with
  `draw:mode_changed`, and the toolbar shows the `mode` the LiveView
  assigns, so the two never disagree. `events` must name
  `draw:mode_changed` then, or the component raises an `ArgumentError`,
  as the buttons would do nothing:

      <.draw
        id="geofences"
        map_id="map"
        mode={@mode}
        modes={[:polygon, :circle, :select]}
        toolbar="top-left"
        events={["draw:created", "draw:mode_changed"]}
      />

  ```elixir
  @draw_modes ~w(polygon circle select)

  def handle_event("draw:mode_changed", %{"mode" => mode}, socket)
      when mode in @draw_modes or is_nil(mode) do
    {:noreply, assign(socket, :mode, mode)}
  end
  ```

  `events={:all}` leaves `draw:mode_changed` out, as it does `draw:started`
  and `draw:cancelled`. A toolbar taken away, or a `mode` given, leaves the
  mode to `mode` again.

  A button pressed while the user drags a shape, or a corner of one, in
  the select mode does nothing: a change of mode in the middle of a drag
  would cut it short. The drag ends as the user lets go, and a press works
  again.

  The buttons are `<button>` elements with MapLibre's focus ring: Tab
  reaches them, and Enter and Space press them. Each has an icon and a
  label, its accessible name and its tooltip, in English unless
  `toolbar_labels` gives another, by mode or `:cancel`:

      <.draw
        id="geofences"
        map_id="map"
        toolbar="top-left"
        toolbar_labels={%{polygon: "Dibujar un polígono", select: "Seleccionar", cancel: "Cancelar"}}
      />

  The icons are drawn in MapLibre's icon grey, which the custom property
  `--maplibrex-control-icon-color`, set on the map element or above,
  changes.

  For buttons of its own, the application leaves `toolbar` out, and draws
  the buttons that set `mode` anywhere on its page. On the map,
  `<.control_button>`s in a `<.control_group>` make a toolbar like
  MapLibre's own controls. Here a second click on the active button stops
  drawing:

      <.control_group id="draw-tools" map_id="map" position="top-left">
        <.control_button
          :for={{mode, icon, tooltip} <- [
            {"polygon", "⬠", "Draw a polygon"},
            {"rectangle", "▭", "Draw a rectangle"},
            {"circle", "◯", "Draw a circle"},
            {"select", "↖", "Select, move and delete shapes"}
          ]}
          id={"draw-\#{mode}"}
          map_id="map"
          icon={icon}
          tooltip={tooltip}
          active={@mode == mode}
          phx-click="draw_mode"
          phx-value-mode={mode}
        />
      </.control_group>

      <.draw
        id="geofences"
        map_id="map"
        mode={@mode}
        modes={[:polygon, :rectangle, :circle, :select]}
        events={["draw:created", "draw:updated", "draw:deleted"]}
      />

  ```elixir
  @draw_modes ~w(polygon rectangle circle select)

  def mount(_params, _session, socket) do
    {:ok, assign(socket, mode: nil, geofences: %{})}
  end

  def handle_event("draw_mode", %{"mode" => mode}, socket) when mode in @draw_modes do
    {:noreply, assign(socket, :mode, if(socket.assigns.mode == mode, do: nil, else: mode))}
  end

  def handle_event("draw:created", %{"feature" => feature}, socket) do
    {:noreply, update(socket, :geofences, &Map.put(&1, feature["id"], feature))}
  end

  def handle_event("draw:updated", %{"feature" => feature}, socket) do
    {:noreply, update(socket, :geofences, &Map.put(&1, feature["id"], feature))}
  end

  def handle_event("draw:deleted", %{"feature" => %{"id" => id}}, socket) do
    {:noreply, update(socket, :geofences, &Map.delete(&1, id))}
  end
  ```

  The guards keep a mode the component does not have, sent by a crafted
  click or push, from reaching it: it raises on one when it renders.

  ## Styles

  The shapes are drawn in Terra Draw's colours, unless the component is
  given its own:

      <.draw
        id="geofences"
        map_id="map"
        mode={@mode}
        features={@geofences}
        fill_color="#16a34a"
        fill_opacity={0.2}
        outline_color="#15803d"
        outline_width={2}
        selected_color="#f59e0b"
        handle_color="#ffffff"
      />

  * `fill_color`, `fill_opacity` - the fill of polygons, rectangles and
    circles, also when selected
  * `outline_color`, `outline_width` - their outlines, and lines
  * `point_color`, `point_radius` - points
  * `selected_color` - the selected shape, fill and outline
  * `handle_color` - the handles the user drags: the corners of the
    selected shape and the midpoints of its edges, and the point that
    closes a polygon or a line being drawn

  Colours are CSS colours, such as `"#16a34a"`; an opacity goes from 0 to
  1; widths and radii are in pixels. A new value applies at once, to the
  drawing as it is, and a style no longer given goes back to Terra Draw's.
  A selected circle shows four of its handles, at its compass points,
  rather than one at each of the 64 points that draw it; a drag anywhere on
  its edge resizes it.

  ## Geofences, from start to end

  The LiveView loads the geofences, the user draws, edits and deletes them,
  and the LiveView stores each change and puts it back in `features`. A
  button outside the map deletes one too:

      <.control_group id="fence-tools" map_id="map" position="top-left">
        <.control_button
          :for={{mode, icon, tooltip} <- [
            {"polygon", "⬠", "Draw a geofence"},
            {"circle", "◯", "Draw a round geofence"},
            {"select", "↖", "Move, reshape and delete geofences"}
          ]}
          id={"fence-\#{mode}"}
          map_id="map"
          icon={icon}
          tooltip={tooltip}
          active={@mode == mode}
          phx-click="draw_mode"
          phx-value-mode={mode}
        />
      </.control_group>

      <.draw
        id="geofences"
        map_id="map"
        mode={@mode}
        modes={[:polygon, :circle, :select]}
        features={@geofences}
        events={["draw:created", "draw:updated", "draw:deleted"]}
      />

      <ul>
        <li :for={fence <- @geofences}>
          {fence["properties"]["name"] || fence["id"]}
          <button phx-click="delete_fence" phx-value-id={fence["id"]}>Delete</button>
        </li>
      </ul>

  ```elixir
  alias MyApp.Geofences

  @draw_modes ~w(polygon circle select)

  def mount(_params, _session, socket) do
    # Each geofence as a GeoJSON feature, under its database id.
    {:ok, assign(socket, mode: nil, geofences: Geofences.list_features())}
  end

  def handle_event("draw_mode", %{"mode" => mode}, socket) when mode in @draw_modes do
    {:noreply, assign(socket, :mode, if(socket.assigns.mode == mode, do: nil, else: mode))}
  end

  # The reply gives the shape on the map its database id: it never shows twice.
  def handle_event("draw:created", %{"feature" => feature}, socket) do
    geofence = Geofences.create!(feature)
    stored = Map.put(feature, "id", geofence.id)
    {:reply, %{id: geofence.id}, update(socket, :geofences, &(&1 ++ [stored]))}
  end

  def handle_event("draw:updated", %{"feature" => feature}, socket) do
    Geofences.update!(feature)
    {:noreply, update(socket, :geofences, &put_feature(&1, feature))}
  end

  def handle_event("draw:deleted", %{"feature" => %{"id" => id}}, socket) do
    {:noreply, delete_fence(socket, id)}
  end

  def handle_event("delete_fence", %{"id" => id}, socket) do
    {:noreply, delete_fence(socket, String.to_integer(id))}
  end

  defp delete_fence(socket, id) do
    Geofences.delete!(id)
    update(socket, :geofences, fn fences -> Enum.reject(fences, &(&1["id"] == id)) end)
  end

  defp put_feature(features, %{"id" => id} = feature) do
    Enum.map(features, fn fence -> if fence["id"] == id, do: feature, else: fence end)
  end
  ```

  The ids here are the database's, integers, which the events give back as
  they are, and `phx-value-id` sends as a string, which `delete_fence`
  converts. A geofence stored as a centre and a radius is given as one:

  ```elixir
  %{
    "type" => "Feature",
    "id" => fence.id,
    "geometry" => %{"type" => "Point", "coordinates" => [fence.lng, fence.lat]},
    "properties" => %{"mode" => "circle", "radius" => fence.radius, "name" => fence.name}
  }
  ```

  and its `draw:updated` gives its new centre and radius as
  `feature["properties"]["center"]` and `feature["properties"]["radius"]`.

  ## On the map

  Terra Draw draws the shapes with GeoJSON sources and layers of its own,
  named after the component's `id`: the sources `<id>-polygon`,
  `<id>-linestring` and `<id>-point`, and the layers `<id>-polygon`,
  `<id>-polygon-outline`, `<id>-linestring`, `<id>-point` and
  `<id>-point-marker`, so the `id` must not be the id of another component
  on the map. They go on top of the map's layers, and back on top after a
  style change. The component can come
  before or after its map. Several `<.draw>` on one map each draw and edit
  their own shapes; give a mode to one at a time, as each one in a mode
  answers the clicks on the map.

  While a mode draws, Terra Draw shows its cursor over the map. A layer
  with a `cursor`, or one that asks for a `layer:feature_*` event, shows
  its own over its features, and the drawing's comes back as the pointer
  leaves them.
  """

  use Phoenix.Component
  alias MaplibreX.Components.{DrawFeatures, DrawStyles, DrawToolbar, Events}

  # The events this component can push; `events` takes these names (#45).
  @events ~w(draw:created draw:updated draw:deleted draw:started draw:cancelled draw:mode_changed)

  # The modes, in the order the component sets them up by default
  # (assets/js/maplibrex/draw/modes.ts).
  @modes ~w(polygon rectangle circle line point select)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a drawing on the map.

  ## Attributes

  * `id` (required) - Unique identifier of the drawing, also the start of
    the ids of the sources and layers Terra Draw adds to the map (see On the
    map in the module docs). Read when the component mounts
  * `map_id` (required) - ID of the map to draw on. Read when the component
    mounts
  * `mode` - The mode to draw in: one of `modes`, as an atom or a string,
    or `nil` (the default) for none, in which the shapes are shown and
    nothing can be drawn. A new value applies at once, to the drawing as it
    is. Anything else raises an `ArgumentError`. With a `toolbar`, leaving
    `mode` out lets the toolbar set the mode in the browser; given, even
    `nil`, the mode is the LiveView's (see A toolbar in the module docs)
  * `modes` - The modes the user can draw and edit in, as atoms or strings:
    a non-empty list of `:polygon`, `:rectangle`, `:circle`, `:line`,
    `:point` and `:select`. Defaults to all of them. A shape of another mode
    is shown, and cannot be edited. A new list sets the drawing up again with
    its shapes. Anything else raises an `ArgumentError`
  * `features` - The shapes to show and edit, such as stored geofences: a
    list of GeoJSON Features, each with an id of the LiveView's (see
    Features in the module docs). Defaults to none. A change adds, replaces
    and removes shapes to match, without an event; anything that is not a
    Feature with an id and a geometry its mode draws raises an
    `ArgumentError`
  * `fill_color` - The fill colour of polygons, rectangles and circles, a
    CSS colour. Defaults to Terra Draw's
  * `fill_opacity` - Their fill opacity, from 0 to 1. Defaults to Terra Draw's
  * `outline_color` - The colour of their outlines, and of lines
  * `outline_width` - The width of their outlines, and of lines, in pixels
  * `point_color` - The colour of points
  * `point_radius` - The radius of points, in pixels
  * `selected_color` - The colour of the selected shape
  * `handle_color` - The colour of the handles the user drags

    Each style defaults to Terra Draw's, follows its assign on the drawing
    as it is, and raises an `ArgumentError` for a value that is not a
    non-empty string (colours), a number from 0 to 1 (`fill_opacity`) or a
    number of 0 or more (widths and radii). See Styles in the module docs
  * `toolbar` - A toolbar on the map, in the corner given: `"top-left"`,
    `"top-right"`, `"bottom-left"` or `"bottom-right"`. A button for each
    mode of `modes`, in their order, and one that cancels the shape being
    drawn. Defaults to `nil`, none. A new corner moves it, `nil` removes
    it. Anything else raises an `ArgumentError`. With `mode` given, `events`
    must name `draw:mode_changed`, or it raises (see A toolbar in the module
    docs)
  * `toolbar_labels` - The labels of the toolbar's buttons, their
    accessible names and tooltips, to translate them: a map of mode, or
    `:cancel`, to a non-empty string, such as
    `%{polygon: "Dibujar un polígono", cancel: "Cancelar"}`. A button not
    in it keeps its English label. Anything else raises an `ArgumentError`
  * `events` - #{Events.doc(@events)}. `:all` leaves out `draw:started`,
    `draw:cancelled` and `draw:mode_changed`, which a LiveView asks for by
    name

  ## Events

  * `draw:created` - The user finished drawing a shape
  * `draw:updated` - The user edited a shape, once the edit ends
  * `draw:deleted` - The user deleted a shape
  * `draw:started` - The user placed the first point of a new polygon,
    line, rectangle or circle (a point has none)
  * `draw:cancelled` - A shape under way was given up, and is no shape
  * `draw:mode_changed` - A button of the toolbar set the mode, or asks the
    LiveView for it

  The first three with `%{"draw_id" => id, "feature" => feature}`, the
  others with `%{"draw_id" => id, "mode" => mode}`; see the module docs.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  # No default: with a toolbar, a `mode` left out is the toolbar's to set.
  attr :mode, :any, doc: "a mode of `modes`, or `nil` (the default) for none"

  attr :modes, :list,
    default: [:polygon, :rectangle, :circle, :line, :point, :select],
    doc: "the modes to set up"

  attr :features, :list,
    default: [],
    doc: "the shapes to show and edit: GeoJSON Features, each with an id of the LiveView's"

  attr :fill_color, :string,
    default: nil,
    doc: "the fill colour of polygons, rectangles and circles"

  attr :fill_opacity, :any, default: nil, doc: "their fill opacity, from 0 to 1"
  attr :outline_color, :string, default: nil, doc: "the colour of their outlines, and of lines"

  attr :outline_width, :any,
    default: nil,
    doc: "the width of their outlines, and of lines, in pixels"

  attr :point_color, :string, default: nil, doc: "the colour of points"
  attr :point_radius, :any, default: nil, doc: "the radius of points, in pixels"
  attr :selected_color, :string, default: nil, doc: "the colour of the selected shape"
  attr :handle_color, :string, default: nil, doc: "the colour of the handles the user drags"

  attr :toolbar, :any,
    default: nil,
    doc: ~s(the corner of the map for a toolbar: "top-left", "top-right", ...)

  attr :toolbar_labels, :map,
    default: %{},
    doc: "the labels of the toolbar's buttons, by mode or `:cancel`"

  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def draw(assigns) do
    modes = modes!(assigns)
    DrawFeatures.check!(assigns.features, assigns)

    config =
      %{id: assigns.id, mapId: assigns.map_id, mode: mode!(assigns, modes), modes: modes}
      |> DrawStyles.put(assigns)
      |> DrawToolbar.put(assigns, modes)
      |> Events.put(assigns, @events)
      |> Jason.encode!()

    assigns = assign(assigns, :config, config)

    # `data-features` is an expression of `@features` alone: LiveView sends it
    # to the browser only when they change.
    ~H"""
    <div
      id={@id}
      phx-hook="DrawHook"
      data-config={@config}
      data-features={Jason.encode!(@features || [])}
      style="display: none;"
    />
    """
  end

  # The modes to set up, as strings, each once.
  defp modes!(%{modes: [_ | _] = modes} = assigns) do
    names = Enum.map(modes, &name/1)

    if Enum.all?(names, &(&1 in @modes)) do
      Enum.uniq(names)
    else
      raise_modes(assigns)
    end
  end

  defp modes!(assigns), do: raise_modes(assigns)

  defp raise_modes(assigns) do
    raise ArgumentError,
          "#{tag(assigns)}: modes must be a non-empty list of #{list(@modes)} " <>
            "(atoms or strings), got: #{inspect(assigns.modes)}"
  end

  # The mode to draw in, as a string, or nil: also without `mode`.
  defp mode!(assigns, _modes) when not is_map_key(assigns, :mode), do: nil
  defp mode!(%{mode: nil}, _modes), do: nil

  defp mode!(%{mode: mode} = assigns, modes) do
    name = name(mode)

    cond do
      name in modes ->
        name

      name in @modes ->
        raise ArgumentError,
              "#{tag(assigns)}: mode is #{inspect(mode)}, which is not in its modes, " <>
                "#{list(modes)}: list it in modes, or give one of those"

      true ->
        raise ArgumentError,
              "#{tag(assigns)}: mode must be nil or one of its modes, #{list(@modes)}, " <>
                "got: #{inspect(mode)}"
    end
  end

  defp name(value) when is_binary(value), do: value

  defp name(value) when is_atom(value) and value not in [nil, true, false],
    do: Atom.to_string(value)

  defp name(_value), do: nil

  # Mode names as the atoms an application gives them as.
  defp list(names), do: Enum.map_join(names, ", ", &":#{&1}")

  defp tag(assigns), do: ~s(<.draw id="#{assigns[:id]}">)
end
