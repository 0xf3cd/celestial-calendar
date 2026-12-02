# CelestialCalendar:
#   A C++23-style library that performs astronomical calculations and date conversions between
#   Gregorian and Chinese Lunar calendars.
#
# Copyright (C) 2026 Ningqi Wang (0xf3cd)
# Email: nq.maigre@gmail.com
# Repo : https://github.com/0xf3cd/celestial-calendar
#
# SPDX-License-Identifier: MIT

import os
import importlib.util
import json
import re
import shlex
import shutil
import subprocess

from functools import cache
from pathlib import Path
from urllib.parse import unquote

import pytest

from markdown_it.token import Token

from automation.markdown_source import ANCHOR, COMMENTS, link_targets, links, section_text, tokens, visible_text

REPO = Path(__file__).resolve().parents[2]

# Each English guide and its Chinese translation show the same code; JavaScript // comments may be translated.
GUIDE_PAIRS = (
  ("README.md", "README_ZH.md"),
  ("bindings/python/README.md", "bindings/python/README_ZH.md"),
  ("bindings/javascript/README.md", "bindings/javascript/README_ZH.md"),
)
# The Chinese root guide links to the English native-runtime matrix, references and license instead of copying them.
ANCHORS_ONLY_IN = {"README.md": {"native-runtime", "references", "license"}, "README_ZH.md": {"references-and-license"}}
GUIDES = (REPO / "README.md", REPO / "README_ZH.md", *sorted(REPO.glob("bindings/*/README*.md")))
JS_COMMENT_PARTS = re.compile(
  r"""(?P<string>"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*')"""
  r"|(?P<comment>//[^\r\n\u2028\u2029]*)"
  r"""|(?P<unsupported>[`/'"\\])"""
)
PYTHON_READER = REPO / "bindings/python/test/consumer/doc_examples.py"
NODE_READER = REPO / "bindings/javascript/test/support/doc_examples.mjs"
# A link to this repository takes one of these spellings, so that a dead one cannot hide behind another: any other
# scheme, host, port, case, percent-escape or route is reported rather than recognised. Each names a path to check
# except the releases page; the home page shows README.md.
REPO_HOME = "https://github.com/0xf3cd/celestial-calendar"
REPO_ROUTES = {"blob/main": REPO, "tree/main": REPO, "actions/workflows": REPO / ".github/workflows"}
REPO_URL = re.compile(
  rf"{re.escape(REPO_HOME)}(?:(?P<releases>/releases)|(?:/(?P<route>{'|'.join(REPO_ROUTES)})/(?P<path>[^#?]*))?"
  r"(?:#(?P<fragment>.*))?)"
)
REPO_SUFFIXES = ("[#<fragment>]", "/releases", *(f"/{route}/<path>[#<fragment>]" for route in REPO_ROUTES))
# The checks read the parse in `automation.markdown_source`, never the source text. Raw HTML is held to what the
# guides use, comments and empty anchors: how a browser reads any other HTML is not something the parse can say.


@cache
def document(path: Path) -> list[Token]:
  return tokens(path.read_text(encoding="utf-8"))


def unsupported_html(parsed: list[Token]) -> list[str]:
  """Raw HTML other than comments and empty `<a id="..."></a>` anchors."""
  found, index = [], 0
  while index < len(parsed):
    token, following = parsed[index], parsed[index + 1] if index + 1 < len(parsed) else None
    if token.type == "html_inline" and ANCHOR.fullmatch(token.content) and following and following.content == "</a>":
      index += 2
      continue
    if token.type in ("html_block", "html_inline") and not COMMENTS.fullmatch(token.content):
      found.append(token.content.strip())
    index += 1
  return found


def anchors(path: Path) -> set[str]:
  return {
    match[1] for token in document(path) if token.type == "html_inline" and (match := ANCHOR.fullmatch(token.content))
  }


def code_blocks(parsed: list[Token]) -> list[tuple[str, str]]:
  return [(token.info, token.content) for token in parsed if token.type in ("fence", "code_block")]


def comparable_code_blocks(parsed: list[Token]) -> list[tuple[str, str]]:
  """Ignore JavaScript // comment text, preserving delimiters, line breaks and all other code."""
  blocks = []
  for info, code in code_blocks(parsed):
    if info == "js":
      # Templates, block comments and unquoted slashes require a parser; keep those blocks byte-for-byte.
      parts = list(JS_COMMENT_PARTS.finditer(code))
      if not any(part.lastgroup == "unsupported" for part in parts):
        code = JS_COMMENT_PARTS.sub(lambda part: "//" if part.lastgroup == "comment" else part[0], code)
    blocks.append((info, code))
  return blocks


def names_this_repository(text: str) -> bool:
  return "0xf3cd/celestial-calendar" in unquote(text).lower()


def misspelt_repo_url(target: str) -> bool:
  return names_this_repository(target) and not REPO_URL.fullmatch(target)


def resolve(name: str, target: str) -> tuple[Path, str] | None:
  """The path and fragment that a link in document `name` names, or None off the repository and for its releases."""
  # Split, then decode: an escaped `%23` belongs to the file name.
  repo_url = REPO_URL.fullmatch(target)
  if repo_url:
    if repo_url["releases"]:
      return None
    fragment = unquote(repo_url["fragment"] or "")
    if not repo_url["route"]:
      return REPO / "README.md", fragment
    return REPO_ROUTES[repo_url["route"]] / unquote(repo_url["path"]), fragment
  if re.match(r"[a-z][a-z0-9+.-]*:|//", target, re.IGNORECASE):
    return None
  file, _, fragment = target.partition("#")
  return ((REPO / name).parent / unquote(file) if file else REPO / name), unquote(fragment)


