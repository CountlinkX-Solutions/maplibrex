defmodule MaplibreX.Components.GeolocateControl do
  @moduledoc """
  Geolocate control component for MapLibre maps in Phoenix LiveView.

  This component adds a geolocate button that allows users to find their current location
  and optionally track their movement in real-time.

  ## Examples

  Basic geolocate control:

      <.geolocate_control
        id="geolocate-1"
        map_id="my-map"
        position="top-right"
      />

  With tracking enabled:

      <.geolocate_control
        id="geolocate-1"
        map_id="my-map"
        position="top-right"
        track_user_location={true}
        show_accuracy_circle={true}
        show_user_heading={true}
      />

  With custom fit bounds options:

      <.geolocate_control
        id="geolocate-1"
        map_id="my-map"
        position="top-right"
        fit_bounds_options={%{maxZoom: 15, padding: 50}}
      />

  The control asks the device for its most accurate position (GPS where it
  has one). A position of normal accuracy comes sooner and uses less
  battery:

      <.geolocate_control
        id="geolocate-1"
        map_id="my-map"
        position_options={%{enableHighAccuracy: false}}
      />

  ## Events

  The geolocate control pushes only the events its `events` attribute names, none
  without it. With `events={["geolocate:location_found", "geolocate:location_error", "geolocate:tracking_started", "geolocate:tracking_stopped", "geolocate:user_location_updated"]}`,
  the LiveView handles them like this:

      def handle_event("geolocate:location_found", %{"coords" => coords}, socket) do
        # coords = %{"latitude" => lat, "longitude" => lng, "accuracy" => meters, ...}
        IO.inspect(coords, label: "User location found")
        {:noreply, socket}
      end

      def handle_event("geolocate:location_error", %{"code" => code, "message" => msg}, socket) do
        IO.inspect({code, msg}, label: "Geolocation error")
        {:noreply, socket}
      end

      def handle_event("geolocate:tracking_started", _params, socket) do
        IO.puts("Location tracking started")
        {:noreply, socket}
      end

      def handle_event("geolocate:tracking_stopped", _params, socket) do
        IO.puts("Location tracking stopped")
        {:noreply, socket}
      end

      def handle_event("geolocate:user_location_updated", %{"coords" => coords}, socket) do
        IO.inspect(coords, label: "User location updated")
        {:noreply, socket}
      end

  `coords` is the position the browser gave MapLibre, as the Geolocation
  API reports it: `"latitude"` and `"longitude"` in degrees, `"accuracy"` in
  meters, `"altitude"` and `"altitudeAccuracy"` in meters, `"heading"` in
  degrees clockwise from true north and `"speed"` in meters per second (each
  of these four `nil` when the device does not know it), and `"timestamp"`,
  in milliseconds since the epoch.
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  @valid_positions ~w(top-left top-right bottom-left bottom-right)

  # The events this component can push; `events` takes these names (#45).
  @events ~w(geolocate:location_found geolocate:location_error geolocate:tracking_started geolocate:tracking_stopped geolocate:user_location_updated)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a geolocate control component.

  ## Attributes

  After mount, the control follows a change to any of these attributes
  except `id` and `map_id`, which are read when it mounts only; each entry
  says what a change does.

  * `id` (required) - Unique identifier for the control
  * `map_id` (required) - ID of the map to attach to
  * `position` - Position of the control. One of: `#{inspect(@valid_positions)}`. Defaults to `"top-right"`.
    A new value moves the control to that corner, still tracking if it was
  * `track_user_location` - If true, the control will actively track user's location. Defaults to `false`.
    MapLibre reads it only when it creates the control, so a new value
    replaces the control with a new one, in the same place. A control that
    was following the user goes on following: its replacement starts
    tracking as soon as MapLibre has set it up, with no event for the swap;
    one that stops tracking because `track_user_location` became `false`
    pushes `geolocate:tracking_stopped`
  * `show_accuracy_circle` - Show a circle representing location accuracy. Defaults to `true`.
    A new value replaces the control, as `track_user_location` does
  * `show_user_location` - Show the user's location as a dot on the map, as
    long as the control has one. Defaults to `true`. A new value replaces
    the control, as `track_user_location` does
  * `show_user_heading` - Meant to show the user's heading. Defaults to `true`.
    MapLibre GL JS 5 and 6 have no heading display, so it has no effect. (It
    used to hide the location dot when `false`; use `show_user_location`
    for that.)
  * `fit_bounds_options` - Options for fitting map bounds when location is found. Map with keys like `maxZoom`, `padding`.
    Without it (or with `%{}`), MapLibre's own, `%{maxZoom: 15}`. Given, it
    replaces them, as in MapLibre: `%{padding: 50}` has no maximum zoom.
    A new value applies to the next location found
  * `position_options` - Options for the browser's position requests (the
    Geolocation API's `PositionOptions`): `enableHighAccuracy`, `timeout`
    (milliseconds) and `maximumAge` (milliseconds). Without it (or with
    `%{}`), `%{enableHighAccuracy: true, timeout: 6000, maximumAge: 0}`:
    the most accurate position the device has, and MapLibre's timeout and
    maximum age. Each key given replaces its default, and the others keep
    theirs, so `%{enableHighAccuracy: false}` asks for a position of normal
    accuracy and keeps the 6 second timeout. A new value applies to the
    next position request: a control already tracking the user keeps the
    options it started with until it starts again
  * `events` - #{Events.doc(@events)}

  The control appears once its map is on the page, whether the map is
  rendered before or after it, and comes back on a map rendered again with
  the same id. Several controls in one corner are stacked in the order they
  come in the template, the first nearest the corner, also after one of
  them changes or moves. A map style change leaves the control alone.

  ## Events

  * `geolocate:location_found` - Fired when user's location is found, with
    `coords` (see the module documentation); for every position, also while
    tracking
  * `geolocate:location_error` - Fired when there's an error getting location,
    with `code` and `message`
  * `geolocate:tracking_started` - Fired when location tracking starts: the
    camera follows the user's location
  * `geolocate:tracking_stopped` - Fired when location tracking stops, or the
    camera stops following the user's location because the user moved the map
  * `geolocate:user_location_updated` - Fired for every position while the
    control tracks the user's location (`track_user_location`), also while
    the camera no longer follows it, with the same `coords` as
    `geolocate:location_found`
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :position, :string, default: "top-right", values: @valid_positions
  attr :track_user_location, :boolean, default: false
  attr :show_accuracy_circle, :boolean, default: true
  attr :show_user_heading, :boolean, default: true
  attr :show_user_location, :boolean, default: true
  attr :fit_bounds_options, :map, default: nil
  attr :position_options, :map, default: nil
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  def geolocate_control(assigns) do
    # Validate position
    unless assigns.position in @valid_positions do
      raise ArgumentError,
            "Invalid position #{inspect(assigns.position)}. Must be one of: #{inspect(@valid_positions)}"
    end

    # Build configuration
    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        position: assigns.position,
        trackUserLocation: assigns.track_user_location,
        showAccuracyCircle: assigns.show_accuracy_circle,
        showUserHeading: assigns.show_user_heading,
        showUserLocation: assigns.show_user_location
      }
      |> put_options(:fitBoundsOptions, assigns.fit_bounds_options)
      |> put_options(:positionOptions, assigns.position_options)

    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div
      id={@id}
      phx-hook="GeolocateControlHook"
      data-config={@config}
      style="display: none;"
    />
    """
  end

  # Options the template does not give, or gives empty, are not sent, so
  # that MapLibre's own apply (#76).
  defp put_options(config, _key, options) when options in [nil, %{}], do: config
  defp put_options(config, key, options), do: Map.put(config, key, options)
end
