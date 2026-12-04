defmodule MaplibreX.NpmPackageGuideTest do
  use ExUnit.Case, async: true

  # What guides/npm-package.md says of the package, checked against the
  # package, as readme_test.exs checks the README (#168): the dependency
  # line, the entry points it imports, which the package's package.json
  # has to export from files the Hex package ships, and the esbuild flags
  # of its profile, each said what it is for. Its steps were followed on a
  # freshly generated application, with maplibre-gl 5 and 6; that is in
  # the guide's "What was tested", not here.

  @guide_path Path.expand("../../guides/npm-package.md", __DIR__)
  @package_json_path Path.expand("../../package.json", __DIR__)
  @readme_path Path.expand("../../README.md", __DIR__)
  @external_resource @guide_path
  @external_resource @package_json_path
  @external_resource @readme_path
  @guide File.read!(@guide_path)

  defp package_json, do: @package_json_path |> File.read!() |> Jason.decode!()

  test "is an extra of the docs, which the README links to" do
    assert "guides/npm-package.md" in Mix.Project.config()[:docs][:extras]
    assert File.read!(@readme_path) =~ "](guides/npm-package.md)"
  end

  test "the dependency line asks for the version in mix.exs" do
    version = Mix.Project.config()[:version]
    assert @guide =~ ~s({:maplibrex, "~> #{version}"})
  end

  test "installs the package under the name its package.json gives it, from deps/maplibrex" do
    assert package_json()["name"] == "maplibrex"
    assert @guide =~ ~s("maplibrex": "file:../deps/maplibrex")
    assert @guide =~ "npm install --prefix assets file:deps/maplibrex"
  end

  test "every entry point it imports is exported from a file the package ships" do
    exports = package_json()["exports"]
    files = Mix.Project.config()[:package][:files]

    imported =
      ~r/(?:from |@import )"(maplibrex(?:\/[a-z-]+)?)"/
      |> Regex.scan(@guide, capture: :all_but_first)
      |> List.flatten()
      |> Enum.uniq()

    assert "maplibrex" in imported
    assert "maplibrex/draw" in imported
    assert "maplibrex/css" in imported

    for name <- imported do
      key = "." <> String.replace_prefix(name, "maplibrex", "")
      assert export = exports[key], ~s(package.json exports no "#{key}", which the guide imports)

      path =
        case export do
          %{"import" => path} -> path
          path when is_binary(path) -> path
        end
        |> String.replace_prefix("./", "")

      assert File.regular?(path), "#{path}, exported as #{key}, does not exist"

      assert Enum.any?(files, &(path == &1 or String.starts_with?(path, &1 <> "/"))),
             "#{path} is not in the package files"
    end
  end

  test "says what each flag it adds to the esbuild profile is for, and what breaks without it" do
    [_, args] = Regex.run(~r/args:\s*\n\s*~w\(([^)]*)\)/, @guide)

    for flag <- ~w(--format=esm --splitting --preserve-symlinks --external:@deck.gl/*) do
      assert flag in String.split(args), "the profile has no #{flag}"
      assert @guide =~ "* `#{flag}`", "no item of the list says what #{flag} is for"
    end

    assert @guide =~ ~s(Splitting currently only works with the "esm" format)
    assert @guide =~ ~s(Could not resolve "maplibre-gl")
    assert @guide =~ ~s(Could not resolve "@deck.gl/core")
    assert @guide =~ "Cannot use import statement outside a module"
    assert @guide =~ "Cannot use 'import.meta' outside a module"
  end

  test "names the tsconfig.json catch-all and how to tell it is in effect" do
    assert @guide =~ ~s("*": ["../deps/*"])
    assert @guide =~ "mix esbuild my_app --analyze"
    assert @guide =~ "../deps/maplibrex/priv/static/assets/js/maplibrex.js"
    assert @guide =~ "node_modules/maplibrex/priv/static/assets/js/maplibrex.js"
  end
end
