defmodule MaplibreX.Components.Draw do
  @moduledoc """
  Lets the user draw and edit shapes on the map, such as the geofences of a
  fleet, and sends them to the LiveView as GeoJSON features.

  The drawing is done by [Terra Draw](https://terradraw.io), which MapLibre
  uses in its own examples. The component has no toolbar of its own: the
  LiveView sets `mode` from its own buttons, such as `<.control_button>`s
  in a `<.control_group>` on the map (see A toolbar, below).

      <.draw
        id="geofences"
        map_id="map"
        mode={@mode}
        modes={[:polygon, :rectangle, :circle, :select]}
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

  Escape gives up the shape being drawn. `modes` lists the modes the
  component sets up, and `mode` takes one of them; the select mode edits the
  shapes of the drawing modes listed with it.

  A new `mode` applies to the drawing as it is: the shapes stay, and only a
  shape still being drawn is given up. The shapes also stay through a map
  style change and on a map rendered again under the same id. They are kept
  in the browser: a LiveView that wants them after a reload keeps them from
  the events below.

  ## Events

  The component pushes, as its `events` ask:

  * `draw:created` - The user finished drawing a shape
  * `draw:updated` - The user edited a shape in the select mode, once the
    edit ends: a drag released, a corner deleted. A drag pushes once, at
    its end, not as the pointer moves
  * `draw:deleted` - The user deleted a shape

  Each payload is `%{"draw_id" => id, "feature" => feature}`: the component's
  id, and the shape as a GeoJSON feature, as it is after the edit, or as it
  was when it was deleted. Its `"id"` is the id Terra Draw gave it, a UUID
  that stays the same through its edits. Its `"properties"` hold `"mode"`,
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
  corners, a line a `LineString` and a point a `Point`.

  ## A toolbar

  The application draws the buttons that set the mode, anywhere on its page.
  On the map, `<.control_button>`s in a `<.control_group>` make a toolbar
  like MapLibre's own controls. Here a second click on the active button
  stops drawing:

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

  The guard keeps a mode the component does not have, sent by a crafted
  click, from reaching it: it raises on one when it renders.

  ## On the map

  Terra Draw draws the shapes with GeoJSON sources and layers of its own,
  named after the component's `id`: the sources `<id>-polygon`,
  `<id>-linestring` and `<id>-point`, and the layers `<id>-polygon`,
  `<id>-polygon-outline`, `<id>-linestring`, `<id>-point` and
  `<id>-point-marker`, so the `id` must not be the id of another component
  on the map. They go on top of the map's layers, in Terra Draw's own
  colours, and back on top after a style change. The component can come
  before or after its map. Several `<.draw>` on one map each draw and edit
  their own shapes; give a mode to one at a time, as each one in a mode
  answers the clicks on the map.

  While a mode draws, Terra Draw shows its cursor over the map. A layer
  with a `cursor`, or one that asks for a `layer:feature_*` event, shows
  its own over its features, and the drawing's comes back as the pointer
  leaves them.
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(draw:created draw:updated draw:deleted)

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
    is. Anything else raises an `ArgumentError`
  * `modes` - The modes to set up, as atoms or strings: a non-empty list of
    `:polygon`, `:rectangle`, `:circle`, `:line`, `:point` and `:select`.
    Defaults to all of them. A new list sets the drawing up again with the
    shapes drawn so far; a shape of a mode no longer listed is hidden until
    its mode is listed again. Anything else raises an `ArgumentError`
  * `events` - #{Events.doc(@events)}

  ## Events

  * `draw:created` - The user finished drawing a shape
  * `draw:updated` - The user edited a shape, once the edit ends
  * `draw:deleted` - The user deleted a shape

  Each with `%{"draw_id" => id, "feature" => feature}`; see the module docs.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :mode, :any, default: nil, doc: "a mode of `modes`, or `nil` for none"

  attr :modes, :list,
    default: [:polygon, :rectangle, :circle, :line, :point, :select],
    doc: "the modes to set up"

  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def draw(assigns) do
    modes = modes!(assigns)

    config =
      %{id: assigns.id, mapId: assigns.map_id, mode: mode!(assigns, modes), modes: modes}
      |> Events.put(assigns, @events)
      |> Jason.encode!()

    assigns = assign(assigns, :config, config)

    ~H"""
    <div id={@id} phx-hook="DrawHook" data-config={@config} style="display: none;" />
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

  # The mode to draw in, as a string, or nil.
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
