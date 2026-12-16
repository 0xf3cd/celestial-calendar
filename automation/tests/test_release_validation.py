# CelestialCalendar:
#   A C++23-style library that performs astronomical calculations and date conversions between
#   Gregorian and Chinese Lunar calendars.
#
# Copyright (C) 2026 Ningqi Wang (0xf3cd)
# Email: nq.maigre@gmail.com
# Repo : https://github.com/0xf3cd/celestial-calendar
#
# SPDX-License-Identifier: MIT

import gzip
import hashlib
import io
import json
import tarfile
import zipfile
from itertools import count
from pathlib import Path, PurePosixPath
from types import SimpleNamespace

import pytest

from automation.markdown_source import links, tokens
from toolbox import release_validation
from toolbox import package_docs
from automation.tests.test_python_aliases import write_alias_wheel
from toolbox.artifact_downloader import project_version
from toolbox.build_npm import ALIAS_ALLOWLIST, ALIAS_NAME, PACKAGE_NAME, PACK_ALLOWLIST, staging_manifest
from toolbox.release_validation import (
  NATIVE_ARCHIVES,
  PYTHON_ARTIFACTS,
  SOURCE_ARTIFACTS,
  _native_layout,
  _runtime_matrix,
  npm_archive_payload,
  stage_release_candidate,
  validate_release_candidate,
  validate_release_archives,
  validate_release_document_versions,
  validate_wheel_sidecars,
)


VERSION = project_version()
COMMIT = "a" * 40
MAJOR, MINOR, _PATCH = VERSION.split(".")
SOVERSION = f"{MAJOR}.{MINOR}" if MAJOR == "0" else MAJOR
TARBALL = f"0xf3cd-celestial-{VERSION}.tgz"
ALIAS_TARBALL = f"celestial-calendar-{VERSION}.tgz"
LICENSE_BYTES = (Path(__file__).parents[2] / "LICENSE").read_bytes()
NOTICE_BYTES = (Path(__file__).parents[2] / "THIRD_PARTY_NOTICES.txt").read_bytes()
LICENSE_MUTATIONS = ("missing", "changed", "duplicate", "renamed", "extra")
NOTICE_MUTATIONS = LICENSE_MUTATIONS
NATIVE_MEMBERS = {
  "linux_amd64.zip": [
    "LICENSE",
    "THIRD_PARTY_NOTICES.txt",
    "build_info.json",
    "cpu_info.json",
    "include/celestial.h",
    "lib/libcelestial_calendar.so",
    f"lib/libcelestial_calendar.so.{SOVERSION}",
    f"lib/libcelestial_calendar.so.{VERSION}",
  ],
  "linux_arm64.zip": [
    "LICENSE",
    "THIRD_PARTY_NOTICES.txt",
    "build_info.json",
    "cpu_info.json",
    "include/celestial.h",
    "lib/libcelestial_calendar.so",
    f"lib/libcelestial_calendar.so.{SOVERSION}",
    f"lib/libcelestial_calendar.so.{VERSION}",
  ],
  "macos_arm64.zip": [
    "LICENSE",
    "THIRD_PARTY_NOTICES.txt",
    "build_info.json",
    "cpu_info.json",
    "include/celestial.h",
    "lib/libcelestial_calendar.dylib",
    f"lib/libcelestial_calendar.{SOVERSION}.dylib",
    f"lib/libcelestial_calendar.{VERSION}.dylib",
  ],
  "windows_x86_64.zip": [
    "LICENSE",
    "THIRD_PARTY_NOTICES.txt",
    "build_info.json",
    "cpu_info.json",
    "include/celestial.h",
    "bin/celestial_calendar.dll",
    "lib/celestial_calendar.lib",
  ],
}
RUNTIME_FLOORS = {
  "linux_amd64.zip": {
    "supported": {"glibc": "2.28", "glibcxx": "3.4.21"},
    "measured": {"glibc": "2.26", "glibcxx": "3.4.21"},
  },
  "linux_arm64.zip": {
    "supported": {"glibc": "2.28", "glibcxx": "3.4.21"},
    "measured": {"glibc": "2.17", "glibcxx": "3.4.21"},
  },
  "macos_arm64.zip": {"supported": {"macos": "15.0"}, "measured": {"macos": "15.0"}},
  "windows_x86_64.zip": {
    "supported": {"windows": "not_declared"},
    "measured": {"msvc_runtime": "static"},
  },
}


@pytest.fixture(autouse=True)
def documentation_source(monkeypatch):
  monkeypatch.setattr(package_docs, "source_sha", lambda root=package_docs.ROOT: COMMIT)


def write_zip(path, members):
  with zipfile.ZipFile(path, "w") as archive:
    seen = set()
    for name, content in members:
      if name in seen:
        with pytest.warns(UserWarning, match="Duplicate name"):
          archive.writestr(name, content)
      else:
        archive.writestr(name, content)
        seen.add(name)
  return path


def mutate_member(members, basename, mutation):
  member_index = next(index for index, (name, _content) in enumerate(members) if PurePosixPath(name).name == basename)
  name, content = members[member_index]
  if mutation == "missing":
    return [member for index, member in enumerate(members) if index != member_index]
  if mutation == "changed":
    return [*members[:member_index], (name, b"changed member"), *members[member_index + 1 :]]
  if mutation == "duplicate":
    return [*members, (name, content)]
  if mutation == "renamed":
    return [*members[:member_index], (f"renamed/{name}", content), *members[member_index + 1 :]]
  if mutation == "extra":
    return [*members, (f"extra/{basename}", content)]
  raise AssertionError(f"unknown {basename} mutation: {mutation}")


def mutate_license(members, mutation):
  return mutate_member(members, "LICENSE", mutation)


def mutate_notice(members, mutation):
  return mutate_member(members, "THIRD_PARTY_NOTICES.txt", mutation)


def npm_tarball(members=None, package_name=PACKAGE_NAME):
  members = (
    [
      ("package/LICENSE", LICENSE_BYTES),
      ("package/THIRD_PARTY_NOTICES.txt", NOTICE_BYTES),
    ]
    if members is None
    else members
  )
  allowlist = ALIAS_ALLOWLIST if package_name == ALIAS_NAME else PACK_ALLOWLIST
  members = [
    *members,
    *(
      (
        f"package/{name}",
        json.dumps(staging_manifest(VERSION, package_name, COMMIT)).encode()
        if name == "package.json"
        else (
          package_docs.render_readme(
            (
              package_docs.ROOT
              / (
                "bindings/javascript-alias/README.md" if package_name == ALIAS_NAME else "bindings/javascript/README.md"
              )
            ).read_text(),
            VERSION,
            COMMIT,
          ).encode()
          if name == "README.md"
          else b"fixture"
        ),
      )
      for name in sorted(allowlist - {"LICENSE", "THIRD_PARTY_NOTICES.txt"})
    ),
  ]
  if package_name == ALIAS_NAME:
    members = [(name, content) for name, content in members if name != "package/THIRD_PARTY_NOTICES.txt"]
  payload = io.BytesIO()
  with tarfile.open(fileobj=payload, mode="w:gz") as archive:
    for name, content in members:
      info = tarfile.TarInfo(name)
      info.mtime = 0
      info.size = len(content)
      archive.addfile(info, io.BytesIO(content))
  return payload.getvalue()


