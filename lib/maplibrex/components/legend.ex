defmodule MaplibreX.Components.Legend do
  @moduledoc """
  A legend on the map: what each colour and symbol of the map means, said
  once, in a control in a corner of the map
  ([#177](https://github.com/CountlinkX-Solutions/maplibrex/issues/177)).

  ## Examples

      <.legend id="legend" map_id="map" position="bottom-left" title="Fleet">
        <:item color="#ef4444" label="Alert" />
        <:item color="#22c55e" shape={:line} label="On route" />
        <:item label="Vehicle"><.icon name="hero-truck" /></:item>
        <:gradient colors={["#fef3c7", "#b91c1c"]} from="0 km/h" to="120 km/h" label="Speed" />
      </.legend>

  The legend is rendered by the server: its entries are HTML, which LiveView
  patches when the assigns they come from change (a label, a colour, an
  entry added or removed), shown in a control on the map, as `<.control>`
  shows its slot. It looks like MapLibre's own controls with
  `maplibrex.css`, which applications import already, on a light basemap or
  a dark one.

  ## Keeping the legend and the layers in step

  A legend says what the `paint` of a layer draws, and the two are written
  apart: the colours of a `match` or a `step` expression are not read back
  into the legend. Write the palette once, in Elixir, and build both the
  layer's expression and the legend's entries from it, so that a colour
  changed in one place changes on the map and in the legend.

  For a colour by category, a `match` on a property of the features:

      defmodule MyAppWeb.FleetLive do
        use MyAppWeb, :live_view

        # The palette, once: the value of the "status" property, its colour, its label.
        @statuses [
          {"alert", "#ef4444", "Alert"},
          {"on_route", "#22c55e", "On route"},
          {"idle", "#94a3b8", "Idle"}
        ]

        def mount(_params, _session, socket) do
          {:ok, assign(socket, statuses: @statuses, status_color: status_color())}
        end

        # ["match", ["get", "status"], "alert", "#ef4444", "on_route", "#22c55e",
        #  "idle", "#94a3b8", "#64748b"]: the last colour is for any other status.
        defp status_color do
          pairs = Enum.flat_map(@statuses, fn {value, color, _label} -> [value, color] end)
          ["match", ["get", "status"]] ++ pairs ++ ["#64748b"]
        end

        def render(assigns) do
          ~H\"\"\"
          <.map id="map" class="h-96" />
          <.circle_layer
            id="vehicles"
            map_id="map"
            source_id="fleet"
            paint={%{"circle-color" => @status_color}}
          />
          <.legend id="legend" map_id="map" title="Status">
            <:item :for={{_value, color, label} <- @statuses} color={color} shape={:circle} label={label} />
          </.legend>
          \"\"\"
        end
      end

  For a colour by band of a number, a `step` scale: each band starts at its
  value, the first at none.

      @speeds [
        {nil, "#22c55e", "Under 50 km/h"},
        {50, "#f59e0b", "50 to 90 km/h"},
        {90, "#ef4444", "Over 90 km/h"}
      ]

      # ["step", ["get", "speed"], "#22c55e", 50, "#f59e0b", 90, "#ef4444"]
      defp speed_color do
        [{nil, first, _label} | bands] = @speeds
        ["step", ["get", "speed"], first] ++ Enum.flat_map(bands, fn {from, color, _label} -> [from, color] end)
      end

  with the legend's items built from `@speeds` as above. For a continuous
  scale, an `interpolate` expression, a `:gradient` entry takes the colours
  of its stops, in order: it spaces them evenly, so give `from` and `to` the
  values of the first and last stop.

  ## Collapsing

  With `collapsible`, the title is a button that collapses the legend to
  its title, and opens it again. It is a `<button>` in the heading, with
  `aria-expanded`: it takes the focus in the page's order and answers
  Enter and Space. Whether the legend is collapsed is kept in the browser,
  through LiveView patches and on a map rendered again, for as long as the
  component is on the page; it starts open.

  ## A long legend

  The controls of the two corners of one side of the map (top-left and
  bottom-left, top-right and bottom-right) share its height, and none is
  pushed out of the map. The controls of fixed size keep theirs:
  MapLibre's own, buttons, the legend's title, a layer switcher's button.
  The legend's list takes what they leave, less 10px between the corners,
  and scrolls inside, its title above it; at least two rows of it stay
  shown. With a layer switcher's open panel on the same side, the two
  share what is left evenly, and the one that needs less than its half
  gives the rest to the other. An entry reached with the keyboard is
  scrolled into view. The room is measured again after each patch, when
  the map resizes and when a corner of the map changes size (a switcher
  opening, a legend collapsing, a control added). The legend is also no
  wider than the map leaves beside the controls of the other side next to
  it, and at least 120px wide. On a small map, a phone's say, give the
  legend `collapsible`, so that the user can fold it away and use the map;
  a layer switcher's open panel is drawn over the other controls, the
  legend among them.

  At phone width, MapLibre's attribution control, in the bottom-right
  corner unless moved, opens on load across the bottom of a map 640px wide
  or less (also when compact: it closes at the first drag), and can cover
  the bottom of a control in the bottom-left corner. Put the legend in a
  top corner, or move the attribution to a corner the legend does not
  use: `<.map attribution_control={false}>` with an
  `<.attribution_control position="top-right" />` (see
  `MaplibreX.Components.AttributionControl`).

  ## Hiding and showing layers

  An item with `layers`, the ids of layers on the map, hides and shows
  them when it is pressed, in the browser, with no round trip:

      <.legend id="legend" map_id="map" title="Operation">
        <:item color="#ef4444" label="Zones" layers={["zones", "zone-outline"]} />
        <:item color="#22c55e" label="Routes" layers={["routes"]} visible={false} />
      </.legend>

  The item is then a `<button>` with `aria-pressed`: pressed while one of
  its layers is shown, dimmed while they are hidden. It takes the focus in
  the page's order, with a focus ring, and answers Enter and Space; a
  press hides all of its layers, or shows them all. `visible` (`true`
  unless given) is the state the item starts in: when the legend mounts,
  it gives its layers that visibility, unless the user chose one for them
  already, with another legend over the same layers, say.

  Only the layers listed are hidden and shown. A layer drawn from another
  layer's source is a layer of its own: the symbol layer of names on a
  `label_points` source (`"zones-labels"`), or a `<.trail>`. List it with
  its layer for the two to go together.

  The layers are any layers of the map with those ids: a layer component's
  (`<.fill_layer>`, `<.geojson_layer>`, `<.trail>`, `<.custom_layer>`,
  `<.flow_layer>`, ...) or one of the map's style. What the user chooses is
  MapLibre's `visibility` layout property, kept in the browser for each
  map: it applies to a layer that arrives later, and again after a map
  style change, a replaced source, a layer rendered again and a map
  rendered again with the same id. A layer component adds its layer with
  it, so a hidden layer is not drawn in between. An id with no layer on
  the map is kept without a message, and applies when the layer arrives.
  The layers of a `<.deckgl_layer>` are drawn by deck.gl, not as layers of
  the map with those ids: an item does not reach them.

  The choice and the LiveView. The user's choice stands while the LiveView
  gives the layer the same `visibility` in its `layout` (none given counts
  as `"visible"`), through every re-render. When the LiveView gives the
  layer another `visibility`, with a new assign or a command of
  `<.geojson_layer>` (`show/1`, `hide/1`, `layer:set_layout_property`),
  that replaces the choice, and the item shows it. A layer no item holds
  any longer (its item removed, the legend gone) gets back the
  `visibility` the LiveView gives it, or the one it had in the map's style.

  Two legends over the same layers stay in step: a press on one shows on
  the other.

  ## Events

  * `legend:layer_toggled` - the user pressed an item with `layers`:
    `%{"legend_id" => id, "layers" => layers, "visible" => visible}`, the
    item's layers and whether they are shown now. Pushed only when `events`
    names it; the layers are hidden or shown in the browser either way.
  """

  use Phoenix.Component

  alias MaplibreX.Components.Events

  @positions ~w(top-left top-right bottom-left bottom-right)
  @shapes [:square, :circle, :line]
  @events ~w(legend:layer_toggled)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a legend on the map.

  ## Attributes

  * `id` (required) - Unique identifier for the legend.
  * `map_id` (required) - ID of the map to put the legend on.
  * `position` - The corner of the map: `"top-left"`, `"top-right"`,
    `"bottom-left"` or `"bottom-right"`. Defaults to `"bottom-left"`. A new
    value moves the legend to that corner.
  * `title` - The legend's heading, an `<h2>` that names its list of
    entries. Optional.
  * `collapsible` - Whether the title is a button that collapses and opens
    the legend, in the browser (see "Collapsing" above). Defaults to
    `false`. It needs a `title`.
  * `events` - #{Events.doc(@events)}.

  The legend appears once its map is on the page, whether the map is
  rendered before or after it, and comes back on a map rendered again with
  the same id. Several controls in one corner are stacked in the order they
  come in the template, the first nearest the corner. A map style change
  leaves the legend alone.

  ## Slots

  * `item` - An entry: a swatch and what it means.
    * `label` (required) - What the swatch means.
    * `color` - The swatch's colour, a CSS colour such as `"#ef4444"`.
    * `shape` - How the colour is drawn: `:square` (the default), `:circle`
      or `:line`.
    * Its inner block, in place of `color`: the swatch, any HEEx (an icon,
      an image, an SVG), drawn as it is.
    * `layers` - The ids of the layers the item hides and shows when it is
      pressed (see "Hiding and showing layers" above): a non-empty list.
    * `visible` - The state an item with `layers` starts in: `true` (the
      default) or `false`. A new value from the LiveView gives the item's
      layers that visibility.
  * `gradient` - An entry for a continuous scale: a bar of colours.
    * `colors` (required) - Two or more CSS colours, drawn left to right in
      their order, evenly spaced.
    * `from`, `to` - The text under the left and right ends, such as
      `"0 km/h"`. Optional.
    * `label` - What the scale means. Optional.

  The entries are a list (`<ul>`), each an item of it: its `:item`s, in the
  order written, then its `:gradient`s, in the order written. (A template
  gives a component each slot as a list of its own, with nothing that tells
  how two slots were interleaved.) The swatches are hidden from assistive
  technology, which reads the labels.

  Anything else raises an `ArgumentError` when the legend renders: an item
  with no `label`, with neither `color` nor an inner block or with both, a
  `shape` other than those above, a colour that is not a non-empty string
  of one CSS value (no `;`, `{` or `}`), a gradient with fewer than two
  colours, `layers` that are not a non-empty list of ids, `visible` that is
  not a boolean or on an item without `layers`, a `position` that is not a
  corner, or `collapsible` without a `title`.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :position, :string, default: "bottom-left"
  attr :title, :string, default: nil
  attr :collapsible, :boolean, default: false
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"
  attr :rest, :global

  slot :item do
    attr :label, :string, required: true
    attr :color, :string
    attr :shape, :atom, values: @shapes
    attr :layers, :list
    attr :visible, :boolean
  end

  slot :gradient do
    attr :colors, :list, required: true
    attr :from, :string
    attr :to, :string
    attr :label, :string
  end

  def legend(assigns) do
    position!(assigns)
    title!(assigns)

    config =
      Events.put(
        %{id: assigns.id, mapId: assigns.map_id, position: assigns.position},
        assigns,
        @events
      )

    assigns =
      assigns
      |> assign(:config, Jason.encode!(config))
      |> assign(:heading?, assigns.title not in [nil, ""])
      |> assign(:items, Enum.map(assigns.item, &item!(&1, assigns)))
      |> assign(:gradients, Enum.map(assigns.gradient, &gradient!(&1, assigns)))

    ~H"""
    <div id={@id} phx-hook="LegendHook" data-config={@config} style="display: none;" {@rest}>
      <div id={"#{@id}-content"} class="maplibrex-legend">
        <h2 :if={@heading?} id={"#{@id}-title"} class="maplibrex-legend-title">
          <%= if @collapsible do %>
            <button
              type="button"
              class="maplibrex-legend-toggle"
              aria-expanded="true"
              aria-controls={"#{@id}-items"}
              data-legend-toggle
            >
              <span><%= @title %></span>
              <svg
                class="maplibrex-legend-chevron"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                focusable="false"
              ><path d="m6 9 6 6 6-6" /></svg>
            </button>
          <% else %>
            <%= @title %>
          <% end %>
        </h2>
        <ul
          id={"#{@id}-items"}
          class="maplibrex-legend-items"
          role="list"
          aria-labelledby={@heading? && "#{@id}-title"}
        >
          <li :for={item <- @items} class="maplibrex-legend-item">
            <%= if item.layers do %>
              <button
                type="button"
                class="maplibrex-legend-entry"
                aria-pressed={to_string(item.visible)}
                data-legend-layers={Jason.encode!(item.layers)}
                data-legend-visible={to_string(item.visible)}
              >
                <.entry item={item} />
              </button>
            <% else %>
              <.entry item={item} />
            <% end %>
          </li>
          <li :for={gradient <- @gradients} class="maplibrex-legend-gradient">
            <span :if={gradient.label} class="maplibrex-legend-label"><%= gradient.label %></span>
            <span
              class="maplibrex-legend-ramp"
              style={"background-image: linear-gradient(to right, #{Enum.join(gradient.colors, ", ")})"}
              aria-hidden="true"
            ></span>
            <span :if={gradient.from || gradient.to} class="maplibrex-legend-range">
              <span><%= gradient.from %></span>
              <span><%= gradient.to %></span>
            </span>
          </li>
        </ul>
      </div>
    </div>
    """
  end

  # An item's swatch and label, in its list item or in its toggle button.
  defp entry(assigns) do
    ~H"""
    <span
      class={
        if @item.slot,
          do: "maplibrex-legend-swatch maplibrex-legend-swatch-custom",
          else: "maplibrex-legend-swatch"
      }
      aria-hidden="true"
    >
      <%= if @item.slot do %>
        <%= render_slot(@item.slot) %>
      <% else %>
        <span
          class={"maplibrex-legend-shape maplibrex-legend-shape-#{@item.shape}"}
          style={"background-color: #{@item.color}"}
        ></span>
      <% end %>
    </span>
    <span class="maplibrex-legend-label"><%= @item.label %></span>
    """
  end

  defp position!(%{position: position}) when position in @positions, do: :ok

  defp position!(assigns) do
    fail!(
      assigns,
      "position must be one of #{Enum.map_join(@positions, ", ", &inspect/1)}, " <>
        "the corner of the map it goes in, got: #{inspect(assigns[:position])}"
    )
  end

  defp title!(%{collapsible: true, title: title} = assigns)
       when not is_binary(title) or title == "" do
    fail!(assigns, "collapsible needs a title, the text of the button that collapses the legend")
  end

  defp title!(_assigns), do: :ok

  # An item as the template renders it: its label, and its colour and shape
  # or its slot entry, whose inner block is the swatch.
  defp item!(item, assigns) do
    label = label!(item[:label], assigns)

    item
    |> swatch!(label, item[:color], item[:shape], assigns)
    |> Map.merge(toggle!(item, label, assigns))
  end

  # The layers an item hides and shows, and the state it starts in; none for an item without layers.
  defp toggle!(%{layers: layers} = item, _label, assigns) when layers != nil do
    unless is_list(layers) and layers != [] and Enum.all?(layers, &(is_binary(&1) and &1 != "")) do
      fail!(
        assigns,
        "layers must be a non-empty list of layer ids, such as [\"zones\"], got: #{inspect(layers)}"
      )
    end

    case Map.get(item, :visible, true) do
      visible when is_boolean(visible) ->
        %{layers: layers, visible: visible}

      visible ->
        fail!(assigns, "visible must be true or false, got: #{inspect(visible)}")
    end
  end

  defp toggle!(item, label, assigns) do
    if Map.get(item, :visible) != nil do
      fail!(
        assigns,
        "the item #{inspect(label)} has visible but no layers: visible is the state " <>
          "an item that hides and shows layers starts in"
      )
    end

    %{layers: nil, visible: true}
  end

  defp label!(label, _assigns) when is_binary(label) and label != "", do: label

  defp label!(label, assigns) do
    fail!(
      assigns,
      "every item needs a label, the text that says what its swatch means, got: #{inspect(label)}"
    )
  end

  # The inner block is the swatch, or the colour drawn in the shape.
  defp swatch!(%{inner_block: nil}, label, nil, _shape, assigns) do
    fail!(
      assigns,
      "the item #{inspect(label)} has no swatch: give it a color, " <>
        "or an inner block (an icon, an image, an SVG) to draw as it is"
    )
  end

  defp swatch!(%{inner_block: nil}, label, color, shape, assigns) do
    color!(color, assigns)
    %{label: label, slot: nil, color: color, shape: shape!(shape || :square, assigns)}
  end

  defp swatch!(item, label, nil, nil, _assigns),
    do: %{label: label, slot: item, color: nil, shape: nil}

  defp swatch!(_item, label, color, _shape, assigns) do
    attr = if color == nil, do: "shape", else: "color"

    fail!(
      assigns,
      "the item #{inspect(label)} has both #{attr} and an inner block: " <>
        "its swatch is a colour (color, with shape) or its inner block, not both"
    )
  end

  defp shape!(shape, _assigns) when shape in @shapes, do: shape

  defp shape!(shape, assigns) do
    fail!(assigns, "shape must be :square, :circle or :line, got: #{inspect(shape)}")
  end

  defp color!(color, assigns) do
    unless colour?(color) do
      fail!(
        assigns,
        ~s|color must be a CSS colour, one value such as "#ef4444" or "rgb(239 68 68)", | <>
          "got: #{inspect(color)}"
      )
    end
  end

  # One CSS value, which the legend puts in a `style` attribute: a non-empty
  # string with nothing that would end the declaration or the rule.
  defp colour?(color) do
    is_binary(color) and String.trim(color) != "" and not String.contains?(color, [";", "{", "}"])
  end

  defp gradient!(gradient, assigns) do
    colors = gradient[:colors]

    unless is_list(colors) and length(colors) >= 2 and Enum.all?(colors, &colour?/1) do
      fail!(
        assigns,
        ~s|colors must be a list of two or more CSS colours, such as ["#fef3c7", "#b91c1c"], | <>
          "got: #{inspect(colors)}"
      )
    end

    %{colors: colors, from: gradient[:from], to: gradient[:to], label: gradient[:label]}
  end

  defp fail!(assigns, message) do
    raise ArgumentError, ~s(<.legend id="#{assigns[:id]}">: #{message})
  end
end