def link_problem(name: str, target: str) -> str | None:
  """What is wrong with a link in document `name`, or None for a link that resolves or is off the repository."""
  if misspelt_repo_url(target):
    suffixes = ", ".join(REPO_SUFFIXES)
    return f"{target} names this repository, which only {REPO_HOME} followed by one of these may do: {suffixes}"
  resolved = resolve(name, target)
  if resolved is None:
    return None
  path, fragment = resolved
  if not path.resolve().is_relative_to(REPO):
    return f"{target} resolves outside the repository; write the path relative to {name}"
  if path.resolve() not in tracked():
    return f"{target} names no file or directory that git tracks"
  if fragment and path.is_dir():
    return f"{target} puts a fragment on a directory"
  if fragment and fragment not in anchors(path):
    return f'{target} names no <a id="{fragment}"></a> in {path.name}'
  return None


def test_release_body_links_resolve_from_repository_root():
  targets = [target for _, target in links(tokens((REPO / "docs/RELEASE_NOTES.md").read_text()))]
  assert all(target.startswith("#") or re.match(r"https?://", target) for target in targets), (
    "Release-body links must use absolute HTTP(S) URLs or same-document anchors"
  )
  problems = [
    problem
    for target in targets
    if (problem := link_problem("docs/RELEASE_NOTES.md" if target.startswith("#") else "README.md", target))
  ]
  assert not problems, "\n".join(problems)


def bare_repo_urls(parsed: list[Token]) -> list[str]:
  """Words outside links that name this repository; GFM links a URL written as plain text, markdown-it does not."""
  found, depth = [], 0
  for token in parsed:
    depth += {"link_open": 1, "link_close": -1}.get(token.type, 0)
    if token.type == "text" and not depth:
      found += [word for word in token.content.split() if names_this_repository(word)]
  return found


def documents() -> list[str]:
  listing = subprocess.run(
    ["git", "ls-files", "-z", "*.md"], cwd=REPO, capture_output=True, text=True, check=True
  ).stdout
  return [file for file in listing.split("\0") if file]


@cache
def tracked() -> set[Path]:
  """The files git tracks and the directories above them, which GitHub shows; a checkout holds more."""
  listing = subprocess.run(["git", "ls-files", "-z"], cwd=REPO, capture_output=True, text=True, check=True).stdout
  files = [Path(file) for file in listing.split("\0") if file]
  return {REPO / path for file in files for path in (file, *file.parents)}


@pytest.mark.parametrize(("english", "chinese"), GUIDE_PAIRS)
def test_translated_guides_share_code_blocks(english, chinese):
  english_blocks = comparable_code_blocks(document(REPO / english))
  chinese_blocks = comparable_code_blocks(document(REPO / chinese))

  assert english_blocks
  assert chinese_blocks == english_blocks


@pytest.mark.parametrize(
  "code",
  [
    "console.log(bodies[1].distanceAu); // {comment}\n",
    "// {comment}\nconsole.log(1);\n",
    "console.log(\"https://example.com\", '// literal'); // {comment}\n",
    r"""console.log("escaped \" // literal", 'escaped \' // literal'); // {comment}""" + "\n",
  ],
)
def test_translated_javascript_comments_preserve_code(code):
  english = tokens("```js\n" + code.format(comment="no distance") + "```\n")
  chinese = tokens("```js\n" + code.format(comment="没有距离") + "```\n")
  assert code_blocks(english) != code_blocks(chinese)
  assert comparable_code_blocks(english) == comparable_code_blocks(chinese)


@pytest.mark.parametrize(
  ("english", "chinese"),
  [
    ("console.log(1); // value\n", "console.log(2); // 值\n"),
    ("console.log(1); // value\n", "console.warn(1); // 值\n"),
    ('console.log("// value");\n', 'console.log("// 值");\n'),
    ("console.log('// value');\n", "console.log('// 值');\n"),
    ('console.log("https://example.com/en");\n', 'console.log("https://example.com/zh");\n'),
    ("console.log(`// value`);\n", "console.log(`// 值`);\n"),
    ("const x = /[//]value/;\n", "const x = /[//]值/;\n"),
    ("const x = 1 /* // value */;\n", "const x = 1 /* // 值 */;\n"),
    ("console.log(1); // value\n", "console.log(1); // 值\nconsole.log(2);\n"),
    ("console.log(1); // value\n", "console.log(1); // 值\u2028console.log(2);\n"),
    ("console.log(1); // value\n", "console.log(1); // 值\u2029console.log(2);\n"),
    ("console.log(1); // value\n", "console.log(1);\n"),
    ("console.log(1); // value\n", "console.log(1); // 值\n\n"),
  ],
)
def test_translated_javascript_examples_reject_other_changes(english, chinese):
  assert comparable_code_blocks(tokens("```js\n" + english + "```\n")) != comparable_code_blocks(
    tokens("```js\n" + chinese + "```\n")
  )


@pytest.mark.parametrize("language", ["python", "sh", "text", ""])
def test_other_translated_fences_remain_exact(language):
  english = tokens(f"```{language}\n// value\n```\n")
  chinese = tokens(f"```{language}\n// 值\n```\n")
  assert comparable_code_blocks(english) != comparable_code_blocks(chinese)


def test_translated_fences_preserve_language_and_count():
  example = "```js\nconsole.log(1); // value\n```\n"
  assert comparable_code_blocks(tokens(example)) != comparable_code_blocks(tokens(example.replace("```js", "```text")))
  assert comparable_code_blocks(tokens(example)) != comparable_code_blocks(tokens(example + example))


def test_api_header_include_spellings_resolve():
  guide = (REPO / "docs/API.md").read_text(encoding="utf-8")
  spellings = re.findall(r'`"([^"\n]+\.hpp)"`', guide)
  assert spellings
  roots = [REPO / "src" / name for name in ("astro", "calendar", "util")]
  assert not [name for name in spellings if not any((root / name).is_file() for root in roots)]


