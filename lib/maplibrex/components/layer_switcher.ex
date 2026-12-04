defmodule MaplibreX.Components.LayerSwitcher do
  @moduledoc """
  A layer switcher on the map: a control that lets the user choose what the
  map shows, a base map and the overlays on it
  ([#206](https://github.com/CountlinkX-Solutions/maplibrex/issues/206)).

  ## Examples

      <.layer_switcher id="layers" map_id="map" position="top-right" remember>
        <:base label="Streets" style="https://example.com/streets.json" />
        <:base label="Satellite" style="https://example.com/satellite.json" />
        <:overlay label="Zones" layers={["zones", "zone-outline"]} group="Operation" />
        <:overlay label="Routes" layers={["routes"]} group="Operation" />
        <:overlay label="Traffic" layers={["traffic"]} visible={false} />
      </.layer_switcher>

  The switcher is a button with a layers icon, in a corner of the map, that
  opens a panel: the bases, of which one is shown at a time, and the
  overlays, any number at a time. It looks like MapLibre's own controls
  with `maplibrex.css`, which applications import already. The panel opens
  away from the edge of the map: below the button in a top corner, above
  it in a bottom one. It shares the height of the map with the other
  controls of its side, as a legend does (see "A long legend" in
  `MaplibreX.Components.Legend`): it takes what the controls of fixed size
  leave, the switcher's button among them, at least three rows, shared
  evenly with a legend's list on the same side, and a longer panel scrolls
  inside, an entry reached with the keyboard scrolled into view. Opening
  and closing it gives a legend on the same side less room, or more. The
  open panel is drawn over the other controls of the map, and the corner
  of the switcher above the other corners, so that no control of theirs
  covers its button; on a small map, a `collapsible` legend keeps the map
  usable. The same section says how to keep MapLibre's attribution, at
  phone width, off a bottom corner.

  The browser owns the choice: the user picks a base and turns overlays on
  and off with no round trip. The LiveView hears of it through the events
  below, when it asks for them, and can still set the map's `style` and
  its layers' `visibility` itself (see "The choice and the LiveView").

  ## Bases

  A base is a style of the map: `style` takes what `<.map style>` takes, a
  URL or a style map. Choosing one changes the map's style the way
  `map:set_style` does, which the library's layers, sources, markers,
  feature state and the overlays' visibility come through. The base shown
  as chosen at first is the one whose `style` equals the style the map was
  given; none when none does. A change of base is a change of the map's
  style, so a shape the user is drawing with `<.draw>` at that moment is
  given up, with `draw:cancelled`, as on any change of style.

  ## Overlays

  An overlay hides and shows its `layers`, the ids of layers on the map (a
  layer component's or one of the map's style), as an item of
  `MaplibreX.Components.Legend` with `layers` does, through the same
  record of the visibility the user chose: a layer that arrives later gets
  it, and it holds through re-renders, style changes, a replaced source, a
  layer rendered again and a map rendered again. A legend and a switcher
  over the same layers stay in step. `visible` (`true` unless given) is the
  state an overlay starts in: when the switcher mounts, it gives its
  layers that visibility, unless the user chose one for them already. An
  overlay is on while one of its layers is shown; turning it off hides
  them all.

  Overlays with the same `group` are shown together, under a heading, where
  the first of them is; the heading is a checkbox that turns the whole
  group off, or on, and is mixed while its overlays differ. Overlays
  without a group come as they are, in their order.

  ## The choice and the LiveView

  * Bases. The user's choice stands while the LiveView gives the map the
    same `style`. The map component applies its `style` only when it
    changes: a re-render with the same `style` leaves the map on the base
    the user chose. When the LiveView gives the map a new `style` (or
    changes it with `map:set_style`, or `MaplibreX.Components.Map.set_style/2`),
    that wins: the map takes it, and the switcher shows the base whose
    `style` equals it, or none. On a map rendered again with the same id,
    the base the user chose is put back.
  * Overlays. The user's choice stands while the LiveView gives a layer
    the same `visibility` in its `layout`; another `visibility` replaces it,
    and the overlay shows it (see "Hiding and showing layers" in
    `MaplibreX.Components.Legend`). A new `visible` from the LiveView gives
    the overlay's layers that state.
  * `open`. A new value from the LiveView opens or closes the panel.

  ## Remembering the choice

  With `remember`, the base the user chose and the state of each overlay are
  kept in the browser's `localStorage`, under a key made from the
  switcher's `id` (`"maplibrex:layer_switcher:<id>"`), and given back on the
  next visit, before the overlays' `visible`: per browser, not per user (a
  user on another browser, or another user on the same one, gets what is
  kept there). It is written when the user chooses something. An entry
  that no longer exists is left out. With `localStorage` unavailable (a
  private window, storage blocked), the switcher works without
  remembering, and says nothing. What is given back pushes no event. A
  base the LiveView's own `style` replaces (see above) is no longer the
  user's choice, so it is no longer kept: the next visit starts on the
  style the LiveView gives.

  ## Keyboard and screen readers

  The button is a `<button>` with `aria-expanded`, named by `label`
  (`"Layers"` unless given) and with it as its tooltip; Enter and Space open
  and close the panel. The bases are radio buttons of one group, named by
  its heading, `base_label` (Tab reaches the one chosen, the arrow keys
  choose another), the overlays and
  the group headings checkboxes (Space turns them on and off), each named
  by its label. Escape closes the panel and gives the focus back to the
  button; a press outside the switcher closes it too, once the press is
  done, so that it still does what it was aimed at (a legend's entry, say).

  ## Translating

  Every text the switcher shows is the application's: `label` for the
  button, `base_label` for the heading of the bases, and each entry's
  `label` and `group`. Only `label` and `base_label` have defaults, in
  English (`"Layers"`, `"Base map"`): give them in the user's language,
  with `gettext` say. Give each entry a `key`, which names it
  in the events and in what `remember` keeps (its label unless given), so
  that a label translated, or changed, does not change them.

  ## Events

  * `layer_switcher:base_changed` - the user chose a base:
    `%{"switcher_id" => id, "key" => key}`, with `"style"` too when the
    base's `style` is a URL.
  * `layer_switcher:overlay_toggled` - the user turned an overlay on or off,
    by its checkbox or its group's: `%{"switcher_id" => id, "key" => key,
    "layers" => layers, "visible" => visible}`, one for each overlay that
    changed.

  Each is pushed only when `events` names it; the map changes in the
  browser either way.
  """

  use Phoenix.Component

  alias MaplibreX.Components.Events

  @positions ~w(top-left top-right bottom-left bottom-right)
  @events ~w(layer_switcher:base_changed layer_switcher:overlay_toggled)

  @doc false
  def __events__, do: @events

  @doc """
  Renders a layer switcher on the map.

  ## Attributes

  * `id` (required) - Unique identifier for the switcher; it also names what
    `remember` keeps.
  * `map_id` (required) - ID of the map to put the switcher on.
  * `position` - The corner of the map: `"top-left"`, `"top-right"`,
    `"bottom-left"` or `"bottom-right"`. Defaults to `"top-right"`. A new
    value moves the switcher to that corner.
  * `label` - The accessible name and tooltip of the button. Defaults to
    `"Layers"`.
  * `base_label` - The heading of the bases, which names their group of
    radio buttons, as the heading of a group of overlays names it.
    Defaults to `"Base map"`.
  * `open` - Whether the panel starts open. Defaults to `false`.
  * `remember` - Whether to keep the user's choice in the browser and give
    it back on the next visit (see "Remembering the choice" above).
    Defaults to `false`.
  * `events` - #{Events.doc(@events)}.

  The switcher appears once its map is on the page, whether the map is
  rendered before or after it, and comes back on a map rendered again with
  the same id. Several controls in one corner are stacked in the order they
  come in the template, the first nearest the corner.

  ## Slots

  * `base` - A style of the map, one shown at a time.
    * `label` (required) - Its name in the panel.
    * `style` (required) - The style: a URL or a style map, as `<.map style>`
      takes.
    * `key` - Its name in the events and in what `remember` keeps; its
      `label` unless given.
  * `overlay` - Layers to show or hide, any number at a time.
    * `label` (required) - Its name in the panel.
    * `layers` (required) - The ids of its layers: a non-empty list.
    * `visible` - The state it starts in: `true` (the default) or `false`.
    * `group` - The heading it is shown under, with the other overlays of
      the same group.
    * `key` - Its name in the events and in what `remember` keeps; its
      `label` unless given.

  Anything else raises an `ArgumentError` when the switcher renders: an
  entry without a `label`, a base without a `style`, an overlay without
  `layers`, a `visible` that is not a boolean, an empty `group` or `key`,
  two bases or two overlays with the same key, an empty `label` or
  `base_label`, or a `position` that is not a corner.
  """
  attr :id, :string, required: true
  attr :map_id, :string, required: true
  attr :position, :string, default: "top-right"
  attr :label, :string, default: "Layers"
  attr :base_label, :string, default: "Base map"
  attr :open, :boolean, default: false
  attr :remember, :boolean, default: false
  attr :events, :any, default: [], doc: "a list of event names, or `:all`"
  attr :rest, :global

  slot :base do
    attr :label, :string, required: true
    attr :style, :any, required: true
    attr :key, :string
  end

  slot :overlay do
    attr :label, :string, required: true
    attr :layers, :list, required: true
    attr :visible, :boolean
    attr :group, :string
    attr :key, :string
  end

  def layer_switcher(assigns) do
    position!(assigns)
    button_label!(assigns)
    base_label!(assigns)
    bases = assigns.base |> Enum.map(&base!(&1, assigns)) |> unique!("bases", assigns)
    overlays = assigns.overlay |> Enum.map(&overlay!(&1, assigns)) |> unique!("overlays", assigns)

    config =
      Events.put(
        %{
          id: assigns.id,
          mapId: assigns.map_id,
          position: assigns.position,
          remember: assigns.remember == true,
          bases: Enum.map(bases, &%{key: &1.key, style: &1.style})
        },
        assigns,
        @events
      )

    assigns =
      assigns
      |> assign(:config, Jason.encode!(config))
      |> assign(:bases, bases)
      |> assign(:sections, sections(overlays))
      |> assign(:open?, assigns.open == true)

    ~H"""
    <div id={@id} phx-hook="LayerSwitcherHook" data-config={@config} style="display: none;" {@rest}>
      <div
        id={"#{@id}-content"}
        class="maplibrex-layer-switcher"
        data-layer-switcher-open={to_string(@open?)}
      >
        <button
          type="button"
          id={"#{@id}-button"}
          class="maplibrex-layer-switcher-button"
          aria-expanded={to_string(@open?)}
          aria-controls={"#{@id}-panel"}
          aria-label={@label}
          title={@label}
          data-layer-switcher-button
        >
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            focusable="false"
          ><path d="m12 3 9 4.5-9 4.5-9-4.5Z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></svg>
        </button>
        <div id={"#{@id}-panel"} class="maplibrex-layer-switcher-panel" hidden={!@open?}>
          <fieldset :if={@bases != []} class="maplibrex-layer-switcher-bases">
            <legend class="maplibrex-layer-switcher-heading"><%= @base_label %></legend>
            <label :for={base <- @bases} class="maplibrex-layer-switcher-option">
              <input
                type="radio"
                name={"#{@id}-base"}
                value={base.key}
                data-layer-switcher-base={base.key}
              />
              <span><%= base.label %></span>
            </label>
          </fieldset>
          <.section :for={section <- @sections} section={section} />
        </div>
      </div>
    </div>
    """
  end

  # A group of overlays under its heading, a checkbox, or an overlay without a group.
  defp section(%{section: %{group: nil}} = assigns) do
    ~H"""
    <.overlay :for={overlay <- @section.overlays} overlay={overlay} />
    """
  end

  defp section(assigns) do
    ~H"""
    <fieldset class="maplibrex-layer-switcher-group">
      <legend class="maplibrex-layer-switcher-heading">
        <label class="maplibrex-layer-switcher-option">
          <input
            type="checkbox"
            data-layer-switcher-group={@section.group}
            checked={Enum.all?(@section.overlays, & &1.visible)}
          />
          <span><%= @section.group %></span>
        </label>
      </legend>
      <.overlay :for={overlay <- @section.overlays} overlay={overlay} />
    </fieldset>
    """
  end

  # An overlay's checkbox, named by its label.
  defp overlay(assigns) do
    ~H"""
    <label class="maplibrex-layer-switcher-option">
      <input
        type="checkbox"
        data-layer-switcher-overlay={@overlay.key}
        data-layer-switcher-layers={Jason.encode!(@overlay.layers)}
        data-layer-switcher-visible={to_string(@overlay.visible)}
        checked={@overlay.visible}
      />
      <span><%= @overlay.label %></span>
    </label>
    """
  end

  # The overlays in their order, those of a group together where the first
  # of them is: `%{group: group, overlays: overlays}`, or `group: nil` for
  # an overlay without one.
  defp sections(overlays) do
    groups = Enum.group_by(overlays, & &1.group)

    {sections, _seen} =
      Enum.reduce(overlays, {[], MapSet.new()}, fn
        %{group: nil} = overlay, {acc, seen} ->
          {[%{group: nil, overlays: [overlay]} | acc], seen}

        %{group: group}, {acc, seen} ->
          if MapSet.member?(seen, group),
            do: {acc, seen},
            else: {[%{group: group, overlays: groups[group]} | acc], MapSet.put(seen, group)}
      end)

    Enum.reverse(sections)
  end

  defp position!(%{position: position}) when position in @positions, do: :ok

  defp position!(assigns) do
    fail!(
      assigns,
      "position must be one of #{Enum.map_join(@positions, ", ", &inspect/1)}, " <>
        "the corner of the map it goes in, got: #{inspect(assigns[:position])}"
    )
  end

  defp button_label!(%{label: label}) when is_binary(label) and label != "", do: :ok

  defp button_label!(assigns) do
    fail!(
      assigns,
      "label must be a non-empty string, the name of the button, got: #{inspect(assigns[:label])}"
    )
  end

  defp base_label!(%{base_label: label}) when is_binary(label) and label != "", do: :ok

  defp base_label!(assigns) do
    fail!(
      assigns,
      "base_label must be a non-empty string, the heading of the bases, " <>
        "got: #{inspect(assigns[:base_label])}"
    )
  end

  defp base!(base, assigns) do
    label = label!(base[:label], "base", assigns)
    style = base[:style]

    unless (is_binary(style) and style != "") or is_map(style) do
      fail!(
        assigns,
        "the base #{inspect(label)} needs a style, a URL or a style map, got: #{inspect(style)}"
      )
    end

    %{label: label, style: style, key: key!(base, label, assigns)}
  end

  defp overlay!(overlay, assigns) do
    label = label!(overlay[:label], "overlay", assigns)
    layers = overlay[:layers]

    unless is_list(layers) and layers != [] and Enum.all?(layers, &(is_binary(&1) and &1 != "")) do
      fail!(
        assigns,
        "the overlay #{inspect(label)} needs layers, a non-empty list of layer ids, " <>
          "got: #{inspect(layers)}"
      )
    end

    %{
      label: label,
      layers: layers,
      visible: visible!(Map.get(overlay, :visible), assigns),
      group: group!(Map.get(overlay, :group), assigns),
      key: key!(overlay, label, assigns)
    }
  end

  defp label!(label, _kind, _assigns) when is_binary(label) and label != "", do: label

  defp label!(label, kind, assigns) do
    fail!(
      assigns,
      "every #{kind} needs a label, its name in the panel, got: #{inspect(label)}"
    )
  end

  defp visible!(nil, _assigns), do: true
  defp visible!(visible, _assigns) when is_boolean(visible), do: visible

  defp visible!(visible, assigns) do
    fail!(assigns, "visible must be true or false, got: #{inspect(visible)}")
  end

  defp group!(nil, _assigns), do: nil
  defp group!(group, _assigns) when is_binary(group) and group != "", do: group

  defp group!(group, assigns) do
    fail!(assigns, "group must be a non-empty string, its heading, got: #{inspect(group)}")
  end

  defp key!(entry, label, assigns) do
    case Map.get(entry, :key) do
      nil -> label
      key when is_binary(key) and key != "" -> key
      key -> fail!(assigns, "key must be a non-empty string, got: #{inspect(key)}")
    end
  end

  defp unique!(entries, kind, assigns) do
    case entries |> Enum.frequencies_by(& &1.key) |> Enum.find(fn {_key, n} -> n > 1 end) do
      nil ->
        entries

      {key, _n} ->
        fail!(
          assigns,
          "two #{kind} have the key #{inspect(key)}, which names an entry in the events " <>
            "and in what remember keeps: give each a key of its own"
        )
    end
  end

  defp fail!(assigns, message) do
    raise ArgumentError, ~s(<.layer_switcher id="#{assigns[:id]}">: #{message})
  end
end
