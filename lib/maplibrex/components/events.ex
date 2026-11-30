defmodule MaplibreX.Components.Events do
  @moduledoc false

  # The `events` attribute of every component that pushes events to the
  # LiveView (#45): the events its hook pushes, so that a component sends
  # nothing the LiveView did not ask for. Each component lists the events it
  # can push in its `@events` attribute; that list documents the attribute
  # (`doc/1`) and checks its value (`put/3`).
  #
  # The value goes into the component's `data-config` as `events`: the list
  # as given, `[]` when the attribute is not given (or `nil`), or `"all"` for
  # `:all`. The hook pushes the events named in the list, or every event
  # with `"all"` (assets/js/maplibrex/core/push.ts).
  #
  # Names are checked when the component renders, and a name the component
  # does not push raises an `ArgumentError`: `attr` checks a literal value
  # against a type or a list of whole values, so it can neither take both a
  # list and `:all` (the attribute is `:any`) nor check each name of a list.
  # It raises rather than warns, as the other attributes with invalid values
  # do: a misspelt name would otherwise be an event that never arrives, and
  # the error shows on the first render, in development or in any test that
  # renders the component.

  @doc false
  @spec put(map(), map(), [String.t()]) :: map()
  def put(config, assigns, known) do
    Map.put(config, :events, value(assigns[:events], known, assigns))
  end

  defp value(nil, _known, _assigns), do: []
  defp value(:all, _known, _assigns), do: "all"

  defp value(events, known, assigns) when is_list(events) do
    case Enum.reject(events, &(&1 in known)) do
      [] ->
        events

      unknown ->
        raise ArgumentError,
              "#{tag(assigns)}: events names #{Enum.map_join(unknown, ", ", &inspect/1)}, " <>
                "which it does not push. It pushes #{Enum.map_join(known, ", ", &inspect/1)}; " <>
                "give a list of those, or :all"
    end
  end

  defp value(other, _known, assigns) do
    raise ArgumentError,
          "#{tag(assigns)}: events must be :all or a list of event names, got: #{inspect(other)}"
  end

  defp tag(%{id: id}) when is_binary(id), do: ~s(component with id "#{id}")
  defp tag(%{map_id: map_id}) when is_binary(map_id), do: ~s(component on map "#{map_id}")
  defp tag(_assigns), do: "component"

  # The description of the `events` attribute of a component that pushes `known`.
  @doc false
  @spec doc([String.t(), ...]) :: String.t()
  def doc([example | _] = known) do
    "The events to push to the LiveView: a list of names, such as " <>
      "`[#{inspect(example)}]`, or `:all` for every one. Without it, the " <>
      "component pushes none, so the LiveView needs a `handle_event/3` clause " <>
      "only for the events it lists. The names it takes are those under " <>
      "Events: #{Enum.map_join(known, ", ", &"`#{&1}`")}; any other raises an " <>
      "`ArgumentError`. A new value applies from the next event on"
  end
end