@pytest.mark.parametrize(
  ("package", "language", "conversion", "display"),
  [
    (
      "python",
      "python",
      "upcoming_jde_tt = celestial.ut1_to_jde(upcoming.moment_ut1)",
      "celestial.jde_to_utc(upcoming_jde_tt)",
    ),
    (
      "javascript",
      "js",
      "const upcomingJdeTt = celestial.time.ut1ToJde(upcoming.momentUt1);",
      "celestial.time.jdeToUtc(upcomingJdeTt)",
    ),
  ],
)
def test_next_jieqi_utc_display_converts_the_selected_ut1_moment(package, language, conversion, display):
  programs = [
    code
    for info, code in code_blocks(document(REPO / "bindings" / package / "README.md"))
    if info == language and "Remaining UT1 days:" in code
  ]
  assert len(programs) == 1
  assert conversion in programs[0]
  assert display in programs[0]


@pytest.mark.parametrize(("english", "chinese"), GUIDE_PAIRS)
def test_translated_guides_share_anchors(english, chinese):
  english_anchors, chinese_anchors = anchors(REPO / english), anchors(REPO / chinese)

  assert english_anchors
  assert english_anchors - chinese_anchors == ANCHORS_ONLY_IN.get(english, set())
  assert chinese_anchors - english_anchors == ANCHORS_ONLY_IN.get(chinese, set())


def test_chinese_root_guide_links_what_it_does_not_copy():
  targets = set(link_targets(document(REPO / "README_ZH.md")))
  assert {f"README.md#{anchor}" for anchor in ANCHORS_ONLY_IN["README.md"]} <= targets


def test_model_explanation_has_one_shared_home():
  for name in ("README.md", "README_ZH.md", "docs/DESIGN.md", "docs/MIGRATING_1_0.md", "docs/API.md"):
    assert any("ALGORITHMS.md" in target for target in link_targets(document(REPO / name))), name
  for name in ("python", "javascript"):
    for edition in ("README.md", "README_ZH.md"):
      parsed = document(REPO / "bindings" / name / edition)
      targets = link_targets(parsed)
      assert any(target.endswith("ALGORITHMS.md#lunar-algorithms") for target in targets)
      assert any(target.endswith("ALGORITHMS.md#delta-t-models") for target in targets)
      headers = [
        token.content
        for index, token in enumerate(parsed)
        if token.type == "inline" and parsed[index - 1].type == "th_open"
      ]
      assert "Lunar-year domain" not in headers and "Hard year domain" not in headers


def test_build_guide_preserves_moved_maintenance_navigation():
  parsed = document(REPO / "docs/BUILDING.md")
  targets = link_targets(parsed)
  assert {f"MAINTAINING.md#{anchor}" for anchor in ("ci-jobs", "artifacts", "todo")} <= set(targets)
  assert {"ci-jobs", "artifacts", "todo"} <= anchors(REPO / "docs/MAINTAINING.md")
  assert "Workflow · job" not in visible_text(parsed)
  assert "Workflow · job" in visible_text(document(REPO / "docs/MAINTAINING.md"))


@pytest.mark.parametrize("guide", GUIDES, ids=lambda path: str(path.relative_to(REPO)))
def test_source_guide_distinguishes_checkout_from_installed_version(guide):
  text = visible_text(document(guide))
  expected = (
    ("本文对应其所在的源码版本", "可能与这份源码不同")
    if guide.name.endswith("_ZH.md")
    else ("accompanying source revision", "may differ")
  )
  assert all(phrase in text for phrase in expected)


def test_old_english_readme_points_to_the_guides():
  # Pages published with 0.7.0 and earlier link README_EN.md.
  assert {"README.md", "README_ZH.md"} <= set(link_targets(document(REPO / "README_EN.md")))


def test_markdown_holds_no_raw_html_beyond_comments_and_anchors():
  failures = [
    f'{name}: {html!r} is neither a comment nor an empty <a id="..."></a>; write it in Markdown'
    for name in documents()
    for html in unsupported_html(document(REPO / name))
  ]
  assert not failures, "\n".join(failures)


def test_links_name_existing_paths_and_explicit_anchors():
  assert "README.md" in documents()
  failures = []
  for name in documents():
    parsed = document(REPO / name)
    failures += [
      f"{name}: {url} names this repository outside a link; link it or put it in a code span"
      for url in bare_repo_urls(parsed)
    ]
    failures += [f"{name}: {problem}" for target in link_targets(parsed) if (problem := link_problem(name, target))]
  assert not failures, "\n".join(failures)


