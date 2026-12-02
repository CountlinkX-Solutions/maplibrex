defmodule MaplibreX.ReadmeTest do
  use ExUnit.Case, async: true

  # What the README says of the library, checked against the library, so
  # that it cannot go stale unnoticed: the dependency line, the component
  # list and count, the map commands, the configuration keys, the events it
  # names and the stylesheet it imports. Its HEEx examples compile in
  # doc_examples_test.exs, which also checks their `events` lists; the
  # hook keys it lists, and the commands a LiveView can push to a map, are
  # checked against the bundle in assets/test/readme-hooks.test.ts.

  @readme_path Path.expand("../../README.md", __DIR__)
  @external_resource @readme_path
  @readme File.read!(@readme_path)

  # The text under `heading`, up to the next heading of its level or above.
  # A line of a fenced code block, such as an Elixir comment, is no heading.
  defp section(heading) do
    [_, rest] = String.split(@readme, heading <> "\n", parts: 2)
    level = heading |> String.split(" ") |> hd() |> String.length()
    heading? = Regex.compile!("^[#]{1,#{level}} ")

    rest
    |> String.split("\n")
    |> Enum.reduce_while({[], false}, fn line, {lines, fenced} ->
      cond do
        String.starts_with?(line, "```") -> {:cont, {[line | lines], not fenced}}
        not fenced and Regex.match?(heading?, line) -> {:halt, {lines, fenced}}
        true -> {:cont, {[line | lines], fenced}}
      end
    end)
    |> elem(0)
    |> Enum.reverse()
    |> Enum.join("\n")
  end

  # The component modules, by the name of their component.
  defp component_modules do
    {:ok, modules} = :application.get_key(:maplibrex, :modules)

    for module <- modules,
        module != MaplibreX.Components,
        Code.ensure_loaded?(module),
        function_exported?(module, :__components__, 0),
        name <- Map.keys(module.__components__()),
        into: %{},
        do: {Atom.to_string(name), module}
  end

  # The names of the components `import MaplibreX.Components` brings in.
  defp components do
    for {name, 1} <- MaplibreX.Components.__info__(:functions),
        name = Atom.to_string(name),
        not String.starts_with?(name, "__"),
        do: name
  end

  test "the dependency line asks for the version in mix.exs" do
    version = Mix.Project.config()[:version]

    assert @readme =~ ~s({:maplibrex, "~> #{version}"}),
           ~s(README.md does not show {:maplibrex, "~> #{version}"})
  end

  test "the component list names every component, and only those" do
    [list | _] = String.split(section("## Components"), "\nEvery component is documented")
    listed = ~r/`([a-z_]+)`/ |> Regex.scan(list, capture: :all_but_first) |> List.flatten()

    assert Enum.sort(listed) == Enum.sort(components())
    assert listed == Enum.uniq(listed), "a component is listed twice"
    assert Enum.sort(components()) == Enum.sort(Map.keys(component_modules()))
  end

  test "the component count is the number of components" do
    assert [_, count] = Regex.run(~r/\*\*Complete\*\* — (\d+) components/, @readme)
    assert String.to_integer(count) == length(components())
  end

  test "the map commands it lists are functions of MaplibreX.Components.Map" do
    assert [_, available] =
             Regex.run(~r/^Available: (.+?)\.$/ms, section("## Controlling the map"))

    functions = Regex.scan(~r/`(\w+)\/(\d)`/, available, capture: :all_but_first)
    assert length(functions) >= 7
    Code.ensure_loaded!(MaplibreX.Components.Map)

    for [name, arity] <- functions do
      assert function_exported?(
               MaplibreX.Components.Map,
               String.to_atom(name),
               String.to_integer(arity)
             ),
             "README.md lists #{name}/#{arity}, which MaplibreX.Components.Map does not export"
    end
  end

  test "the configuration keys it shows are those MaplibreX reads" do
    assert [_, block] = Regex.run(~r/```elixir\n(config :maplibrex,.*?)```/s, @readme)
    keys = ~r/^\s+(\w+):/m |> Regex.scan(block, capture: :all_but_first) |> List.flatten()
    assert keys != []
    Code.ensure_loaded!(MaplibreX)

    for key <- keys do
      assert function_exported?(MaplibreX, String.to_atom(key), 0),
             "README.md configures #{key}, which MaplibreX does not read"
    end
  end

  test "every event it names is one a component pushes, or a command the map takes" do
    pushed =
      for {_name, module} <- component_modules(),
          function_exported?(module, :__events__, 0),
          event <- module.__events__(),
          uniq: true,
          do: event

    commands =
      ~r/`([a-z_]+:[a-z_]+)`/
      |> Regex.scan(section("### Commands pushed from the server"), capture: :all_but_first)
      |> List.flatten()

    assert "map:fly_to" in commands

    named =
      ~r/[`"]([a-z_]+:[a-z_]+)[`"]/
      |> Regex.scan(@readme, capture: :all_but_first)
      |> List.flatten()
      |> Enum.uniq()

    assert "map:moved" in named
    assert named -- (pushed ++ commands) == []
  end

  test "the stylesheet it imports from deps/maplibrex is in the package" do
    assert [_, path] = Regex.run(~r{@import "\.\./\.\./deps/maplibrex/([^"]+)";}, @readme)
    assert File.regular?(path), "#{path} does not exist"

    assert Enum.any?(
             Mix.Project.config()[:package][:files],
             &(path == &1 or String.starts_with?(path, &1 <> "/"))
           ),
           "#{path} is not in the package files"
  end
end
