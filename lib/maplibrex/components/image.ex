defmodule MaplibreX.Components.Image do
  @moduledoc """
  An image of your own on the map, for symbol layers to draw: an icon per
  vehicle type, per geofence category or per alert state, drawn by the map
  itself for thousands of features, where HTML markers would be too many.

  The component registers the image on the map `map_id` under its `id`
  (MapLibre's `map.addImage`), and a symbol layer names it in its
  `icon-image` layout property, as it names an image of the style's
  sprite. The image comes from a `url`, or is one of the library's
  animated images (`animation`). Nothing is rendered in the page.

  ## Example: a fleet

  One icon per vehicle type, turned to each vehicle's heading, and a
  pulsing dot under each vehicle with an alert:

      <.map id="fleet-map" center={[-3.7, 40.42]} zoom={12}>
        <.image id="truck" map_id="fleet-map" url="/images/truck.png" pixel_ratio={2} />
        <.image id="van" map_id="fleet-map" url="/images/van.svg" width={32} height={32} pixel_ratio={2} />
        <.image id="alert" map_id="fleet-map" animation={:pulse} color="#ef4444" size={72} pixel_ratio={2} />
        <.geojson_layer
          id="vehicles"
          map_id="fleet-map"
          type="symbol"
          data={@fleet}
          layout={%{
            "icon-image" => ["match", ["get", "kind"], "van", "van", "truck"],
            "icon-rotate" => ["get", "heading"],
            "icon-rotation-alignment" => "map",
            "icon-allow-overlap" => true
          }}
        />
        <.geojson_layer
          id="alerts"
          map_id="fleet-map"
          type="symbol"
          data={@fleet}
          filter={["get", "alert"]}
          before_id="vehicles"
          layout={%{"icon-image" => "alert", "icon-allow-overlap" => true}}
        />
      </.map>

  `@fleet` is a GeoJSON FeatureCollection whose features have a `kind`, a
  `heading` and an `alert` flag in their properties. The first layer draws
  each vehicle with the image its `kind` names, and turns it to its
  heading, in degrees clockwise from north (`"icon-rotation-alignment" =>
  "map"` keeps the heading relative to north when the map rotates). The
  second draws the pulse under the vehicles whose `alert` is true. A single
  layer can also switch between images: `"icon-image" => ["case", ["get",
  "alert"], "alert", "truck"]`.

  ## One icon in any colour: `sdf`

  An image with `sdf` is a shape that the layer paints with `icon-color`
  (and `icon-halo-color`), so one icon serves every state:

      <.image id="pin" map_id="fleet-map" url="/images/pin.png" sdf />

      <.geojson_layer
        id="stops"
        map_id="fleet-map"
        type="symbol"
        data={@stops}
        layout={%{"icon-image" => "pin", "icon-allow-overlap" => true}}
        paint={%{
          "icon-color" => ["match", ["get", "status"], "late", "#dc2626", "on_time", "#16a34a", "#6b7280"],
          "icon-halo-color" => "#ffffff",
          "icon-halo-width" => 1
        }}
      />

  MapLibre reads an `sdf` image as a signed distance field: its alpha
  channel is the shape, and its colours are ignored. A plain icon with a
  transparent background, white or black on it, works as such a shape;
  its edges are sharper when made as a distance field.

  ## The image

  - `url` is fetched by the browser: a URL of the page's origin, or one on
    another origin that allows it with CORS (`Access-Control-Allow-Origin`).
    A PNG, JPEG or WebP image is loaded by MapLibre's own loader, through
    the map's `transformRequest`, at its own size.
  - An SVG has no size in pixels for the map: give it `width` and `height`,
    and the browser draws it at that size. `width` and `height` work for
    any image (a PNG is then scaled to that size); such an image is loaded
    by the browser itself, so `transformRequest` does not apply to it. An
    SVG URL (one whose path ends in `.svg`, or a `data:image/svg+xml` URL)
    without them raises an `ArgumentError`.
  - `pixel_ratio` is how many pixels of the image make one CSS pixel on
    the map, as in MapLibre: an image of 64 by 64 pixels with
    `pixel_ratio={2}` is drawn 32 by 32 CSS pixels wide (at
    `"icon-size" => 1`), and sharp on screens with two device pixels per
    CSS pixel. `width` and `height` are the size in CSS pixels: an SVG with
    `width={32}`, `height={32}` and `pixel_ratio={2}` is drawn on 64 by 64
    pixels, and shows 32 by 32 CSS pixels wide.

  ## Animated images: `animation`

  `animation={:pulse}` draws the pulsing dot of MapLibre's "add an animated
  icon" example in place of an image from a URL: a dot of `color` with a
  white rim, and a halo that grows from it to the edge of the image and
  fades out, once every `period` milliseconds. The image is `size` CSS
  pixels on each side (the dot is 30% of it, the halo grows to all of it),
  drawn on `size` times `pixel_ratio` pixels:

      <.image id="live" map_id="fleet-map" animation={:pulse} color="#2563eb" size={48} period={1500} pixel_ratio={2} />

  The defaults are `color="#3FB1CE"`, `size={64}` and `period={1000}`;
  `color` is in hexadecimal (`"#rgb"`, `"#rgba"`, `"#rrggbb"` or
  `"#rrggbbaa"`). MapLibre draws the image again for each frame that shows
  it, and the map repaints continuously while a layer draws it: the map
  rests again once no layer does (the layer removed, its features filtered
  out or out of view). For visitors who ask for less motion
  (`prefers-reduced-motion: reduce`), the pulse is drawn still and the map
  does not repaint for it; it follows the setting if it changes while the
  page is open. `:pulse` is the only animation; `url`, `width`, `height`
  and `sdf` are for images from a URL, so giving them with `animation`
  raises an `ArgumentError`, as do `color`, `size` and `period` without
  it. Images animated in other ways are drawn with MapLibre's own API
  (`StyleImageInterface`), from your JavaScript.

  ## Before the image loads, and if it cannot

  The image is on the map under its `id` from the start: a transparent
  placeholder until its pixels have loaded, then the image. A layer that
  names it draws nothing for it meanwhile, and shows it once it is in;
  MapLibre does not report it missing. An image that cannot be loaded (a
  wrong URL, a server that does not allow CORS, a file the browser cannot
  decode) is logged in the browser console, once, pushed as `image:error`
  when asked for, and stays transparent.

  Render the image in the same template as the layers that name it, in
  either order, before or after the map. An image that arrives in a later
  render than a layer that names it is still shown once it is on the map,
  but MapLibre warns in the browser console that it was missing until then.

  ## Updates

  `url`, `width`, `height`, `sdf`, `pixel_ratio`, `animation` and its
  options follow the assigns: the image on the map is replaced, and the
  layers that name it show the new one. While a new `url` loads, the image
  it replaces stays on the map. A new `sdf` or `pixel_ratio` applies to the
  image already loaded, without loading it again (an image drawn at
  `width` and `height` is drawn again for a new `pixel_ratio`). A new
  `color` or `period` changes the animation from its next frame. `id` and
  `map_id` are read when the component is first rendered.

  ## Placement

  The image comes back after a style change made through the map component
  (a new `style`, `MaplibreX.Components.Map.set_style/2` or the
  `map:set_style` event), before the layers that name it are drawn, and on
  a `<.map>` rendered again under its id, from the pixels it has, without
  loading them again. When the component is removed, the image goes. An
  image with the same name already on the map, from the style's sprite or
  your own code, is taken over: it gets the new pixels when they have its
  size, and stays on the map when the component goes; a warning in the
  browser console says so.

  ## Events

  The image pushes only the events its `events` attribute names, none
  without it:

  * `"image:error"` - the image could not be loaded:
    `%{"image_id" => id, "url" => url, "error" => message}`.

  For example:

      def handle_event("image:error", %{"image_id" => id, "error" => message}, socket) do
        {:noreply, put_flash(socket, :error, "Icon \#{id}: \#{message}")}
      end
  """

  use Phoenix.Component
  alias MaplibreX.Components.Events

  # The events this component can push; `events` takes these names (#45).
  @events ~w(image:error)

  @doc false
  def __events__, do: @events

  @doc """
  Renders an image.

  ## Attributes

  * `id` (required) - The image's name on the map, which layers give in
    `icon-image`; also the id of the component's element. Read at mount.
  * `map_id` (required) - ID of the map to put the image on. Read at mount.
  * `url` - The URL of the image: PNG, JPEG, WebP, or SVG with `width` and
    `height`. A `url` or an `animation` is required, and not both.
  * `width`, `height` - The size to draw the image at, in CSS pixels:
    positive integers, both or neither. Needed for an SVG.
  * `sdf` - `true` for an image a layer paints with `icon-color`; `false`
    by default.
  * `animation` - `:pulse`, an animated image instead of a `url`; see
    Animated images above.
  * `color` - The pulse's colour, in hexadecimal; `"#3FB1CE"` by default.
  * `size` - The pulse's side, in CSS pixels: an integer from 1 to 512; 64
    by default.
  * `period` - Milliseconds per pulse: a number over 0; 1000 by default.
  * `pixel_ratio` - Pixels of the image per CSS pixel on the map: a number
    over 0, 1 by default.
  * `events` - #{Events.doc(@events)}

  An attribute with an invalid value raises an `ArgumentError` when the
  component renders, naming it and the value given.

  ## Events

  * `image:error` - The image could not be loaded; see Events above.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :url, :string, default: nil
  attr :width, :integer, default: nil
  attr :height, :integer, default: nil
  attr :sdf, :boolean, default: false
  attr :animation, :atom, default: nil, doc: "`:pulse`"
  attr :color, :string, default: nil
  attr :size, :integer, default: nil
  attr :period, :any, default: nil, doc: "milliseconds, a number over 0"
  attr :pixel_ratio, :any, default: 1, doc: "a number over 0"
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"

  # The built-in animations, and the defaults of their options (#123). The
  # browser draws each one (assets/js/maplibrex/images/animations.ts).
  @animations %{pulse: %{color: "#3FB1CE", size: 64, period: 1000}}
  @animation_options [:color, :size, :period]
  @max_size 512

  def image(assigns) do
    tag = ~s(<.image id="#{assigns.id}">)

    config =
      %{
        id: assigns.id,
        mapId: assigns.map_id,
        sdf: sdf!(assigns.sdf, tag),
        pixelRatio: pixel_ratio!(assigns.pixel_ratio, tag)
      }
      |> Map.merge(source!(assigns, tag))

    # `assign/3`, not `Map.put/3`: LiveView sends a re-rendered `data-config`
    # only when it knows `config` changed (#34).
    assigns = assign(assigns, :config, Jason.encode!(Events.put(config, assigns, @events)))

    ~H"""
    <div id={@id} phx-hook="ImageHook" data-config={@config} style="display:none;" />
    """
  end

  # What the image is drawn from: `url` (with `width` and `height`), or `animation`.
  defp source!(%{url: nil, animation: nil} = assigns, tag) do
    raise ArgumentError,
          "#{tag}: needs a url or an animation, got: url nil, animation nil#{options_given(assigns)}"
  end

  defp source!(%{url: url, animation: nil} = assigns, tag) do
    for name <- @animation_options, value = assigns[name], value != nil do
      raise ArgumentError,
            "#{tag}: #{name} is an option of an animation, such as animation={:pulse}, " <>
              "and this image has a url, got: #{name} #{inspect(value)}"
    end

    url = url!(url, tag)
    Map.merge(%{url: url}, size!(assigns.width, assigns.height, url, tag))
  end

  defp source!(%{url: nil, animation: animation} = assigns, tag) do
    if assigns.width != nil or assigns.height != nil do
      raise ArgumentError,
            "#{tag}: width and height are for an image from a url, and this one has an animation, " <>
              "whose size is size, got: width #{inspect(assigns.width)}, height #{inspect(assigns.height)}"
    end

    if assigns.sdf == true do
      raise ArgumentError,
            "#{tag}: sdf is for an image from a url, and an animation draws its own colours, " <>
              "got: sdf true with animation #{inspect(animation)}"
    end

    %{animation: animation!(animation, assigns, tag)}
  end

  defp source!(%{url: url, animation: animation}, tag) do
    raise ArgumentError,
          "#{tag}: takes a url or an animation, not both, " <>
            "got: url #{inspect(url)}, animation #{inspect(animation)}"
  end

  defp options_given(assigns) do
    case for name <- @animation_options, assigns[name] != nil, do: name do
      [] ->
        ""

      names ->
        " (#{Enum.join(names, ", ")} are options of an animation, such as animation={:pulse})"
    end
  end

  defp animation!(name, assigns, tag) do
    case @animations do
      %{^name => defaults} ->
        %{
          type: Atom.to_string(name),
          color: color!(option(assigns, defaults, :color), tag),
          size: animation_size!(option(assigns, defaults, :size), tag),
          period: period!(option(assigns, defaults, :period), tag)
        }

      _ ->
        raise ArgumentError,
              "#{tag}: animation must be one of " <>
                "#{@animations |> Map.keys() |> Enum.sort() |> Enum.map_join(", ", &inspect/1)}, " <>
                "got: #{inspect(name)}"
    end
  end

  # The option `key` given, or the animation's default for it.
  defp option(assigns, defaults, key) do
    case assigns[key] do
      nil -> defaults[key]
      value -> value
    end
  end

  defp color!(color, tag) do
    if is_binary(color) and
         Regex.match?(~r/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, color) do
      color
    else
      raise ArgumentError,
            "#{tag}: color must be a colour in hexadecimal " <>
              ~s|("#rgb", "#rgba", "#rrggbb" or "#rrggbbaa"), got: #{inspect(color)}|
    end
  end

  defp animation_size!(size, _tag) when is_integer(size) and size >= 1 and size <= @max_size,
    do: size

  defp animation_size!(other, tag) do
    raise ArgumentError,
          "#{tag}: size must be an integer from 1 to #{@max_size}, CSS pixels, got: #{inspect(other)}"
  end

  defp period!(period, _tag) when is_number(period) and period > 0, do: period

  defp period!(other, tag) do
    raise ArgumentError,
          "#{tag}: period must be a number over 0, milliseconds, got: #{inspect(other)}"
  end

  defp url!(url, _tag) when is_binary(url) and url != "", do: url

  defp url!(other, tag) do
    raise ArgumentError,
          "#{tag}: url must be the URL of the image, a non-empty string, got: #{inspect(other)}"
  end

  defp size!(nil, nil, url, tag) do
    if svg?(url) do
      raise ArgumentError,
            "#{tag}: an SVG has no size in pixels for the map: give it width and height, " <>
              "in CSS pixels, got the url #{inspect(url)} without them"
    end

    %{}
  end

  defp size!(width, height, _url, _tag)
       when is_integer(width) and width > 0 and is_integer(height) and height > 0,
       do: %{width: width, height: height}

  defp size!(width, height, _url, tag) when is_nil(width) or is_nil(height) do
    raise ArgumentError,
          "#{tag}: width and height go together: give both or neither, " <>
            "got: width #{inspect(width)}, height #{inspect(height)}"
  end

  defp size!(width, height, _url, tag) do
    raise ArgumentError,
          "#{tag}: width and height must be positive integers, CSS pixels, " <>
            "got: width #{inspect(width)}, height #{inspect(height)}"
  end

  # An SVG URL: a `data:image/svg+xml` URL, or one whose path ends in `.svg`.
  defp svg?(url) do
    String.starts_with?(String.downcase(url), "data:image/svg+xml") or
      case URI.parse(url).path do
        path when is_binary(path) -> String.ends_with?(String.downcase(path), ".svg")
        nil -> false
      end
  end

  defp sdf!(nil, _tag), do: false
  defp sdf!(sdf, _tag) when is_boolean(sdf), do: sdf

  defp sdf!(other, tag) do
    raise ArgumentError, "#{tag}: sdf must be true or false, got: #{inspect(other)}"
  end

  defp pixel_ratio!(nil, _tag), do: 1
  defp pixel_ratio!(ratio, _tag) when is_number(ratio) and ratio > 0, do: ratio

  defp pixel_ratio!(other, tag) do
    raise ArgumentError, "#{tag}: pixel_ratio must be a number over 0, got: #{inspect(other)}"
  end
end