@pytest.mark.parametrize(
  ("guide", "block_index", "block_count", "example", "expected"),
  [
    ("README.md", 0, 1, None, "冬至 2026 (UT1):"),
    (
      "docs/UTC_CONVERSIONS.md",
      0,
      1,
      "docs/examples/utc_jieqi/example.cpp",
      "立冬\nUTC: 2026-11-07 09:52\nUTC+8: 2026-11-07 17:52\n",
    ),
    ("docs/OBSERVER.md", 0, 1, None, ""),
    ("docs/ALTITUDE_EVENTS.md", 0, 1, None, ""),
    ("docs/RISE_SET.md", 0, 2, None, "sunrise: absent\nlunar transit: "),
    ("docs/RISE_SET.md", 1, 2, None, ""),
    ("docs/APPARENT_DIAMETERS.md", 0, 1, None, ""),
  ],
)
def test_cpp_quickstart_compiles_and_runs(tmp_path, guide, block_index, block_count, example, expected):
  blocks = [code for info, code in code_blocks(document(REPO / guide)) if info == "cpp"]
  assert len(blocks) == block_count, "unexpected number of complete C++ programs"
  block = blocks[block_index]
  if example:
    assert (REPO / example).read_text(encoding="utf-8").endswith(block), "embedded C++ program differs from its source"
  source = tmp_path / "quickstart.cpp"
  source.write_text(block, encoding="utf-8")
  compiler = shlex.split(os.environ.get("CXX", ""))
  if not compiler:
    resolved = shutil.which("clang++-22") or shutil.which("clang++") or shutil.which("g++")
    if not resolved:
      pytest.fail("The C++ quickstart requires a C++23 compiler")
    compiler = [resolved]
  binary = tmp_path / "quickstart"
  command = [*compiler, "-std=c++23", "-Isrc/astro", "-Isrc/calendar", "-Isrc/util", str(source), "-o", str(binary)]
  subprocess.run(command, cwd=REPO, check=True, capture_output=True, text=True)
  output = subprocess.check_output([str(binary)], text=True, encoding="utf-8")
  assert output == expected if example or not expected else output.startswith(expected)


def test_rise_set_c11_example_runs_against_real_exports(tmp_path):
  source = REPO / "docs/examples/rise_set/main.c"
  obj = tmp_path / "rise_set.o"
  binary = tmp_path / "rise_set"
  c_compiler = shlex.split(os.environ.get("CC", "clang"))
  cpp_compiler = shlex.split(os.environ.get("CXX", "clang++"))
  subprocess.run(
    [
      *c_compiler,
      "-std=c11",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-pedantic",
      "-Isrc/shared_lib",
      "-c",
      str(source),
      "-o",
      str(obj),
    ],
    cwd=REPO,
    check=True,
    capture_output=True,
    text=True,
  )
  subprocess.run(
    [
      *cpp_compiler,
      "-std=c++23",
      "-Isrc/astro",
      "-Isrc/calendar",
      "-Isrc/util",
      str(obj),
      "src/shared_lib/lib_rise_set.cpp",
      "src/shared_lib/lib_astro.cpp",
      "src/shared_lib/lib.cpp",
      "-o",
      str(binary),
    ],
    cwd=REPO,
    check=True,
    capture_output=True,
    text=True,
  )
  output = subprocess.check_output([str(binary)], text=True)
  assert "sunrise: absent" in output and "sunset: absent" in output
  assert "solar transit: 2025-06-21" in output and "day UTC" in output


def test_altitude_c_program_compiles_as_c11_and_runs_against_the_real_exports(tmp_path):
  blocks = [code for info, code in code_blocks(document(REPO / "docs/ALTITUDE_EVENTS.md")) if info == "c"]
  assert len(blocks) == 1, "expected one complete altitude C program"
  source = tmp_path / "altitude.c"
  source.write_text(blocks[0], encoding="utf-8")
  obj = tmp_path / "altitude.o"
  binary = tmp_path / "altitude"
  c_compiler = shlex.split(os.environ.get("CC", "clang"))
  cpp_compiler = shlex.split(os.environ.get("CXX", "clang++"))
  subprocess.run(
    [*c_compiler, "-std=c11", "-Isrc/shared_lib", "-c", str(source), "-o", str(obj)],
    cwd=REPO,
    check=True,
    capture_output=True,
    text=True,
  )
  subprocess.run(
    [
      *cpp_compiler,
      "-std=c++23",
      "-Isrc/astro",
      "-Isrc/calendar",
      "-Isrc/util",
      str(obj),
      "src/shared_lib/lib_altitude.cpp",
      "src/shared_lib/lib.cpp",
      "-o",
      str(binary),
    ],
    cwd=REPO,
    check=True,
    capture_output=True,
    text=True,
  )
  assert subprocess.check_output([str(binary)], text=True) == ""


@pytest.mark.parametrize(
  ("guide", "block_index", "block_count", "export_source", "truncated"),
  [
    ("docs/APPARENT_DIAMETERS.md", 0, 1, "lib_diameter.cpp", False),
    ("docs/OBSERVER.md", 0, 1, "lib_observer.cpp", False),
    ("docs/API.md", 1, 2, "lib_events.cpp", False),
    ("docs/API.md", 1, 2, "lib_events.cpp", True),
  ],
)
def test_c_query_examples_compile_and_run(tmp_path, guide, block_index, block_count, export_source, truncated):
  blocks = [code for info, code in code_blocks(document(REPO / guide)) if info == "c"]
  assert len(blocks) == block_count, "unexpected number of complete C programs"
  block = blocks[block_index]
  if truncated:
    assert block.count("slots, 8") == 1
    block = block.replace("slots, 8", "slots, 0", 1)
  source = tmp_path / "query.c"
  source.write_text(block, encoding="utf-8")
  obj = tmp_path / "query.o"
  binary = tmp_path / "query"
  c_compiler = shlex.split(os.environ.get("CC", "clang"))
  cpp_compiler = shlex.split(os.environ.get("CXX", "clang++"))
  subprocess.run(
    [
      *c_compiler,
      "-std=c11",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-pedantic",
      "-Isrc/shared_lib",
      "-c",
      str(source),
      "-o",
      str(obj),
    ],
    cwd=REPO,
    check=True,
    capture_output=True,
    text=True,
  )
  subprocess.run(
    [
      *cpp_compiler,
      "-std=c++23",
      "-Isrc/astro",
      "-Isrc/calendar",
      "-Isrc/util",
      str(obj),
      f"src/shared_lib/{export_source}",
      "src/shared_lib/lib.cpp",
      "-o",
      str(binary),
    ],
    cwd=REPO,
    check=True,
    capture_output=True,
    text=True,
  )
  result = subprocess.run([str(binary)], capture_output=True, text=True)
  if truncated:
    assert result.returncode == 1
    assert result.stdout == ""
    assert result.stderr.startswith("Longitude event output truncated: 0 of ")
  else:
    result.check_returncode()
    assert result.stderr == ""
    if guide == "docs/OBSERVER.md":
      assert result.stdout == ""
    else:
      assert result.stdout
    if guide == "docs/APPARENT_DIAMETERS.md":
      assert re.fullmatch(r"Moon diameter: [0-9.]+ arcsec\n", result.stdout)


