defmodule MaplibreX.Components.DrawToolbar do
  @moduledoc false

  # The toolbar of `<.draw>` (#175): `toolbar`, the corner of the map it is a
  # control in, and `toolbar_labels`, the text of its buttons. The component
  # renders it in its `data-config` as `toolbar`, only when `toolbar` is
  # given, so that a `<.draw>` without one renders the config it did before:
  #
  #   * `position`, the corner;
  #   * `labels`, the accessible name and tooltip of each button: one for each
  #     mode of `modes`, and `cancel`, in English unless `toolbar_labels`
  #     gives another;
  #   * `setsMode`, whether the toolbar sets the mode in the browser: when
  #     `mode` is not given. With `mode`, the LiveView sets it, and the
  #     toolbar asks for it with `draw:mode_changed`, which `events` must name
  #     then, or be `:all`, or the buttons would do nothing.
  #
  # The hook builds the toolbar from that (assets/js/maplibrex/draw/toolbar.ts).
  # Anything else raises an `ArgumentError` when the component renders.

  @positions ~w(top-left top-right bottom-left bottom-right)

  # The labels in English, by mode, and for the button that cancels.
  @labels %{
    "polygon" => "Draw a polygon",
    "rectangle" => "Draw a rectangle",
    "circle" => "Draw a circle",
    "line" => "Draw a line",
    "point" => "Draw a point",
    "select" => "Select, move and delete shapes",
    "cancel" => "Cancel the shape being drawn"
  }

  # The buttons a label can be given for, in the order of the docs.
  @buttons ~w(polygon rectangle circle line point select cancel)

  @doc false
  @spec labels() :: %{String.t() => String.t()}
  def labels, do: @labels

  @doc false
  @spec put(map(), map(), [String.t()]) :: map()
  def put(config, assigns, modes) do
    labels = labels!(assigns)

    case position!(assigns) do
      nil ->
        config

      position ->
        sets_mode = not Map.has_key?(assigns, :mode)
        unless sets_mode, do: asks!(assigns)

        Map.put(config, :toolbar, %{
          position: position,
          labels: Map.take(labels, modes ++ ["cancel"]),
          setsMode: sets_mode
        })
    end
  end

  defp position!(%{toolbar: nil}), do: nil
  defp position!(%{toolbar: position}) when position in @positions, do: position
  defp position!(assigns) when not is_map_key(assigns, :toolbar), do: nil

  defp position!(assigns) do
    fail!(
      assigns,
      "toolbar must be nil or one of #{Enum.map_join(@positions, ", ", &inspect/1)}, " <>
        "the corner of the map it goes in, got: #{inspect(assigns.toolbar)}"
    )
  end

  defp labels!(%{toolbar_labels: labels} = assigns) when is_map(labels) do
    Enum.reduce(labels, @labels, fn {button, label}, acc ->
      name = name(button)

      cond do
        name not in @buttons ->
          fail!(
            assigns,
            "toolbar_labels has #{inspect(button)}, which has no button: it takes " <>
              Enum.map_join(@buttons, ", ", &":#{&1}")
          )

        is_binary(label) and label != "" ->
          Map.put(acc, name, label)

        true ->
          fail_labels!(assigns)
      end
    end)
  end

  defp labels!(assigns) when not is_map_key(assigns, :toolbar_labels), do: @labels
  defp labels!(%{toolbar_labels: nil}), do: @labels
  defp labels!(assigns), do: fail_labels!(assigns)

  defp fail_labels!(assigns) do
    fail!(
      assigns,
      "toolbar_labels must be a map of mode, or :cancel, to a non-empty string, " <>
        ~s(such as %{polygon: "Draw a polygon"}, got: #{inspect(assigns.toolbar_labels)})
    )
  end

  # With `mode`, the LiveView sets the mode: the toolbar asks it with
  # draw:mode_changed, which `events` must name, unless it is `:all` (#202).
  defp asks!(%{events: :all}), do: :ok

  defp asks!(%{events: events} = assigns) when is_list(events) do
    if "draw:mode_changed" not in events, do: fail_asks!(assigns)
  end

  defp asks!(assigns), do: fail_asks!(assigns)

  defp fail_asks!(assigns) do
    fail!(
      assigns,
      "with mode, the LiveView sets the mode, and the toolbar asks it for one with " <>
        "draw:mode_changed, which events does not name: " <>
        ~s(add "draw:mode_changed" to events, or leave mode out for the toolbar ) <>
        "to set the mode in the browser"
    )
  end

  defp name(value) when is_binary(value), do: value

  defp name(value) when is_atom(value) and value not in [nil, true, false],
    do: Atom.to_string(value)

  defp name(_value), do: nil

  defp fail!(assigns, message) do
    raise ArgumentError, ~s(<.draw id="#{assigns[:id]}">: #{message})
  end
end
