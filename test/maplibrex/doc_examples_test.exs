defmodule MaplibreX.DocExamplesTest.Examples do
  @moduledoc false

  # Finds the HEEx examples in the README and in the docs of every module
  # of the library, and compiles each one as a template (#29).
  #
  # An example is markup in a code block: a paragraph of an indented or
  # fenced block whose first line starts with a tag (consecutive ones make
  # one example), or the content of a `~H` sigil in a block of Elixir code.
  # `alias` and `import` lines in the same block go in the module the
  # example is compiled in, as an application would write them there.
  # Other Elixir code is not compiled: much of it is a fragment (an
  # attribute, a few map entries) on purpose. A paragraph of Elixir that has
  # markup in it, which is neither Elixir nor HEEx, is reported.

  @readme Path.expand("../../README.md", __DIR__)

  @doc "The places examples come from: `{label, [markdown]}`."
  def sources do
    {:ok, modules} = :application.get_key(:maplibrex, :modules)

    docs =
      for module <- Enum.sort(modules), texts = doc_texts(module), texts != [] do
        {inspect(module), texts}
      end

    [{"README.md", [File.read!(@readme)]} | docs]
  end

  defp doc_texts(module) do
    case Code.fetch_docs(module) do
      {:docs_v1, _, _, _, moduledoc, _, docs} ->
        [moduledoc | Enum.map(docs, fn {_, _, _, doc, _} -> doc end)]
        |> Enum.flat_map(fn
          %{"en" => text} -> [text]
          _ -> []
        end)

      {:error, reason} ->
        raise "no docs for #{inspect(module)}: #{inspect(reason)}"
    end
  end

  @doc """
  The examples in `markdown`: `{:heex, source, preamble}`, with the `alias`
  and `import` lines that go with it, or `{:error, message}` for a block
  that cannot hold one.
  """
  def examples(markdown) do
    markdown
    |> code_blocks()
    |> Enum.filter(fn {info, _lines} -> info in ["", "elixir", "heex"] end)
    |> Enum.flat_map(fn {_info, lines} -> block_examples(lines) end)
  end

  # Code blocks as `{info, lines}`, dedented: indented blocks (after a blank
  # line, every line indented by 4 or more) have info "", fenced blocks the
  # word after the fence.
  defp code_blocks(markdown) do
    markdown |> String.split("\n") |> blocks(nil, true, [])
  end

  defp blocks([], nil, _blank?, acc), do: Enum.reverse(acc)

  defp blocks([], {:fence, info, _indent, lines}, _, acc),
    do: blocks([], nil, true, [{info, Enum.reverse(lines)} | acc])

  defp blocks([], {:indented, lines}, _, acc),
    do: blocks([], nil, true, [{"", finish(lines)} | acc])

  defp blocks([line | rest], nil, blank?, acc) do
    cond do
      fence = Regex.run(~r/^(\s*)```(\w*)/, line) ->
        [_, indent, info] = fence
        blocks(rest, {:fence, info, String.length(indent), []}, false, acc)

      blank? and String.starts_with?(line, "    ") and String.trim(line) != "" ->
        blocks(rest, {:indented, [line]}, false, acc)

      true ->
        blocks(rest, nil, String.trim(line) == "", acc)
    end
  end

  defp blocks([line | rest], {:fence, info, indent, lines}, _, acc) do
    if Regex.match?(~r/^\s*```\s*$/, line) do
      blocks(rest, nil, false, [{info, Enum.reverse(lines)} | acc])
    else
      blocks(rest, {:fence, info, indent, [drop_indent(line, indent) | lines]}, false, acc)
    end
  end

  defp blocks([line | rest] = lines, {:indented, block}, _, acc) do
    if String.trim(line) == "" or String.starts_with?(line, "    ") do
      blocks(rest, {:indented, [line | block]}, false, acc)
    else
      blocks(lines, nil, true, [{"", finish(block)} | acc])
    end
  end

  # An indented block's lines, in order, without the trailing blank lines
  # and without the 4 spaces of indentation.
  defp finish(reversed) do
    reversed
    |> Enum.drop_while(&(String.trim(&1) == ""))
    |> Enum.reverse()
    |> Enum.map(&drop_indent(&1, 4))
  end

  defp drop_indent(line, n) do
    {indent, rest} = String.split_at(line, n)
    if String.trim(indent) == "", do: rest, else: line
  end

  defp block_examples(lines) do
    if Enum.any?(lines, &String.contains?(&1, ~s(~H"""))) do
      sigil_examples(Enum.join(lines, "\n"))
    else
      paragraph_examples(lines)
    end
  end

  # The `~H` templates of a block of Elixir code, with its aliases.
  defp sigil_examples(source) do
    case Code.string_to_quoted(source) do
      {:ok, ast} ->
        preamble = ast |> collect(&alias_or_import?/1) |> Enum.map(&Macro.to_string/1)

        for {:sigil_H, _, [{:<<>>, _, [template]}, _]} <- collect(ast, &sigil_h?/1) do
          {:heex, template, preamble}
        end

      {:error, error} ->
        [{:error, "a block with a ~H template is not valid Elixir: #{inspect(error)}"}]
    end
  end

  defp sigil_h?({:sigil_H, _, [{:<<>>, _, [template]}, _]}) when is_binary(template), do: true
  defp sigil_h?(_), do: false

  defp alias_or_import?({kind, _, [_ | _]}) when kind in [:alias, :import], do: true
  defp alias_or_import?(_), do: false

  defp collect(ast, keep?) do
    {_, found} =
      Macro.prewalk(ast, [], fn node, acc ->
        {node, if(keep?.(node), do: [node | acc], else: acc)}
      end)

    Enum.reverse(found)
  end

  # Markup paragraphs, consecutive ones together, with the block's `alias`
  # and `import` lines.
  defp paragraph_examples(lines) do
    paragraphs = lines |> Enum.chunk_by(&(String.trim(&1) == "")) |> Enum.reject(&blank?/1)
    preamble = paragraphs |> Enum.filter(&preamble?/1) |> Enum.concat()

    paragraphs
    |> Enum.chunk_by(&markup?/1)
    |> Enum.flat_map(fn [first | _] = group ->
      cond do
        markup?(first) ->
          [{:heex, Enum.map_join(group, "\n\n", &Enum.join(&1, "\n")), preamble}]

        mixed = Enum.find(group, &mixed?/1) ->
          [{:error, "a paragraph mixes Elixir and markup:\n#{Enum.join(mixed, "\n")}"}]

        true ->
          []
      end
    end)
  end

  defp blank?([line | _]), do: String.trim(line) == ""

  defp markup?([first | _]) do
    String.starts_with?(first, "<") and not String.starts_with?(first, "<<")
  end

  defp preamble?(paragraph), do: Enum.all?(paragraph, &(&1 =~ ~r/^(alias|import) [A-Z]/))

  defp mixed?(paragraph), do: Enum.any?(paragraph, &String.starts_with?(&1, "<"))

  @doc """
  Compile the HEEx `template` in a function component of a module of its
  own, with `preamble` in the module, and return the compiler's warnings
  and errors as messages. The components are imported from their own
  modules, so that the compiler checks their attributes as it does in an
  application (through `MaplibreX.Components`, which delegates to them, it
  does not); an `import MaplibreX.Components` of the example is left out
  for that. The module also has the `icon/1` component of the
  `CoreComponents` Phoenix generates, which examples use.
  """
  def compile(template, preamble) do
    module = Module.concat(__MODULE__, "Example#{System.unique_integer([:positive])}")
    body = template |> String.split("\n") |> Enum.map_join("\n", &indent/1)
    preamble = Enum.reject(preamble, &(&1 == "import MaplibreX.Components"))

    source = """
    defmodule #{inspect(module)} do
      use Phoenix.Component
    #{imports()}
      alias Phoenix.LiveView.JS, warn: false
    #{Enum.map_join(preamble, "\n", &("  " <> &1))}

      attr :name, :string, required: true
      attr :class, :any, default: nil
      def icon(assigns), do: ~H"<span class={[@name, @class]} />"

      def example(assigns) do
        ~H\"\"\"
    #{body}
        \"\"\"
      end
    end
    """

    {result, diagnostics} =
      Code.with_diagnostics(fn ->
        ExUnit.CaptureIO.capture_io(:stderr, fn ->
          send(self(), {:compiled, compile_string(source)})
        end)

        receive do
          {:compiled, result} -> result
        end
      end)

    :code.purge(module)
    :code.delete(module)

    Enum.map(diagnostics, & &1.message) ++ List.wrap(result)
  end

  defp compile_string(source) do
    Code.compile_string(source, "example.ex")
    nil
  rescue
    error -> Exception.message(error)
  end

  defp indent(""), do: ""
  defp indent(line), do: "    " <> line

  defp imports do
    {:ok, modules} = :application.get_key(:maplibrex, :modules)

    for module <- Enum.sort(modules),
        Code.ensure_loaded?(module),
        function_exported?(module, :__components__, 0),
        module != MaplibreX.Components,
        name <- Map.keys(module.__components__()) do
      "  import #{inspect(module)}, only: [#{name}: 1], warn: false"
    end
    |> Enum.join("\n")
  end
end

defmodule MaplibreX.DocExamplesTest do
  # Every HEEx example in the docs compiles when pasted into a template
  # (#29): no syntax error, such as `paint=%{...}` without braces, and no
  # warning, such as an attribute the component does not declare or a
  # value of the wrong type. See MaplibreX.DocExamplesTest.Examples above
  # for what counts as an example. Not async: the compiler's warnings are
  # captured from standard error.
  use ExUnit.Case, async: false

  alias MaplibreX.DocExamplesTest.Examples, as: DocExamples

  for {label, texts} <- DocExamples.sources() do
    @texts texts
    test "the HEEx examples of #{label} compile" do
      failures =
        for text <- @texts,
            example <- DocExamples.examples(text),
            failure <- failures(example) do
          failure
        end

      assert failures == [], Enum.join(failures, "\n\n")
    end
  end

  test "finds the examples: the README and the component docs have over a hundred" do
    count =
      for {_label, texts} <- DocExamples.sources(),
          text <- texts,
          {:heex, _, _} <- DocExamples.examples(text),
          reduce: 0 do
        count -> count + 1
      end

    assert count > 100
  end

  test "reports what does not compile, and what the compiler warns about" do
    unbraced =
      ~s(<.geojson_layer id="a" map_id="m" data={@d} type="fill" paint=%{"fill-color" => "#088"} />)

    assert [message | _] = DocExamples.compile(unbraced, [])
    assert message =~ "invalid attribute value"

    assert [message] =
             DocExamples.compile(
               ~s(<.marker id="m" map_id="map" lng_lat={[0, 0]} colour="red" />),
               []
             )

    assert message =~ ~s(undefined attribute "colour")

    assert [{:error, message}] =
             DocExamples.examples("    bounds = [[0, 0], [1, 1]]\n    <button>Fit</button>\n")

    assert message =~ "mixes Elixir and markup"
  end

  defp failures({:error, message}), do: [message]

  defp failures({:heex, template, preamble}) do
    case DocExamples.compile(template, preamble) do
      [] -> []
      messages -> ["#{Enum.join(messages, "\n")}\nin:\n#{template}"]
    end
  end
end