@pytest.fixture
def python_reader():
  spec = importlib.util.spec_from_file_location("doc_examples_reader", PYTHON_READER)
  module = importlib.util.module_from_spec(spec)
  spec.loader.exec_module(module)
  return module


def node_command():
  node = shutil.which("node")
  assert node, "documentation reader comparison requires Node"
  return node


@pytest.mark.parametrize("guide", GUIDES, ids=lambda path: str(path.relative_to(REPO)))
def test_installed_consumers_read_every_rendered_fence(python_reader, guide):
  text = guide.read_text(encoding="utf-8")
  canonical = code_blocks(document(guide))
  assert canonical
  assert python_reader.read_fences(text) == canonical
  node = subprocess.run(
    [node_command(), str(NODE_READER), "--fences-json", str(guide)],
    check=True,
    capture_output=True,
    encoding="utf-8",
  )
  assert json.loads(node.stdout) == [list(block) for block in canonical]


@pytest.mark.parametrize("guide", ["README.md", "bindings/python/README.md"])
def test_python_fences_are_all_classified(python_reader, guide):
  text = (REPO / guide).read_text(encoding="utf-8")
  selected = python_reader.programs(text)
  assert selected == [body for info, body in code_blocks(document(REPO / guide)) if info == "python"]
  with pytest.raises(AssertionError, match="unclassified"):
    python_reader.programs(text + "\n```unknown\nnew program\n```\n")
  with pytest.raises(AssertionError, match="missing Python"):
    python_reader.programs("```sh\npython example.py\n```\n")


def test_python_added_programs_execute_without_shared_imports(python_reader, tmp_path, monkeypatch):
  monkeypatch.setenv("PYTHONIOENCODING", "ascii")
  text = "```python\nimport math\nprint(math.pi > 3)\n```\n"
  text += "\n```python\nprint('冬至')\n```\n"
  selected = python_reader.programs(text)
  assert len(selected) == 2
  assert [python_reader.run_program(code, tmp_path) for code in selected] == ["True\n", "冬至\n"]
  with pytest.raises(AssertionError, match="NameError"):
    python_reader.run_program("print(math.pi)\n", tmp_path)
  with pytest.raises(AssertionError, match="displayed output mismatch"):
    python_reader.run_program("print('actual')\n", tmp_path, "wrong\n")
  with pytest.raises(AssertionError, match=r"\\u51ac") as failure:
    python_reader.run_program("raise RuntimeError('冬至')\n", tmp_path)
  assert str(failure.value).isascii()


def test_python_output_and_metadata_controls(python_reader):
  root = (REPO / "README.md").read_text(encoding="utf-8")
  expected = python_reader.expected_output(root)
  assert expected != python_reader.expected_output(root.replace(expected, "wrong output\n"))
  for text in ("", root + "\n```text\nextra\n```\n"):
    with pytest.raises(AssertionError, match="exactly one"):
      python_reader.expected_output(text)
  raw = "Name: celestial-calendar\r\n\r\n# Guide\r\n冬至\r\n"
  assert python_reader.metadata_description(raw) == "# Guide\n冬至\n"
  with pytest.raises(AssertionError, match="missing METADATA"):
    python_reader.metadata_description("Name: celestial-calendar\n")


def test_python_program_rejects_checkout_cwd_before_writing_or_launching(python_reader, tmp_path, monkeypatch):
  checkout = tmp_path / "checkout"
  cwd = checkout / "nested"
  cwd.mkdir(parents=True)
  monkeypatch.setattr(python_reader, "REPO", checkout)
  monkeypatch.setattr(python_reader.subprocess, "run", lambda *args, **kwargs: pytest.fail("child was launched"))
  with pytest.raises(AssertionError, match="outside the checkout"):
    python_reader.run_program("print('example')\n", cwd)
  assert not list(cwd.iterdir())


@pytest.mark.parametrize("in_checkout", [False, True])
def test_python_provenance_accepts_installed_venv_members(python_reader, tmp_path, monkeypatch, in_checkout):
  checkout = tmp_path / "checkout"
  monkeypatch.setattr(python_reader, "REPO", checkout)
  prefix = (checkout if in_checkout else tmp_path) / "current-venv"
  package = prefix / "lib/site-packages/celestial_calendar/__init__.py"
  native = package.parent / "_native/native.so"
  record = {
    "package": str(package),
    "native": str(native),
    "prefix": str(prefix),
    "files": [str(package), str(native)],
  }
  python_reader.verify_provenance(record)


@pytest.mark.parametrize("key", ["package", "native"])
@pytest.mark.parametrize("fault", ["source", "nonmember", "wrong-prefix"])
def test_python_provenance_rejects_source_nonmember_and_wrong_prefix(python_reader, tmp_path, monkeypatch, key, fault):
  checkout = tmp_path / "checkout"
  monkeypatch.setattr(python_reader, "REPO", checkout)
  prefix = checkout / "current-venv"
  package = prefix / "lib/site-packages/celestial_calendar/__init__.py"
  native = package.parent / "_native/native.so"
  record = {
    "package": str(package),
    "native": str(native),
    "prefix": str(prefix),
    "files": [str(package), str(native)],
  }
  python_reader.verify_provenance(record)
  if fault == "source":
    record[key] = str(checkout / "bindings/python/src/celestial_calendar" / Path(record[key]).name)
    record["prefix"] = str(checkout)
    record["files"] = [record["package"], record["native"]]
  elif fault == "nonmember":
    record["files"].remove(record[key])
  else:
    record[key] = str(checkout / "other-venv" / Path(record[key]).name)
    record["files"] = [record["package"], record["native"]]
  message = "checkout import" if fault == "source" else "distribution member"
  with pytest.raises(AssertionError, match=f"{message}: {key}"):
    python_reader.verify_provenance(record)