def wasm_members(tarball_name=TARBALL, package_name=PACKAGE_NAME, package_version=VERSION, tarball=None):
  tarball = npm_tarball() if tarball is None else tarball
  digest = hashlib.sha256(tarball).hexdigest()
  pack = [
    {
      "name": package_name,
      "version": package_version,
      "filename": tarball_name,
      "files": [{"path": name} for name in sorted(PACK_ALLOWLIST)],
    }
  ]
  alias = npm_tarball(package_name=ALIAS_NAME)
  alias_pack = [
    {
      "name": ALIAS_NAME,
      "version": package_version,
      "filename": ALIAS_TARBALL,
      "files": [{"path": name} for name in sorted(ALIAS_ALLOWLIST)],
    }
  ]
  return [
    ("celestial-jieqi.mjs", b"mjs"),
    ("celestial-jieqi.wasm", b"wasm"),
    ("LICENSE", LICENSE_BYTES),
    ("THIRD_PARTY_NOTICES.txt", NOTICE_BYTES),
    (tarball_name, tarball),
    ("npm-pack.json", json.dumps(pack).encode()),
    ("npm-pack.sha256", f"{digest}  {tarball_name}\n".encode()),
    (ALIAS_TARBALL, alias),
    ("npm-alias-pack.json", json.dumps(alias_pack).encode()),
    ("npm-alias-pack.sha256", f"{hashlib.sha256(alias).hexdigest()}  {ALIAS_TARBALL}\n".encode()),
  ]


def write_wasm_archive(directory):
  return write_zip(directory / "celestial-wasm.zip", wasm_members())


def native_members(filename, build_version=VERSION):
  members = []
  hashes = {}
  for name in NATIVE_MEMBERS[filename]:
    if name == "LICENSE":
      content = LICENSE_BYTES
    elif name == "THIRD_PARTY_NOTICES.txt":
      content = NOTICE_BYTES
    else:
      content = f"payload:{name}".encode()
    members.append((name, content))
    if name.endswith((".so", f".so.{SOVERSION}", f".so.{VERSION}", ".dylib", ".dll")):
      hashes[name.rsplit("/", maxsplit=1)[-1]] = hashlib.sha256(content).hexdigest()
  build_info = {
    "build_version": build_version,
    "runtime_floor": RUNTIME_FLOORS[filename],
    "sha256": hashes,
  }
  return [
    (name, json.dumps(build_info).encode() if name == "build_info.json" else content) for name, content in members
  ]


def write_release_archives(directory):
  paths = [write_wasm_archive(directory)]
  paths.extend(write_zip(directory / filename, native_members(filename)) for filename in NATIVE_MEMBERS)
  return paths


def write_wheel_named(directory, name, members=None):
  wheel = directory / name
  members = (
    [
      (f"celestial_calendar-{VERSION}.dist-info/licenses/LICENSE", LICENSE_BYTES),
      (f"celestial_calendar-{VERSION}.dist-info/licenses/THIRD_PARTY_NOTICES.txt", NOTICE_BYTES),
      (
        f"celestial_calendar-{VERSION}.dist-info/METADATA",
        (
          f"Name: celestial-calendar\nVersion: {VERSION}\nDescription-Content-Type: text/markdown\n"
          + "".join(f"Project-URL: {label}, {url}\n" for label, url in package_docs.python_urls(COMMIT).items())
          + "\n"
          + package_docs.render_readme((package_docs.ROOT / "bindings/python/README.md").read_text(), VERSION, COMMIT)
        ).encode(),
      ),
    ]
    if members is None
    else members
  )
  write_zip(wheel, members)
  content = wheel.read_bytes()
  sidecar = directory / f"{wheel.name}.sha256"
  sidecar.write_text(
    f"{hashlib.sha256(content).hexdigest()}  {wheel.name}\n",
    encoding="utf-8",
    newline="\n",
  )
  return wheel, sidecar


def write_wheel(directory):
  name = f"celestial_calendar-{VERSION}-py3-none-manylinux_2_28_x86_64.whl"
  return write_wheel_named(directory, name)


@pytest.mark.parametrize("major", [14, 15, 16])
def test_macos_wheel_release_tag_matches_the_supported_floor(major):
  wheel = f"celestial_calendar-{VERSION}-py3-none-macosx_{major}_0_arm64.whl"
  if major == 15:
    release_validation.validate_wheel_platform(wheel, "celestial-python-macos-arm64", VERSION)
  else:
    with pytest.raises(RuntimeError, match="does not match artifact"):
      release_validation.validate_wheel_platform(wheel, "celestial-python-macos-arm64", VERSION)


def write_wheels(directory):
  names = [
    f"celestial_calendar-{VERSION}-py3-none-manylinux_2_28_x86_64.whl",
    f"celestial_calendar-{VERSION}-py3-none-manylinux_2_28_aarch64.whl",
    f"celestial_calendar-{VERSION}-py3-none-macosx_15_0_arm64.whl",
    f"celestial_calendar-{VERSION}-py3-none-win_amd64.whl",
  ]
  return [path for name in names for path in write_wheel_named(directory, name)] + [
    path for name in ("cele", "wentian") for path in write_alias_wheel(directory, name, VERSION, sha=COMMIT)
  ]


def write_source_manifest(path, commit=COMMIT, mutation=None):
  groups = [
    (1, "Build and Test on Multiple Platforms", set(NATIVE_ARCHIVES.values())),
    (2, "WASM Build and Golden Check", {"celestial-wasm"}),
    (3, "Python Wheels", {*PYTHON_ARTIFACTS, "celestial-python-aliases"}),
  ]
  sources = []
  artifact_id = 10
  for workflow_id, workflow_name, names in groups:
    artifacts = []
    for name in sorted(names):
      artifacts.append(
        {
          "id": artifact_id,
          "name": name,
          "size": 100 + artifact_id,
          "digest": f"sha256:{artifact_id:064x}",
        }
      )
      artifact_id += 1
    sources.append(
      {
        "workflow": {"id": workflow_id, "name": workflow_name},
        "run": {"id": 100 + workflow_id, "head_sha": commit},
        "artifacts": artifacts,
      }
    )
  payload = {"schema": 1, "commit": commit, "sources": sources}
  if mutation is not None:
    mutation(payload)
  path.write_text(json.dumps(payload), encoding="utf-8")
  return path


def write_candidate_inputs(directory):
  release_assets = directory / "release-assets"
  release_assets.mkdir()
  write_release_archives(release_assets)
  write_wheels(release_assets)
  (release_assets / "CHANGELOG.md").write_text(
    f"# Changelog\n\n## [v{VERSION}] - 2026-08-19\n",
    encoding="utf-8",
  )
  release_notes = directory / "RELEASE_NOTES.md"
  release_notes.write_text(
    f"# Release notes\n\n## [v{VERSION}] - 2026-08-19\n",
    encoding="utf-8",
  )
  source_manifest = write_source_manifest(directory / "release-sources.json")
  return release_assets, source_manifest, release_notes


def test_candidate_documentation_uses_release_commit_not_the_builder_environment(tmp_path, monkeypatch):
  assets, sources, notes = write_candidate_inputs(tmp_path)
  monkeypatch.setenv(package_docs.SOURCE_SHA_ENV, "b" * 40)
  monkeypatch.setattr(package_docs, "source_sha", lambda root=package_docs.ROOT: "b" * 40)
  candidate = tmp_path / "candidate"
  stage_release_candidate(assets, sources, candidate, f"v{VERSION}", COMMIT, notes)
  assert validate_release_candidate(candidate, f"v{VERSION}", COMMIT)["commit"] == COMMIT


