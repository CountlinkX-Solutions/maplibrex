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
  """

  use Phoenix.Component
  alias MaplibreX.Components.{Cursor, Events}
  alias Phoenix.LiveView.JS

  @valid_types ~w(fill line circle symbol heatmap fill-extrusion)

  # The events this component can push; `events` takes these names (#45).
  @events ~w(layer:feature_clicked layer:feature_mouseenter layer:feature_mouseleave layer:source_loaded)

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
    `promoteId`. Feature state then addresses a feature by that property:
    `map.setFeatureState({source: "<id>-source", id: feature.properties.uuid}, ...)`.
    It excludes `generate_id`, which numbers the features in order, so that
    their ids change with the data: giving both raises an `ArgumentError`.
    The ids it gives also let the layer give the map only what changed in
    new `data` (see "Updating part of the data").
  * `events` - #{Events.doc(@events)}
  * `cursor` - #{Cursor.doc()}

  ## Slots

  None - This component has no slots

  ## Events

  The layer emits the following events:

  * `layer:feature_clicked` - Fired when a feature is clicked
  * `layer:feature_mouseenter` - Fired when mouse enters a feature
  * `layer:feature_mouseleave` - Fired when mouse leaves a feature
  * `layer:source_loaded` - Fired once, with `sourceId`, the first time the
    layer's own source has loaded (not again on a map rendered again with
    the same id)

  Every event identifies the layer with `"layer_id"`, the same key the other
  layer components use. `"layerId"` carries the same value and is kept for
  compatibility with code written against 0.1.0.

  ## Updates

  The component owns a GeoJSON source, `"<id>-source"`, and the layer drawing
  it. Both follow every attribute. New `data`, turning `cluster` on, and new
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

  Each one dispatches a DOM event to the layer's element, which its hook
  handles: `maplibrex:layer_set_paint_property`,
  `maplibrex:layer_set_layout_property`, `maplibrex:layer_set_filter` or
  `maplibrex:layer_set_data`, with the payload of the server command of the
  same name below as its `detail`. Your own JavaScript can dispatch them too.

  From the server, push the same commands with `Phoenix.LiveView.push_event/3`:
  `layer:set_paint_property` (`layer_id`, `property`, `value`),
  `layer:set_layout_property` (the same), `layer:set_filter` (`layer_id`,
  `filter`) and `layer:set_data` (`layer_id`, `data`). One more is pushed
  from the server only: `layer:update_data` (`layer_id`, `add`, `update`,
  `remove`), for part of the data (see "Updating part of the data").

  What a command sets, from either side, is kept on top of the rendered
  attributes, so it survives style changes and re-renders that leave that
  property alone; a re-render that changes the same property, or a later
  command, wins. A `nil` value resets the property to its default.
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

  def geojson_layer(assigns) do
    # Validate layer type
    unless assigns.type in @valid_types do
      raise ArgumentError,
            "Invalid layer type: #{assigns.type}. Must be one of: #{Enum.join(@valid_types, ", ")}"
    end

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

    config = config |> Events.put(assigns, @events) |> Cursor.put(assigns, :geojson_layer)
    assigns = assign(assigns, :config, Jason.encode!(config))

    # `data-geojson` is an expression of `@data` alone: LiveView evaluates it,
    # and sends it to the browser, only when `data` changes (#47).
    ~H"""
    <div
      id={@id}
      phx-hook="GeoJSONLayerHook"
      data-config={@config}
      data-geojson={encode_data!(@data)}
      style="display: none;"
      {@rest}
    />
    """
  end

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

  # The DOM event the layer's hook takes for `name`, dispatched to its
  # element with the payload of the `layer:<name>` server command (#22).
  defp command(layer_id, name, payload) do
    JS.dispatch("maplibrex:layer_#{name}",
      to: "##{layer_id}",
      detail: Map.put(payload, :layer_id, layer_id)
    )
  end
end