@pytest.mark.parametrize("skip", [False, True])
def test_python_main_reconciles_actual_execution_count(python_reader, tmp_path, monkeypatch, skip):
  source = PYTHON_READER.read_text(encoding="utf-8")
  if skip:
    assert source.count("for code in selected:") == 1
    source = source.replace("for code in selected:", "for code in selected[:1]:")
    exec(compile(source, str(PYTHON_READER), "exec"), python_reader.__dict__)
  root = tmp_path / "checkout"
  (root / "bindings/python").mkdir(parents=True)
  guide = (
    "<!-- package-context -->source<!-- /package-context -->\n"
    "```python\nprint('one')\n```\n\n```python\nprint('two')\n```\n"
  )
  (root / "bindings/python/README.md").write_text(guide, encoding="utf-8")
  (root / "README.md").write_text("```python\nprint('root')\n```\n\n```text\nroot\n```\n", encoding="utf-8")
  (root / "docs").mkdir()
  (root / "docs/OBSERVER.md").write_text("```python\nprint('observer')\n```\n", encoding="utf-8")
  (root / "docs/APPARENT_DIAMETERS.md").write_text("```python\nprint('diameter')\n```\n", encoding="utf-8")
  (root / "docs/ALTITUDE_EVENTS.md").write_text("```python\nprint('altitude')\n```\n", encoding="utf-8")
  (root / "docs/RISE_SET.md").write_text("```python\nprint('daily')\n```\n", encoding="utf-8")
  calls = []

  def run(code, cwd, expected=None):
    calls.append(code)
    if code.startswith("import importlib.metadata"):
      return json.dumps(
        {
          "metadata": "Name: celestial-calendar\n\n" + python_reader.render_readme(guide, "1.2.0", "a" * 40),
          "version": "1.2.0",
          "urls": [f"{label}, {url}" for label, url in python_reader.python_urls("a" * 40).items()],
        }
      )
    return expected or "unused\n"

  monkeypatch.setattr(python_reader, "REPO", root)
  monkeypatch.setattr(python_reader, "run_program", run)
  monkeypatch.setattr(python_reader, "verify_provenance", lambda record: None)
  monkeypatch.setattr(python_reader.subprocess, "check_output", lambda *args, **kwargs: "a" * 40 + "\n")
  if skip:
    with pytest.raises(AssertionError):
      python_reader.main()
  else:
    python_reader.main()
    assert calls[1:] == [
      "print('root')\n",
      "print('one')\n",
      "print('two')\n",
      "print('observer')\n",
      "print('diameter')\n",
      "print('altitude')\n",
      "print('daily')\n",
    ]


def test_node_skipped_program_is_rejected(tmp_path):
  source = NODE_READER.read_text(encoding="utf-8")
  assert source.count("for (const code of selected)") == 1
  mutated = tmp_path / "doc_examples.mjs"
  mutated.write_text(source.replace("for (const code of selected)", "for (const code of selected.slice(0, 1))"))
  driver = f"""
import assert from 'node:assert/strict';
import {{ runPrograms }} from {json.dumps(mutated.as_uri())};
await assert.rejects(() => runPrograms('```js\\nconsole.log(1);\\n```\\n```js\\nconsole.log(2);\\n```\\n',
  {json.dumps(str(tmp_path))}, '@0xf3cd/celestial'), /1 !== 2/);
console.log('PASS skipped JavaScript program rejected');
"""
  result = subprocess.run(
    [node_command(), "--input-type=module", "-e", driver], cwd=tmp_path, capture_output=True, encoding="utf-8"
  )
  assert result.returncode == 0, result.stdout + result.stderr
  assert result.stdout == "PASS skipped JavaScript program rejected\n"


def test_node_program_coverage_isolation_and_output_controls(tmp_path):
  # Each rejection reaches a launched Node/Python runtime; a missing tool is not a detected example defect.
  guides = ["README.md", "bindings/javascript/README.md", "bindings/javascript-alias/README.md"]
  source = f"""
import assert from 'node:assert/strict';
import {{ readFile }} from 'node:fs/promises';
import {{ programs, readFences, expectedOutput, runPrograms }} from {json.dumps(NODE_READER.as_uri())};
const cwd = {json.dumps(str(tmp_path))};
const fence = (kind, body) => '```' + kind + '\\n' + body + '\\n```\\n';
const text = fence('js', 'import assert from "node:assert/strict"; assert(true);')
  + fence('js', 'console.log("冬至");');
assert.equal(programs(text).length, 2);
assert.equal(await runPrograms(text, cwd, '@0xf3cd/celestial'), 2);
assert.throws(() => programs(fence('sh', 'node example.mjs')), /missing JavaScript/);
assert.throws(() => programs(text + fence('unknown', 'new')), /unclassified/);
await assert.rejects(
  () => runPrograms(fence('js', 'console.log(missingImport);'), cwd, '@0xf3cd/celestial'), /ReferenceError/);
await assert.rejects(
  () => runPrograms(fence('js', 'console.log("actual");'), cwd, '@0xf3cd/celestial', 'wrong\\n'), /displayed output/);
assert.throws(() => expectedOutput(''), /exactly one/);
assert.throws(() => expectedOutput(fence('text', 'one') + fence('text', 'two')), /exactly one/);
assert.deepEqual(readFences('<!--\\n' + fence('js', 'hidden') + '-->\\n' + text).length, 2);
for (const guide of {json.dumps([str(REPO / name) for name in guides])}) {{
  const blocks = readFences(await readFile(guide, 'utf8'));
  assert.equal(programs(await readFile(guide, 'utf8')).length, blocks.filter(([info]) => info === 'js').length);
}}
console.log('PASS Node displayed-program controls');
"""
  result = subprocess.run(
    [node_command(), "--input-type=module", "-e", source], cwd=tmp_path, capture_output=True, encoding="utf-8"
  )
  assert result.returncode == 0, result.stdout + result.stderr
  assert result.stdout == "PASS Node displayed-program controls\n"


