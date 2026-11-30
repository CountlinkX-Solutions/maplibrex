defmodule MaplibreX.EventDocsTest do
  use ExUnit.Case, async: true

  # The hooks push `layer:feature_clicked`; docs that say `layer:feature_click`
  # send readers to a handle_event clause that never matches.
  @docs [
    Path.expand("../../README.md", __DIR__),
    Path.expand("../../lib/maplibrex.ex", __DIR__)
  ]

  # Components push only the events they are given (#45): no example needs a
  # catch-all `handle_event/3` clause, and one would hide a misspelt clause.
  @sources [Path.expand("../../README.md", __DIR__)] ++
             Path.wildcard(Path.expand("../../lib/**/*.ex", __DIR__))

  test "no doc shows a catch-all handle_event/3 clause" do
    for path <- @sources do
      refute File.read!(path) =~ ~r/def handle_event\(_/,
             "#{Path.relative_to_cwd(path)} shows a catch-all handle_event/3 clause"
    end
  end

  for path <- @docs do
    test "#{Path.basename(path)} names the event layer:feature_clicked" do
      content = File.read!(unquote(path))

      refute Regex.match?(~r/layer:feature_click(?!ed)/, content),
             "found `layer:feature_click`; the emitted event is `layer:feature_clicked`"

      assert content =~ "layer:feature_clicked"
    end
  end
end
