defmodule MaplibreX.PackageTest do
  use ExUnit.Case, async: true

  # `mix hex.build` packages what the `files` entries of `package` in mix.exs
  # match: each entry is a wildcard, and a directory brings everything under
  # it. `mix assets.deploy` writes the bundle's source map next to the bundle;
  # it is git-ignored, so whether a `priv/static` entry shipped it depended on
  # the publisher's working tree (#50). It builds three files: the bundle,
  # `maplibrex/map-manager` (#115) and `maplibrex/draw` (#121).

  @files Mix.Project.config()[:package][:files]
  @bundle "priv/static/assets/js/maplibrex.js"
  @map_manager "priv/static/assets/js/map-manager.js"
  @draw "priv/static/assets/js/draw.js"
  @built [@bundle, @map_manager, @draw]

  # What `mix hex.build` would package from `root`, as paths relative to it.
  defp packaged(root) do
    @files
    |> Enum.flat_map(&Path.wildcard(Path.join(root, &1)))
    |> Enum.flat_map(&regular_files/1)
    |> Enum.map(&Path.relative_to(&1, root))
    |> Enum.uniq()
  end

  defp regular_files(path) do
    if File.dir?(path) do
      path |> File.ls!() |> Enum.flat_map(&regular_files(Path.join(path, &1)))
    else
      [path]
    end
  end

  @tag :tmp_dir
  test "ships the built files and nothing else from priv, whatever else a publisher's priv/static holds",
       %{tmp_dir: root} do
    for file <- [
          @bundle,
          "#{@bundle}.map",
          @map_manager,
          "#{@map_manager}.map",
          @draw,
          "#{@draw}.map",
          "priv/static/assets/js/maplibre-gl-worker.mjs",
          "priv/static/assets/app.css"
        ] do
      path = Path.join(root, file)
      File.mkdir_p!(Path.dirname(path))
      File.write!(path, "")
    end

    assert Enum.sort(Enum.filter(packaged(root), &String.starts_with?(&1, "priv/"))) ==
             Enum.sort(@built)
  end

  # The packaged README links to the guides, as the docs do; a guide left
  # out of `files` is a dead link in `deps/maplibrex`.
  test "ships every extra of the docs" do
    packaged = packaged(File.cwd!())

    for extra <- Mix.Project.config()[:docs][:extras] do
      assert extra in packaged, "#{extra} is an extra of the docs, but not in the package"
    end
  end

  test "every entry of files matches something in the checkout" do
    for entry <- @files do
      assert Path.wildcard(entry, match_dot: true) != [], "#{entry} matches nothing"
    end
  end

  # Each built file stands alone, so that a copy of it works on its own:
  # they share their state for the page through `globalThis`, not through
  # a file one of them imports.
  for file <- @built do
    test "#{file} loads no other file of its own: no chunk, no source map" do
      built = File.read!(unquote(file))

      refute built =~ ~r/(?:\bfrom|\bimport)\s*\(?\s*["']\.{1,2}\//,
             "#{unquote(file)} imports a file of its own"

      refute built =~ "sourceMappingURL"
    end
  end
end