@pytest.mark.parametrize(
  ("text", "targets"),
  [
    ("[a](x.md) ![i](y.png#f) <https://e.org/>\n", ["x.md", "y.png#f", "https://e.org/"]),
    ("[a][r]\n\n[r]:\n  z.md\n", ["z.md"]),
    ("`[c](code.md)`\n\n```md\n[f](fence.md)\n```\n\n<!-- [h](hidden.md) -->\n\n[unused]: unused.md\n", []),
    ("| `a | [t](t.md) | b` |\n|---|---|---|\n", ["t.md"]),
  ],
)
def test_link_targets_are_the_rendered_links(text, targets):
  assert link_targets(tokens(text)) == targets


@pytest.mark.parametrize(
  ("target", "file", "fragment"),
  [
    ("../README.md%23license", "README.md#license", ""),
    ("../w%20x.md#%E8%AE%B8%E5%8F%AF%E8%AF%81", "w x.md", "许可证"),
    ("#license", "DESIGN.md", "license"),
    ("../README.md#a:b", "README.md", "a:b"),
    ("https://github.com/0xf3cd/celestial-calendar/blob/main/docs/API.md#c-abi", "API.md", "c-abi"),
    ("https://github.com/0xf3cd/celestial-calendar/blob/main/w%20x.md#%E8%AE%B8%E5%8F%AF", "w x.md", "许可"),
    ("https://github.com/0xf3cd/celestial-calendar/tree/main/docs", "docs", ""),
    ("https://github.com/0xf3cd/celestial-calendar#cpp", "README.md", "cpp"),
    ("https://github.com/0xf3cd/celestial-calendar/actions/workflows/core_tests.yml", "core_tests.yml", ""),
  ],
)
def test_targets_resolve_to_a_file_and_fragment(target, file, fragment):
  path, anchor = resolve("docs/DESIGN.md", target)
  assert (path.name, anchor) == (file, fragment)


@pytest.mark.parametrize(
  "target",
  [
    "https://example.org/a#b",
    "//example.org/a",
    "mailto:a@example.org",
    "https://github.com/0xf3cd/celestial-calendar/releases",
  ],
)
def test_targets_off_the_repository_resolve_to_nothing(target):
  assert resolve("README.md", target) is None


def test_repository_root_url_resolves_to_the_root():
  assert resolve("docs/DESIGN.md", f"{REPO_HOME}/tree/main/#time-scales") == (REPO, "time-scales")


@pytest.mark.parametrize(
  ("target", "misspelt"),
  [
    ("https://github.com:443/0xf3cd/celestial-calendar/blob/main/x.md", True),
    ("https://github.com/0xf3c%64/celestial-calendar/blob/main/x.md", True),
    ("http://www.github.com/0xf3cd/celestial-calendar/blob/main/x.md", True),
    ("https://GitHub.com/0xF3CD/celestial-calendar", True),
    ("https://github.com/0xf3cd/celestial-calendar/blob/MAIN/x.md", True),
    ("https://raw.githubusercontent.com/0xf3cd/celestial-calendar/main/x.md", True),
    ("https://github.com/0xf3cd/celestial-calendar-fork", True),
    ("https://github.com/0xf3cd/celestial-calendar/raw/main/x.md", True),
    ("https://github.com/0xf3cd/celestial-calendar//blob/main/x.md", True),
    ("https://github.com/0xf3cd/celestial-calendar/blob/main/x.md?raw=1", True),
    ("https://github.com/0xf3cd/celestial-calendar/tree/main", True),
    ("https://github.com/0xf3cd/celestial-calendar/releases#v0.7.0", True),
    ("https://github.com/0xf3cd/celestial-calendar/releases/", True),
    ("https://github.com/0xf3cd/celestial-calendar", False),
    ("https://github.com/0xf3cd/celestial-calendar#cpp", False),
    ("https://github.com/0xf3cd/celestial-calendar/releases", False),
    ("https://github.com/0xf3cd/celestial-calendar/actions/workflows/core_tests.yml", False),
    ("https://github.com/0xf3cd/celestial-calendar/tree/main/bindings/javascript", False),
    ("../README.md#license", False),
  ],
)
def test_repository_links_take_one_spelling(target, misspelt):
  assert misspelt_repo_url(target) is misspelt


