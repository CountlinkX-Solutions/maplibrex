defmodule MaplibreX.Components.MapDefaultsTest do
  # Changes the :maplibrex application environment, which every map reads:
  # not async.
  use ExUnit.Case, async: false
  import Phoenix.Component
  import Phoenix.LiveViewTest
  import MaplibreX.Components.Map

  @keys [:default_style, :default_center, :default_zoom]

  setup do
    saved = for key <- @keys, do: {key, Application.fetch_env(:maplibrex, key)}

    on_exit(fn ->
      for {key, value} <- saved do
        case value do
          {:ok, value} -> Application.put_env(:maplibrex, key, value)
          :error -> Application.delete_env(:maplibrex, key)
        end
      end
    end)
  end

  defp config_of(html) do
    [_, attribute] = Regex.run(~r/data-config="([^"]*)"/, html)

    attribute
    |> String.replace("&quot;", "\"")
    |> String.replace("&amp;", "&")
    |> Jason.decode!()
  end

  defp render_map do
    assigns = %{}
    config_of(rendered_to_string(~H"<.map id='m' />"))
  end

  test "a map without center, zoom or style uses the values configured for :maplibrex (#25)" do
    Application.put_env(
      :maplibrex,
      :default_style,
      "https://tiles.openfreemap.org/styles/liberty"
    )

    Application.put_env(:maplibrex, :default_center, [-3.7, 40.4])
    Application.put_env(:maplibrex, :default_zoom, 5)

    config = render_map()

    assert config["style"] == "https://tiles.openfreemap.org/styles/liberty"
    assert config["defaultCenter"] == [-3.7, 40.4]
    assert config["defaultZoom"] == 5
  end

  test "a default configured as nil sends nothing for it, and the map's style decides" do
    Application.put_env(:maplibrex, :default_center, nil)
    Application.put_env(:maplibrex, :default_zoom, nil)

    config = render_map()

    assert config["center"] == nil
    refute Map.has_key?(config, "defaultCenter")
    refute Map.has_key?(config, "defaultZoom")
  end

  test "the built-in defaults apply when nothing is configured" do
    for key <- @keys, do: Application.delete_env(:maplibrex, key)

    config = render_map()

    assert config["style"] == "https://demotiles.maplibre.org/style.json"
    assert config["defaultCenter"] == [0, 0]
    assert config["defaultZoom"] == 10
  end
end