@pytest.mark.parametrize("package", [*PYTHON_ARTIFACTS, "cele", "wentian", PACKAGE_NAME, ALIAS_NAME])
@pytest.mark.parametrize("fault", ["source", "readme"])
def test_candidate_rejects_wrong_documentation_with_recomputed_container_hashes(tmp_path, package, fault):
  assets, sources, notes = write_candidate_inputs(tmp_path)

  def changed(data):
    if fault == "source":
      assert COMMIT.encode() in data
      return data.replace(COMMIT.encode(), ("b" * 40).encode())
    assert b"Documentation for package version" in data
    return data.replace(b"Documentation for package version", b"Incorrect documentation for package version")

  if package in (*PYTHON_ARTIFACTS, "cele", "wentian"):
    if package in ("cele", "wentian"):

      def mutate(members):
        name = f"{package}-{VERSION}.dist-info/METADATA"
        members[name] = changed(members[name])

      write_alias_wheel(assets, package, VERSION, mutate)
    else:
      wheel = next(
        path
        for path in assets.glob("celestial_calendar-*.whl")
        if release_validation._wheel_artifact(path.name, VERSION) == package
      )
      with zipfile.ZipFile(wheel) as archive:
        members = [
          (name, changed(archive.read(name)) if name.endswith("/METADATA") else archive.read(name))
          for name in archive.namelist()
        ]
      write_zip(wheel, members)
      wheel.with_name(f"{wheel.name}.sha256").write_text(
        f"{hashlib.sha256(wheel.read_bytes()).hexdigest()}  {wheel.name}\n"
      )
  else:
    archive_path = assets / "celestial-wasm.zip"
    with zipfile.ZipFile(archive_path) as archive:
      members = {name: archive.read(name) for name in archive.namelist()}
    tarball_name = ALIAS_TARBALL if package == ALIAS_NAME else TARBALL
    payload = io.BytesIO()
    with (
      tarfile.open(fileobj=io.BytesIO(members[tarball_name]), mode="r:gz") as original,
      tarfile.open(fileobj=payload, mode="w:gz") as modified,
    ):
      for member in original.getmembers():
        data = original.extractfile(member).read()
        if member.name == "package/README.md" or (fault == "source" and member.name == "package/package.json"):
          data = changed(data)
        member.size = len(data)
        modified.addfile(member, io.BytesIO(data))
    members[tarball_name] = payload.getvalue()
    stem = "npm-alias-pack" if package == ALIAS_NAME else "npm-pack"
    members[f"{stem}.sha256"] = f"{hashlib.sha256(payload.getvalue()).hexdigest()}  {tarball_name}\n".encode()
    write_zip(archive_path, members.items())
  with pytest.raises(RuntimeError):
    stage_release_candidate(assets, sources, tmp_path / "candidate", f"v{VERSION}", COMMIT, notes)


def test_release_archives_validate_without_modification(tmp_path):
  archives = write_release_archives(tmp_path)
  before = {path.name: path.read_bytes() for path in archives}

  validate_release_archives([*archives, tmp_path / "CHANGELOG.md"], VERSION)

  assert {path.name: path.read_bytes() for path in archives} == before


def test_downloaded_wheel_sidecar_validates_without_modification(tmp_path):
  archives = write_release_archives(tmp_path)
  wheel, sidecar = write_wheel(tmp_path)
  before = {path.name: path.read_bytes() for path in (wheel, sidecar)}

  validate_release_archives([*archives, wheel, sidecar], VERSION)

  assert {path.name: path.read_bytes() for path in (wheel, sidecar)} == before


def test_complete_wheel_inventory_is_bound_to_release_version(tmp_path):
  archives = write_release_archives(tmp_path)
  wheels = write_wheels(tmp_path)

  validate_release_archives([*archives, *wheels], VERSION, require_wheels=True)