@pytest.mark.parametrize(
  ("target", "problem"),
  [
    ("http://github.com/0xf3cd/celestial-calendar/blob/main/README.md", "names this repository"),
    ("//github.com/0xf3cd/celestial-calendar/blob/main/README.md", "names this repository"),
    ("/usr", "resolves outside the repository; write the path relative to docs/DESIGN.md"),
    ("../../../../../../../../../../usr", "resolves outside the repository; write the path relative to docs/DESIGN.md"),
    (
      f"{REPO_HOME}/tree/main/../../../../../../../../../../usr",
      "resolves outside the repository; write the path relative to docs/DESIGN.md",
    ),
    ("../nonexistent.md", "names no file or directory that git tracks"),
    ("../.git", "names no file or directory that git tracks"),
    ("../src#layers", "puts a fragment on a directory"),
    (f"{REPO_HOME}/tree/main/docs#a", "puts a fragment on a directory"),
    ("../README.md#nonexistent", 'names no <a id="nonexistent"></a> in README.md'),
    (f"{REPO_HOME}#readme", 'names no <a id="readme"></a> in README.md'),
    (f"{REPO_HOME}/raw/main/README.md", "names this repository"),
    ("https://img.shields.io/github/stars/0xf3cd/celestial-calendar", "names this repository"),
    (f"{REPO_HOME}/actions/workflows/nonexistent.yml", "names no file or directory that git tracks"),
    ("../README.md#license", None),
    ("../src", None),
    ("../bindings", None),
    ("../src/util", None),
    ("../third_party", None),
    (f"{REPO_HOME}/tree/main/", None),
    (f"{REPO_HOME}/blob/main/README.md#license", None),
    ("https://example.org/a#b", None),
  ],
)
def test_link_problems_are_named(target, problem):
  found = link_problem("docs/DESIGN.md", target)
  assert found is None if problem is None else (found or "").startswith(f"{target} {problem}")


@pytest.mark.parametrize("suffix", REPO_SUFFIXES)
def test_listed_suffixes_are_the_ones_accepted(suffix):
  link = REPO_HOME + suffix.replace("<path>", "README.md").removesuffix("[#<fragment>]")
  assert not misspelt_repo_url(link)
  assert misspelt_repo_url(f"{link}#a") is not suffix.endswith("[#<fragment>]")


def test_misspelt_links_are_reported_with_every_suffix():
  problem = link_problem("README.md", f"{REPO_HOME}/raw/main/README.md")
  assert problem.endswith(f"{REPO_HOME} followed by one of these may do: {', '.join(REPO_SUFFIXES)}")
  listed = {suffix.removesuffix("[#<fragment>]").removesuffix("/<path>") for suffix in REPO_SUFFIXES}
  assert listed == {"", "/releases", *(f"/{route}" for route in REPO_ROUTES)}


def test_anchors_are_the_empty_anchor_tags(tmp_path):
  page = tmp_path / "page.md"
  page.write_text('<a id="a"></a>\n\n`<a id="code">`\n\n<!-- <a id="hidden"></a> -->\n', encoding="utf-8")
  assert anchors(page) == {"a"}


def test_code_blocks_are_the_rendered_blocks():
  text = "~~~sh\nls\n~~~\n\n- ```python\n  print(1)\n  ```\n\nInline `x`.\n\n    indented\n"
  assert code_blocks(tokens(text)) == [("sh", "ls\n"), ("python", "print(1)\n"), ("", "indented\n")]


def test_version_sentence_is_read_from_the_text_alone():
  text = '[status](https://e.org "describes version 9.9.9.") <!-- 本文对应 9.9.9 -->\n\n'
  text += "See `x`. This guide describes\nversion **0.8.0**.\n"
  assert visible_text(tokens(text)) == "\nstatus \nSee x. This guide describes version 0.8.0."


def test_links_are_the_rendered_links():
  text = "[a](x.md#1) and `[b](y.md)` and <!-- [c](z.md) --> and [`d`](w.md)\n"
  assert links(tokens(text)) == [("a", "x.md#1"), ("d", "w.md")]


def test_section_text_is_the_rendered_prose_of_one_section():
  text = "# T\n\n## Rules\n\nUnder MIT. <!-- not here -->\n\n```\nfenced\n```\n\n### Sub\n\nkept\n\n## Next\n\nother\n"
  assert section_text(text, "Rules") == "\nUnder MIT. \nSub\nkept"
  assert section_text(text, "Next") == "\nother"
  assert section_text(text, "Sub") is None  # only ## headings address a section
  assert section_text(text, "Missing") is None
  assert section_text("## A\n\none\n\n## A\n\ntwo\n", "A") is None
  assert section_text("# A\n\ntop\n", "A") is None  # not a level-2 heading


def test_bare_repo_urls_are_found_outside_links_and_code():
  url, www, port = (
    "https://github.com/0xf3cd/celestial-calendar/blob/main/x.md",
    "www.github.com/0xf3cd/celestial-calendar/tree/main/y",
    "https://github.com:443/0xf3c%64/celestial-calendar",
  )
  text = f"<{url}> [{url}]({url}) `{url}`\n\nsee {url} and {www} or {port}\n"
  assert bare_repo_urls(tokens(text)) == [url, www, port]


@pytest.mark.parametrize(
  "text",
  [
    '<script>\n<a href="gone.md">x</a>\n</script>\n',
    "<a href='gone.md'>x</a>\n",
    "<pre><code>only here\n</pre>\n",
    '<p id="p">p</p>\n',
    "</a>\n\nhttps://github.com/0xf3cd/celestial-calendar/blob/main/gone.md\n",
    'Open <a id="x">anchor\n',
    "<!--\nh\n--> v <!--\nh\n-->\n",
    "a\n\n<!--\nunclosed\n",
    '<!-- a --!> <a href="gone.md">x</a> -->\n',
    "<!-->\n",
    '<a id="r5&amp;x"></a>\n',
    '<a id="Upper"></a>\n',
  ],
)
def test_other_raw_html_is_reported(text):
  assert unsupported_html(tokens(text))


def test_comments_and_empty_anchors_are_not_reported():
  text = (
    '<!--\n  Header.\n-->\n# T\n<!-- marker -->\n| a |\n|---|\n\n<a id="x"></a><a id="y"></a>\n## H <!-- note -->\n'
  )
  assert unsupported_html(tokens(text)) == []