@pytest.mark.parametrize("mutation", ["missing", "stale-version"])
def test_complete_wheel_inventory_rejects_missing_or_stale_wheel(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  wheels = write_wheels(tmp_path)
  if mutation == "missing":
    downloaded = [*archives, *wheels[2:]]
  else:
    stale = write_wheel_named(
      tmp_path,
      "celestial_calendar-0.5.0-py3-none-manylinux_2_28_x86_64.whl",
    )
    downloaded = [*archives, *stale, *wheels[2:]]

  with pytest.raises(RuntimeError):
    validate_release_archives(downloaded, VERSION, require_wheels=True)


@pytest.mark.parametrize("name", ["cele", "wentian"])
def test_complete_wheel_inventory_requires_each_alias(tmp_path, name):
  wheels = write_wheels(tmp_path)
  missing = f"{name}-{VERSION}-py3-none-any.whl"
  remaining = [path for path in wheels if path.name not in {missing, f"{missing}.sha256"}]

  with pytest.raises(RuntimeError, match="Python alias inventory must contain exactly cele and wentian"):
    validate_wheel_sidecars(remaining, VERSION, require_complete=True)


def test_complete_wheel_inventory_rejects_duplicate_platform(tmp_path):
  archives = write_release_archives(tmp_path)
  wheels = write_wheels(tmp_path)
  duplicate = write_wheel_named(
    tmp_path,
    f"celestial_calendar-{VERSION}-py3-none-manylinux_2_26_x86_64.manylinux_2_28_x86_64.whl",
  )

  with pytest.raises(RuntimeError, match="Duplicate wheel platform"):
    validate_release_archives([*archives, *wheels, *duplicate], VERSION, require_wheels=True)


@pytest.mark.parametrize("mutation", ["missing", "mismatch", "orphan"])
def test_downloaded_wheel_sidecar_mutations_fail(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  wheel, sidecar = write_wheel(tmp_path)
  if mutation == "missing":
    sidecar.unlink()
    downloaded = [*archives, wheel]
  elif mutation == "mismatch":
    sidecar.write_text(f"{'0' * 64}  {wheel.name}\n", encoding="utf-8")
    downloaded = [*archives, wheel, sidecar]
  else:
    wheel.unlink()
    downloaded = [*archives, sidecar]

  with pytest.raises(RuntimeError, match="sidecar"):
    validate_release_archives(downloaded, VERSION)


def test_release_document_versions_match_tag(tmp_path):
  release_notes = tmp_path / "RELEASE_NOTES.md"
  changelog = tmp_path / "CHANGELOG.md"
  release_notes.write_text("Release notes\n\n## [v0.6.0] - 2026-08-17\n", encoding="utf-8")
  changelog.write_text("# Changelog\n\n## [v0.6.0] - 2026-08-17\n", encoding="utf-8")

  validate_release_document_versions("v0.6.0", (release_notes, changelog))


def test_release_document_versions_match_project_version(tmp_path):
  documents = []
  for name in ("RELEASE_NOTES.md", "CHANGELOG.md"):
    document = tmp_path / name
    document.write_text((package_docs.ROOT / "docs" / name).read_text().replace("Unreleased.", ""))
    documents.append(document)
  validate_release_document_versions(f"v{VERSION}", documents)


@pytest.mark.parametrize("name", ["RELEASE_NOTES.md", "CHANGELOG.md"])
def test_release_document_versions_reject_unreleased_marker(tmp_path, name):
  document = tmp_path / name
  document.write_text("## [v0.6.0]\n\nUnreleased.\n")
  with pytest.raises(RuntimeError, match="Unreleased marker"):
    validate_release_document_versions("v0.6.0", (document,))


@pytest.mark.parametrize(
  ("contents", "message"),
  [
    ("# Release notes\n", "Cannot find a version heading"),
    ("## [v0.5.0] - 2026-08-15\n", "expected 0.6.0, found 0.5.0"),
  ],
)
def test_release_document_versions_reject_missing_or_stale_heading(tmp_path, contents, message):
  document = tmp_path / "RELEASE_NOTES.md"
  document.write_text(contents, encoding="utf-8")

  with pytest.raises(RuntimeError, match=message):
    validate_release_document_versions("v0.6.0", (document,))


def test_wasm_tarball_name_comes_from_pack_metadata(tmp_path):
  archives = write_release_archives(tmp_path)
  write_zip(tmp_path / "celestial-wasm.zip", wasm_members(tarball_name="custom.tgz"))

  validate_release_archives(archives, VERSION)


@pytest.mark.parametrize(
  "member", [TARBALL, "npm-pack.json", "npm-pack.sha256", ALIAS_TARBALL, "npm-alias-pack.json", "npm-alias-pack.sha256"]
)
@pytest.mark.parametrize("mutation", ["missing", "changed", "duplicate", "renamed", "extra"])
def test_each_npm_payload_is_required_and_bound_to_its_metadata(tmp_path, member, mutation):
  archive = write_zip(tmp_path / "celestial-wasm.zip", mutate_member(wasm_members(), member, mutation))
  with pytest.raises(RuntimeError):
    npm_archive_payload(archive, VERSION)


@pytest.mark.parametrize(
  "mutation",
  ["crossed-name", "duplicate-filename", "unknown-name", "version-drift", "crossed-sidecar", "escaping-filename"],
)
def test_npm_pair_rejects_crossed_identities(tmp_path, mutation):
  members = dict(wasm_members())
  pack = json.loads(members["npm-alias-pack.json"])
  if mutation == "crossed-name":
    pack[0]["name"] = PACKAGE_NAME
  elif mutation == "duplicate-filename":
    pack[0]["filename"] = TARBALL
  elif mutation == "unknown-name":
    pack[0]["name"] = "unknown"
  elif mutation == "version-drift":
    pack[0]["version"] = "0.7.1"
  elif mutation == "escaping-filename":
    pack[0]["filename"] = "../escape.tgz"
  else:
    members["npm-alias-pack.sha256"] = members["npm-pack.sha256"]
  members["npm-alias-pack.json"] = json.dumps(pack).encode()
  archive = write_zip(tmp_path / "celestial-wasm.zip", members.items())
  with pytest.raises(RuntimeError, match="Invalid npm package identity" if mutation == "escaping-filename" else None):
    npm_archive_payload(archive, VERSION)


@pytest.mark.parametrize("mutation", LICENSE_MUTATIONS)
def test_alias_tarball_requires_canonical_license(tmp_path, mutation):
  members = dict(wasm_members())
  tarball = npm_tarball(mutate_license([("package/LICENSE", LICENSE_BYTES)], mutation), package_name=ALIAS_NAME)
  members[ALIAS_TARBALL] = tarball
  members["npm-alias-pack.sha256"] = f"{hashlib.sha256(tarball).hexdigest()}  {ALIAS_TARBALL}\n".encode()
  archive = write_zip(tmp_path / "celestial-wasm.zip", members.items())
  with pytest.raises(RuntimeError, match="LICENSE"):
    npm_archive_payload(archive, VERSION)


@pytest.mark.parametrize("mutation", ["name", "version", "dependency", "extra-wasm", "duplicate", "symlink"])
def test_alias_inner_identity_cannot_be_hidden_by_updated_sidecar(tmp_path, mutation):
  members = dict(wasm_members())
  with tarfile.open(fileobj=io.BytesIO(members[ALIAS_TARBALL]), mode="r:gz") as archive:
    files = {member.name: archive.extractfile(member).read() for member in archive.getmembers()}
  manifest = json.loads(files["package/package.json"])
  if mutation == "name":
    manifest["name"] = PACKAGE_NAME
  elif mutation == "version":
    manifest["version"] = "0.7.1"
  elif mutation == "dependency":
    manifest["dependencies"][PACKAGE_NAME] = "^0.7.0"
  elif mutation == "extra-wasm":
    files["package/celestial-jieqi.wasm"] = b"unexpected copied WASM"
  files["package/package.json"] = json.dumps(manifest).encode()
  content = io.BytesIO()
  with tarfile.open(fileobj=content, mode="w:gz") as archive:
    for name, data in files.items():
      info = tarfile.TarInfo(name)
      info.size = len(data)
      if mutation == "symlink" and name == "package/date.mjs":
        info.type = tarfile.SYMTYPE
        info.linkname = "index.mjs"
        info.size = 0
      archive.addfile(info, io.BytesIO(data))
      if mutation == "duplicate" and name == "package/date.mjs":
        archive.addfile(info, io.BytesIO(data))
  members[ALIAS_TARBALL] = content.getvalue()
  members["npm-alias-pack.sha256"] = f"{hashlib.sha256(content.getvalue()).hexdigest()}  {ALIAS_TARBALL}\n".encode()
  archive = write_zip(tmp_path / "celestial-wasm.zip", members.items())
  with pytest.raises(RuntimeError):
    npm_archive_payload(archive, VERSION)


@pytest.mark.parametrize("version", ["0.6.0", "0.6.1", "0.6.2"])
def test_singleton_format_selection_retains_repository_byte_checks(tmp_path, version):
  members = dict(wasm_members())
  for name in (ALIAS_TARBALL, "npm-alias-pack.json", "npm-alias-pack.sha256"):
    del members[name]
  pack = json.loads(members["npm-pack.json"])
  pack[0]["version"] = version
  members["npm-pack.json"] = json.dumps(pack).encode()
  archive = write_zip(tmp_path / "celestial-wasm.zip", members.items())
  before = archive.read_bytes()
  assert set(npm_archive_payload(archive, version)) == {TARBALL, "npm-pack.json", "npm-pack.sha256"}
  assert archive.read_bytes() == before
  with pytest.raises(RuntimeError, match="Missing npm metadata"):
    npm_archive_payload(archive, VERSION)


def test_validated_npm_payload_is_returned_without_modifying_archive(tmp_path):
  tarball = npm_tarball()
  members = wasm_members(tarball=tarball)
  archive = write_zip(tmp_path / "celestial-wasm.zip", members)
  before = archive.read_bytes()

  payload = npm_archive_payload(archive, VERSION)

  assert payload == {name: content for name, content in members if name.endswith((".tgz", ".json", ".sha256"))}
  assert archive.read_bytes() == before


def test_validated_npm_payload_with_advancing_gzip_clock(tmp_path, monkeypatch):
  timestamps = count(1_700_000_000)
  with monkeypatch.context() as patch:
    # Replace only gzip's clock reference, not the shared time module.
    patch.setattr(gzip, "time", SimpleNamespace(time=lambda: next(timestamps)))
    test_validated_npm_payload_is_returned_without_modifying_archive(tmp_path)

  with zipfile.ZipFile(tmp_path / "celestial-wasm.zip") as archive:
    assert [int.from_bytes(archive.read(name)[4:8], "little") for name in (TARBALL, ALIAS_TARBALL)] == [
      1_700_000_000,
      1_700_000_001,
    ]


def test_release_candidate_partitions_one_validated_inventory(tmp_path):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  candidate = tmp_path / "candidate"

  manifest_path = stage_release_candidate(
    release_assets,
    source_manifest,
    candidate,
    f"v{VERSION}",
    COMMIT,
    release_notes,
  )

  assert len(list((candidate / "github").iterdir())) == 18
  assert {path.suffix for path in (candidate / "pypi").iterdir()} == {".whl"}
  assert {path.name for path in (candidate / "npm").iterdir()} == {TARBALL, ALIAS_TARBALL}
  assert len(list(candidate.rglob("*.*"))) == 38
  assert (candidate / "evidence" / "RELEASE_NOTES.md").read_bytes() == release_notes.read_bytes()
  manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
  assert manifest["tag"] == f"v{VERSION}"
  assert manifest["commit"] == COMMIT
  assert {artifact["name"] for source in manifest["sources"] for artifact in source["artifacts"]} == set(
    SOURCE_ARTIFACTS
  )
  assert "evidence/manifest.json" not in manifest["files"]
  assert len(manifest["files"]) == 37
  assert set(manifest["files"]) == {
    path.relative_to(candidate).as_posix() for path in candidate.rglob("*") if path.is_file() and path != manifest_path
  }
  for relative, identity in manifest["files"].items():
    content = (candidate / relative).read_bytes()
    assert identity == {"size": len(content), "sha256": hashlib.sha256(content).hexdigest()}


def test_release_candidate_requires_repository_license_bytes(tmp_path):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  filename = "linux_amd64.zip"
  write_zip(release_assets / filename, mutate_license(native_members(filename), "changed"))

  with pytest.raises(RuntimeError, match="does not match the repository LICENSE"):
    stage_release_candidate(
      release_assets,
      source_manifest,
      tmp_path / "candidate",
      f"v{VERSION}",
      COMMIT,
      release_notes,
    )


def test_release_candidate_requires_repository_notice_bytes(tmp_path):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  filename = "linux_amd64.zip"
  write_zip(release_assets / filename, mutate_notice(native_members(filename), "changed"))

  with pytest.raises(RuntimeError, match="does not match the repository notice"):
    stage_release_candidate(
      release_assets,
      source_manifest,
      tmp_path / "candidate",
      f"v{VERSION}",
      COMMIT,
      release_notes,
    )


def test_frozen_candidate_reconciles_against_its_manifest(tmp_path):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  candidate = tmp_path / "candidate"
  stage_release_candidate(
    release_assets,
    source_manifest,
    candidate,
    f"v{VERSION}",
    COMMIT,
    release_notes,
  )

  manifest = validate_release_candidate(candidate, f"v{VERSION}", COMMIT)

  assert manifest["version"] == VERSION


@pytest.mark.parametrize("tarball", [TARBALL, ALIAS_TARBALL])
@pytest.mark.parametrize("mutation", ["bytes", "missing", "extra", "crossed-metadata"])
def test_npm_candidate_reconciles_original_archive_even_with_rehashed_manifest(tmp_path, tarball, mutation):
  assets, sources, notes = write_candidate_inputs(tmp_path)
  candidate = tmp_path / "candidate"
  stage_release_candidate(assets, sources, candidate, f"v{VERSION}", COMMIT, notes)
  target = candidate / "npm" / tarball
  if mutation == "bytes":
    target.write_bytes(b"changed tarball")
  elif mutation == "missing":
    target.unlink()
  elif mutation == "extra":
    (candidate / "npm" / "extra.tgz").write_bytes(target.read_bytes())
  else:
    primary = candidate / "evidence/npm-pack.json"
    alias = candidate / "evidence/npm-alias-pack.json"
    primary_bytes, alias_bytes = primary.read_bytes(), alias.read_bytes()
    primary.write_bytes(alias_bytes)
    alias.write_bytes(primary_bytes)
  manifest_path = candidate / "evidence/manifest.json"
  manifest = json.loads(manifest_path.read_bytes())
  manifest["files"] = {
    path.relative_to(candidate).as_posix(): {
      "size": path.stat().st_size,
      "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }
    for path in candidate.rglob("*")
    if path.is_file() and path != manifest_path
  }
  manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
  with pytest.raises(RuntimeError, match="npm candidate"):
    validate_release_candidate(candidate, f"v{VERSION}", COMMIT)


def test_frozen_candidate_requires_current_repository_license(tmp_path, monkeypatch):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  candidate = tmp_path / "candidate"
  stage_release_candidate(
    release_assets,
    source_manifest,
    candidate,
    f"v{VERSION}",
    COMMIT,
    release_notes,
  )
  changed_license = tmp_path / "changed-LICENSE"
  changed_license.write_bytes(b"changed license")
  monkeypatch.setattr(release_validation, "ROOT_LICENSE", changed_license)

  with pytest.raises(RuntimeError, match="does not match the repository LICENSE"):
    validate_release_candidate(candidate, f"v{VERSION}", COMMIT)


@pytest.mark.parametrize("mutation", ["bytes", "manifest-hash", "extra-directory", "identity", "schema-type"])
def test_frozen_candidate_rejects_post_staging_mutations(tmp_path, mutation):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  candidate = tmp_path / "candidate"
  stage_release_candidate(
    release_assets,
    source_manifest,
    candidate,
    f"v{VERSION}",
    COMMIT,
    release_notes,
  )
  if mutation == "bytes":
    next((candidate / "pypi").iterdir()).write_bytes(b"changed")
  elif mutation == "manifest-hash":
    release_notes = candidate / "evidence" / "RELEASE_NOTES.md"
    content = release_notes.read_bytes()
    release_notes.write_bytes(content[:-1] + bytes((content[-1] ^ 1,)))
  elif mutation == "extra-directory":
    (candidate / "evidence" / "extra").mkdir()
  else:
    manifest_path = candidate / "evidence" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if mutation == "identity":
      manifest["commit"] = "other-sha"
    else:
      manifest["schema"] = True
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

  with pytest.raises(RuntimeError):
    validate_release_candidate(candidate, f"v{VERSION}", COMMIT)


@pytest.mark.parametrize(
  ("mutation", "message"),
  [
    (lambda payload: payload.update(commit="other-sha"), "identity mismatch"),
    (lambda payload: payload.update(schema=True), "identity mismatch"),
    (lambda payload: payload["sources"][0]["artifacts"].pop(), "workflow artifact mismatch"),
    (
      lambda payload: payload["sources"][0]["artifacts"].append(payload["sources"][1]["artifacts"].pop()),
      "workflow artifact mismatch",
    ),
    (
      lambda payload: payload["sources"][0]["artifacts"][0].update(digest="missing"),
      "artifact identity",
    ),
    (lambda payload: payload["sources"][0]["workflow"].update(id=True), "workflow or run identity"),
    (lambda payload: payload["sources"][0]["run"].update(id=True), "workflow or run identity"),
    (lambda payload: payload["sources"][0]["artifacts"][0].update(id=True), "artifact identity"),
    (lambda payload: payload["sources"][0]["artifacts"][0].update(size=True), "artifact identity"),
    (lambda payload: payload["sources"][0]["artifacts"][0].update(digest=0), "artifact identity"),
  ],
)
def test_release_candidate_rejects_invalid_source_manifest(tmp_path, mutation, message):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  payload = json.loads(source_manifest.read_text(encoding="utf-8"))
  mutation(payload)
  source_manifest.write_text(json.dumps(payload), encoding="utf-8")

  with pytest.raises(RuntimeError, match=message):
    stage_release_candidate(
      release_assets,
      source_manifest,
      tmp_path / "candidate",
      f"v{VERSION}",
      COMMIT,
      release_notes,
    )

  assert not (tmp_path / "candidate").exists()


@pytest.mark.parametrize(("field", "value"), [("size", True), ("sha256", 0)])
def test_frozen_candidate_rejects_invalid_file_identity_types(tmp_path, field, value):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  candidate = tmp_path / "candidate"
  manifest_path = stage_release_candidate(
    release_assets,
    source_manifest,
    candidate,
    f"v{VERSION}",
    COMMIT,
    release_notes,
  )
  manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
  first_identity = next(iter(manifest["files"].values()))
  first_identity[field] = value
  manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

  with pytest.raises(RuntimeError, match="Invalid release candidate file identity"):
    validate_release_candidate(candidate, f"v{VERSION}", COMMIT)


def test_release_candidate_rejects_extra_asset_and_existing_destination(tmp_path):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  (release_assets / "unexpected.txt").write_text("extra", encoding="utf-8")

  with pytest.raises(RuntimeError, match="asset inventory mismatch"):
    stage_release_candidate(
      release_assets,
      source_manifest,
      tmp_path / "candidate",
      f"v{VERSION}",
      COMMIT,
      release_notes,
    )

  (release_assets / "unexpected.txt").unlink()
  candidate = tmp_path / "candidate"
  candidate.mkdir()
  with pytest.raises(FileExistsError, match="Refusing to overwrite"):
    stage_release_candidate(
      release_assets,
      source_manifest,
      candidate,
      f"v{VERSION}",
      COMMIT,
      release_notes,
    )


def test_release_candidate_rejects_non_file_asset(tmp_path):
  release_assets, source_manifest, release_notes = write_candidate_inputs(tmp_path)
  (release_assets / "unexpected").mkdir()

  with pytest.raises(RuntimeError, match="must be regular files"):
    stage_release_candidate(
      release_assets,
      source_manifest,
      tmp_path / "candidate",
      f"v{VERSION}",
      COMMIT,
      release_notes,
    )


@pytest.mark.parametrize(
  ("package_name", "package_version"),
  [("wrong-name", VERSION), (PACKAGE_NAME, "9.9.9")],
)
def test_wasm_archive_rejects_wrong_package_identity(tmp_path, package_name, package_version):
  archives = write_release_archives(tmp_path)
  write_zip(
    tmp_path / "celestial-wasm.zip",
    wasm_members(package_name=package_name, package_version=package_version),
  )

  with pytest.raises(RuntimeError, match="Invalid npm package identity"):
    validate_release_archives(archives, VERSION)


def test_license_bytes_are_platform_stable():
  attributes = (Path(__file__).parents[2] / ".gitattributes").read_text(encoding="utf-8").splitlines()

  assert "LICENSE text eol=lf" in attributes
  assert "THIRD_PARTY_NOTICES.txt text eol=lf whitespace=-blank-at-eof,-trailing-space" in attributes
  assert "third_party/emscripten/6.0.6/** text eol=lf whitespace=-blank-at-eof,-trailing-space" in attributes
  assert (
    "third_party/llvm/llvmorg-22.1.2/LICENSE.TXT text eol=lf whitespace=-blank-at-eof,-trailing-space" in attributes
  )
  assert "src/test/provenance/** text eol=lf whitespace=-blank-at-eof,-trailing-space" in attributes
  assert "statistics/usno_data.txt text eol=lf" in attributes
  assert b"\r\n" not in LICENSE_BYTES
  assert b"\r\n" not in NOTICE_BYTES


@pytest.mark.parametrize("mutation", LICENSE_MUTATIONS)
def test_wheel_license_mutations_follow_repository_bytes(tmp_path, mutation):
  name = f"celestial_calendar-{VERSION}-py3-none-manylinux_2_28_x86_64.whl"
  member = f"celestial_calendar-{VERSION}.dist-info/licenses/LICENSE"
  wheel, sidecar = write_wheel_named(
    tmp_path,
    name,
    mutate_license(
      [
        (member, LICENSE_BYTES),
        (f"celestial_calendar-{VERSION}.dist-info/licenses/THIRD_PARTY_NOTICES.txt", NOTICE_BYTES),
      ],
      mutation,
    ),
  )

  with pytest.raises(RuntimeError, match="LICENSE"):
    validate_wheel_sidecars([wheel, sidecar], VERSION)


@pytest.mark.parametrize("mutation", LICENSE_MUTATIONS)
def test_inner_npm_license_mutations_follow_repository_bytes(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  tarball = npm_tarball(
    mutate_license(
      [
        ("package/LICENSE", LICENSE_BYTES),
        ("package/THIRD_PARTY_NOTICES.txt", NOTICE_BYTES),
      ],
      mutation,
    )
  )
  write_zip(tmp_path / "celestial-wasm.zip", wasm_members(tarball=tarball))

  with pytest.raises(RuntimeError, match="LICENSE"):
    validate_release_archives(archives, VERSION)


@pytest.mark.parametrize("mutation", LICENSE_MUTATIONS)
def test_outer_wasm_license_mutations_follow_repository_bytes(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  write_zip(tmp_path / "celestial-wasm.zip", mutate_license(wasm_members(), mutation))

  with pytest.raises(RuntimeError, match="LICENSE"):
    validate_release_archives(archives, VERSION)


@pytest.mark.parametrize("mutation", LICENSE_MUTATIONS)
def test_native_license_mutations_follow_repository_bytes(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  write_zip(
    tmp_path / "linux_amd64.zip",
    mutate_license(native_members("linux_amd64.zip"), mutation),
  )

  with pytest.raises(RuntimeError, match="LICENSE"):
    validate_release_archives(archives, VERSION)


@pytest.mark.parametrize("mutation", NOTICE_MUTATIONS)
def test_wheel_notice_mutations_follow_repository_bytes(tmp_path, mutation):
  name = f"celestial_calendar-{VERSION}-py3-none-manylinux_2_28_x86_64.whl"
  notice_member = f"celestial_calendar-{VERSION}.dist-info/licenses/THIRD_PARTY_NOTICES.txt"
  wheel, sidecar = write_wheel_named(
    tmp_path,
    name,
    mutate_notice(
      [
        (f"celestial_calendar-{VERSION}.dist-info/licenses/LICENSE", LICENSE_BYTES),
        (notice_member, NOTICE_BYTES),
      ],
      mutation,
    ),
  )

  with pytest.raises(RuntimeError, match="THIRD_PARTY_NOTICES"):
    validate_wheel_sidecars([wheel, sidecar], VERSION)


@pytest.mark.parametrize("mutation", NOTICE_MUTATIONS)
def test_inner_npm_notice_mutations_follow_repository_bytes(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  tarball = npm_tarball(
    mutate_notice(
      [
        ("package/LICENSE", LICENSE_BYTES),
        ("package/THIRD_PARTY_NOTICES.txt", NOTICE_BYTES),
      ],
      mutation,
    )
  )
  write_zip(tmp_path / "celestial-wasm.zip", wasm_members(tarball=tarball))

  with pytest.raises(RuntimeError, match="THIRD_PARTY_NOTICES"):
    validate_release_archives(archives, VERSION)


@pytest.mark.parametrize("mutation", NOTICE_MUTATIONS)
def test_outer_wasm_notice_mutations_follow_repository_bytes(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  write_zip(tmp_path / "celestial-wasm.zip", mutate_notice(wasm_members(), mutation))

  with pytest.raises(RuntimeError, match="THIRD_PARTY_NOTICES"):
    validate_release_archives(archives, VERSION)


@pytest.mark.parametrize("mutation", NOTICE_MUTATIONS)
def test_native_notice_mutations_follow_repository_bytes(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  write_zip(
    tmp_path / "linux_amd64.zip",
    mutate_notice(native_members("linux_amd64.zip"), mutation),
  )

  with pytest.raises(RuntimeError, match="THIRD_PARTY_NOTICES"):
    validate_release_archives(archives, VERSION)


@pytest.mark.parametrize(
  "mutation",
  [
    lambda members: members[:-1],
    lambda members: [*members, ("unexpected.txt", b"extra")],
    lambda members: [*members, members[0]],
    lambda members: [(name, b"changed tarball" if name == TARBALL else content) for name, content in members],
    lambda members: [
      (
        name,
        json.dumps([{"name": PACKAGE_NAME, "version": VERSION, "filename": "wrong.tgz"}]).encode()
        if name == "npm-pack.json"
        else content,
      )
      for name, content in members
    ],
  ],
)
def test_wasm_archive_mutations_fail_without_modification(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  wasm = write_zip(tmp_path / "celestial-wasm.zip", mutation(wasm_members()))
  before = wasm.read_bytes()

  with pytest.raises(RuntimeError):
    validate_release_archives(archives, VERSION)

  assert wasm.read_bytes() == before


@pytest.mark.parametrize(
  "mutation",
  [
    lambda members: members[:-1],
    lambda members: [*members, ("unexpected.txt", b"extra")],
    lambda members: [*members, members[-1]],
    lambda members: [
      (name, b"changed library" if name == "lib/libcelestial_calendar.so" else content) for name, content in members
    ],
    lambda members: [
      (
        name,
        json.dumps({"build_version": VERSION, "sha256": {}}).encode() if name == "build_info.json" else content,
      )
      for name, content in members
    ],
  ],
)
def test_native_archive_mutations_fail_without_modification(tmp_path, mutation):
  archives = write_release_archives(tmp_path)
  native = write_zip(tmp_path / "linux_amd64.zip", mutation(native_members("linux_amd64.zip")))
  before = native.read_bytes()

  with pytest.raises(RuntimeError):
    validate_release_archives(archives, VERSION)

  assert native.read_bytes() == before


def test_native_archive_rejects_wrong_build_version(tmp_path):
  archives = write_release_archives(tmp_path)
  write_zip(tmp_path / "linux_amd64.zip", native_members("linux_amd64.zip", build_version="9.9.9"))

  with pytest.raises(RuntimeError, match="Build version mismatch"):
    validate_release_archives(archives, VERSION)


def test_readme_runtime_matrix_matches_reference_values():
  assert _runtime_matrix() == {filename.removesuffix(".zip"): floor for filename, floor in RUNTIME_FLOORS.items()}


def assert_runtime_navigation(readme, chinese):
  anchor = '<a id="native-runtime"></a>'
  marker = "<!-- native-runtime-matrix -->"
  assert readme.count(anchor) == 1
  assert readme.count(marker) == 1
  assert f"{anchor}\n{marker}\n|" in readme
  chinese_links = links(tokens(chinese))
  for label in ("原生运行环境", "原生运行环境表"):
    assert [target for text, target in chinese_links if text == label] == ["README.md#native-runtime"]
  assert marker not in chinese
  for name in NATIVE_ARCHIVES:
    row = f"| `{name.removesuffix('.zip')}` |"
    assert readme.count(row) == 1
    assert row not in chinese


def test_readme_runtime_navigation():
  root = Path(__file__).parents[2]
  assert_runtime_navigation(
    (root / "README.md").read_text(encoding="utf-8"),
    (root / "README_ZH.md").read_text(encoding="utf-8"),
  )


def assert_local_wheel_fragment(python_readme, guide):
  assert python_readme.count('<a id="build-a-local-wheel"></a>') == 1
  assert "bindings/python/README.md#build-a-local-wheel" in (target for _, target in links(tokens(guide)))


def test_python_local_wheel_fragment_is_preserved():
  root = Path(__file__).parents[2]
  readme = (root / "bindings/python/README.md").read_text(encoding="utf-8")
  for name in ("README.md", "README_ZH.md"):
    assert_local_wheel_fragment(readme, (root / name).read_text(encoding="utf-8"))


@pytest.mark.parametrize("name", ["README.md", "README_ZH.md"])
def test_local_wheel_fragment_target_must_be_a_link_not_an_image(name):
  root = Path(__file__).parents[2]
  readme = (root / "bindings/python/README.md").read_text(encoding="utf-8")
  guide = (root / name).read_text(encoding="utf-8")
  link = "](bindings/python/README.md#build-a-local-wheel)"
  assert guide.count(link) == 1
  label_start = guide.rindex("[", 0, guide.index(link))
  whole = guide[label_start : guide.index(link) + len(link)]
  with pytest.raises(AssertionError):
    assert_local_wheel_fragment(readme, guide.replace(whole, "!" + whole))


@pytest.mark.parametrize("name", ["README.md", "README_ZH.md"])
def test_local_wheel_fragment_link_must_be_a_rendered_link(name):
  root = Path(__file__).parents[2]
  readme = (root / "bindings/python/README.md").read_text(encoding="utf-8")
  guide = (root / name).read_text(encoding="utf-8")
  link = "](bindings/python/README.md#build-a-local-wheel)"
  assert guide.count(link) == 1
  label_start = guide.rindex("[", 0, guide.index(link))
  whole = guide[label_start : guide.index(link) + len(link)]
  with pytest.raises(AssertionError):
    assert_local_wheel_fragment(readme, guide.replace(whole, f"<!-- {whole} -->"))


@pytest.mark.parametrize(
  ("document", "old", "new"),
  [
    ("README.md", '<a id="native-runtime"></a>', ""),
    ("README.md", 'id="native-runtime"', 'id="renamed-runtime"'),
    ("README.md", "<!-- native-runtime-matrix -->", '\n<a id="native-runtime"></a>\n<!-- native-runtime-matrix -->'),
    ("README_ZH.md", "](README.md#native-runtime)", ""),
    ("README_ZH.md", "](README.md#native-runtime)", "](README_ZH.md#native-runtime)"),
    (
      "README_ZH.md",
      "[原生运行环境表](README.md#native-runtime)",
      "[原生运行环境表](README_ZH.md#native-runtime)<!-- decoy ](README.md#native-runtime) -->",
    ),
    (
      "README_ZH.md",
      "[原生运行环境表](README.md#native-runtime)",
      "[原生运行环境表](README_ZH.md#native-runtime)<!-- [原生运行环境表](README.md#native-runtime) -->",
    ),
    (
      "README_ZH.md",
      "[原生运行环境](README.md#native-runtime)",
      "<!-- [原生运行环境](README.md#native-runtime) -->",
    ),
    ("README_ZH.md", "# Celestial Calendar", "# Celestial Calendar\n<!-- native-runtime-matrix -->"),
    ("README_ZH.md", "# Celestial Calendar", "# Celestial Calendar\n| `linux_arm64` | copied | row |"),
    ("README.md", "# Celestial Calendar", "# Celestial Calendar\n| `linux_arm64` | copied | row |"),
  ],
)
def test_runtime_navigation_rejects_broken_links_and_copies(document, old, new):
  root = Path(__file__).parents[2]
  documents = {name: (root / name).read_text(encoding="utf-8") for name in ("README.md", "README_ZH.md")}
  assert old in documents[document]
  documents[document] = documents[document].replace(old, new)

  with pytest.raises(AssertionError):
    assert_runtime_navigation(documents["README.md"], documents["README_ZH.md"])


@pytest.mark.parametrize(
  ("runtime_floor_value", "message"),
  [
    ([], "Invalid runtime floor"),
    ({"supported": {"glibc": "2.28"}}, "Invalid runtime floor"),
    ({"supported": {}, "measured": {"glibc": "2.26"}}, "Invalid runtime floor"),
    ({"supported": {"glibc": "2.28"}, "measured": {"glibc": 2.26}}, "Invalid runtime floor"),
    ({"supported": {"": "2.28"}, "measured": {"glibc": "2.26"}}, "Invalid runtime floor"),
  ],
)
def test_native_archive_rejects_invalid_runtime_floor_schema(tmp_path, runtime_floor_value, message):
  archives = write_release_archives(tmp_path)
  filename = "linux_amd64.zip"
  members = native_members(filename)
  mutated = []
  for name, content in members:
    if name == "build_info.json":
      build_info = json.loads(content)
      build_info["runtime_floor"] = runtime_floor_value
      content = json.dumps(build_info).encode()
    mutated.append((name, content))
  write_zip(tmp_path / filename, mutated)

  with pytest.raises(RuntimeError, match=message):
    validate_release_archives(archives, VERSION, check_documented_runtime=False)


@pytest.mark.parametrize(
  ("contents", "message"),
  [
    ("no matrix here\n", "README is missing the native runtime matrix"),
    (
      "<!-- native-runtime-matrix -->\n| header | row |\n|---|---|\n| only | two |\n",
      "Invalid native runtime matrix row",
    ),
    (
      "<!-- native-runtime-matrix -->\n| Artifact | Supported | Measured |\n|---|---|---|\n"
      "| `linux_amd64` | `glibc 2.28` | `glibc=2.26` |\n",
      "Invalid native runtime matrix cell",
    ),
    (
      "<!-- native-runtime-matrix -->\n| Artifact | Supported | Measured |\n|---|---|---|\n"
      "| `linux_amd64` | `glibc=2.28` | `glibc=2.26` |\n",
      "Native runtime matrix inventory mismatch",
    ),
  ],
)
def test_runtime_matrix_rejects_invalid_documentation(tmp_path, contents, message):
  readme = tmp_path / "README.md"
  readme.write_text(contents, encoding="utf-8")

  with pytest.raises(RuntimeError, match=message):
    _runtime_matrix(readme)


@pytest.mark.parametrize("field", ["supported", "measured"])
def test_native_archive_rejects_runtime_floor_drift(tmp_path, field):
  archives = write_release_archives(tmp_path)
  filename = "linux_amd64.zip"
  members = native_members(filename)
  mutated = []
  for name, content in members:
    if name == "build_info.json":
      build_info = json.loads(content)
      build_info["runtime_floor"][field]["glibc"] = "2.29" if field == "supported" else "2.25"
      content = json.dumps(build_info).encode()
    mutated.append((name, content))
  write_zip(tmp_path / filename, mutated)

  with pytest.raises(RuntimeError, match="Runtime floor mismatch"):
    validate_release_archives(archives, VERSION)


def test_native_archive_rejects_measured_requirement_above_support(tmp_path):
  archives = write_release_archives(tmp_path)
  filename = "linux_amd64.zip"
  members = native_members(filename)
  mutated = []
  for name, content in members:
    if name == "build_info.json":
      build_info = json.loads(content)
      build_info["runtime_floor"]["measured"]["glibc"] = "2.34"
      content = json.dumps(build_info).encode()
    mutated.append((name, content))
  write_zip(tmp_path / filename, mutated)

  with pytest.raises(RuntimeError, match="Measured glibc requirement 2.34 exceeds supported 2.28"):
    validate_release_archives(archives, VERSION, check_documented_runtime=False)


def test_self_validation_does_not_read_checkout_runtime_matrix(tmp_path, monkeypatch):
  archives = write_release_archives(tmp_path)
  monkeypatch.setattr(
    release_validation,
    "_runtime_matrix",
    lambda: pytest.fail("self-validation read the checkout README"),
  )

  validate_release_archives(archives, VERSION, check_documented_runtime=False)


def test_self_validation_accepts_archive_runtime_schema_independent_of_checkout(tmp_path):
  archives = write_release_archives(tmp_path)
  filename = "windows_x86_64.zip"
  members = native_members(filename)
  mutated = []
  for name, content in members:
    if name == "build_info.json":
      build_info = json.loads(content)
      build_info["runtime_floor"] = {
        "supported": {"future_windows_floor": "1.0"},
        "measured": {"future_windows_floor": "0.9"},
      }
      content = json.dumps(build_info).encode()
    mutated.append((name, content))
  write_zip(tmp_path / filename, mutated)

  validate_release_archives(archives, VERSION, check_documented_runtime=False)
  with pytest.raises(RuntimeError, match="Runtime floor mismatch"):
    validate_release_archives(archives, VERSION)


def test_self_validation_compares_shared_nonversion_properties(tmp_path):
  archives = write_release_archives(tmp_path)
  filename = "windows_x86_64.zip"
  members = native_members(filename)

  def write_runtime_property(measured):
    mutated = []
    for name, content in members:
      if name == "build_info.json":
        build_info = json.loads(content)
        build_info["runtime_floor"] = {
          "supported": {"msvc_runtime": "static"},
          "measured": {"msvc_runtime": measured},
        }
        content = json.dumps(build_info).encode()
      mutated.append((name, content))
    write_zip(tmp_path / filename, mutated)

  write_runtime_property("static")
  validate_release_archives(archives, VERSION, check_documented_runtime=False)

  write_runtime_property("dynamic")
  with pytest.raises(RuntimeError, match="Measured msvc_runtime property dynamic does not match supported static"):
    validate_release_archives(archives, VERSION, check_documented_runtime=False)


@pytest.mark.parametrize("filename", NATIVE_MEMBERS)
def test_each_native_archive_is_required_and_validated(tmp_path, filename):
  archives = write_release_archives(tmp_path)

  with pytest.raises(RuntimeError, match="Missing downloaded release archives"):
    validate_release_archives([path for path in archives if path.name != filename], VERSION)

  write_zip(tmp_path / filename, [*native_members(filename), ("unexpected.txt", b"extra")])
  with pytest.raises(RuntimeError, match=f"Invalid members in {filename}"):
    validate_release_archives(archives, VERSION)


def test_release_archive_inventory_rejects_duplicate_names(tmp_path):
  archives = write_release_archives(tmp_path)

  with pytest.raises(RuntimeError, match="Duplicate downloaded release archive"):
    validate_release_archives([*archives, archives[0]], VERSION)


def test_native_soversion_switches_to_major_at_v1():
  linux_members, _linux_runtime = _native_layout("linux_amd64", "1.0.0")
  macos_members, _macos_runtime = _native_layout("macos_arm64", "1.0.0")

  assert "lib/libcelestial_calendar.so.1" in linux_members
  assert "lib/libcelestial_calendar.so.1.0" not in linux_members
  assert "lib/libcelestial_calendar.1.dylib" in macos_members
  assert "lib/libcelestial_calendar.1.0.dylib" not in macos_members
