/*
 * CelestialCalendar:
 *   A C++23-style library that performs astronomical calculations and date conversions between
 *   Gregorian and Chinese Lunar calendars.
 *
 * Copyright (C) 2026 Ningqi Wang (0xf3cd)
 * Email: nq.maigre@gmail.com
 * Repo : https://github.com/0xf3cd/celestial-calendar
 *
 * SPDX-License-Identifier: MIT
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Other consumers check C/C++ and Python; shell fences are instructions and text is expected output.
const nonPrograms = {
  sh: "shell installation/build instructions",
  powershell: "PowerShell build instructions",
  c: "C quickstart, compiled separately",
  cpp: "C++ quickstart, compiled by source automation",
  python: "Python program, executed by the wheel consumer",
  text: "displayed expected output",
};

export function readFences(text) {
  const blocks = [];
  let opening;
  let body = [];
  let comment = false;
  for (const line of text.replaceAll("\r\n", "\n").match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (opening !== undefined) {
      const [marker, info, indent] = opening;
      const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*\\n?$`);
      if (closing.test(line)) {
        blocks.push([info, body.join("")]);
        opening = undefined;
        body = [];
      } else {
        body.push(line.slice(Math.min(indent, line.match(/^ */)[0].length)));
      }
      continue;
    }
    if (comment) {
      comment = !line.includes("-->");
      continue;
    }
    if (line.trimStart().startsWith("<!--")) {
      comment = !line.includes("-->");
      continue;
    }
    const match = /^( {0,3})(`{3,}|~{3,})([^\n]*)\n?$/.exec(line);
    if (match !== null) {
      const [, indent, marker, info] = match;
      assert(!(marker[0] === "`" && info.includes("`")), "unsupported fence info");
      opening = [marker, info.trim(), indent.length];
    }
  }
  assert.equal(opening, undefined, "unclosed documentation fence");
  return blocks;
}

export function programs(text) {
  const blocks = readFences(text);
  const unknown = blocks.map(([info]) => info).filter((info) => info !== "js" && !Object.hasOwn(nonPrograms, info));
  assert.deepEqual(unknown, [], "unclassified documentation fences");
  const selected = blocks.filter(([info]) => info === "js").map(([, code]) => code);
  assert(selected.length > 0 && selected.every((code) => code.trim()), "missing JavaScript documentation programs");
  return selected;
}

export function expectedOutput(text) {
  const outputs = readFences(text).filter(([info]) => info === "text").map(([, code]) => code);
  assert(outputs.length === 1 && outputs[0].trim(), "expected exactly one displayed output");
  return outputs[0];
}

export async function runPrograms(text, consumer, packageName, expected) {
  const selected = programs(text);
  let executed = 0;
  for (const code of selected) {
    // Only substitute the established package identity, never imports or example state.
    await writeFile(join(consumer, "doc-example.mjs"), code.replaceAll("@0xf3cd/celestial", packageName));
    const result = spawnSync(process.execPath, ["doc-example.mjs"], { cwd: consumer, encoding: "utf8" });
    assert.equal(result.status, 0, `documentation example failed: ${result.stdout}\n${result.stderr}`);
    if (expected !== undefined) assert.equal(result.stdout.replaceAll("\r\n", "\n"), expected, "displayed output mismatch");
    executed += 1;
  }
  assert.equal(executed, selected.length);
  return executed;
}

export async function runDocExamples(consumer, packageName) {
  const identity = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: fileURLToPath(new URL("../../../../", import.meta.url)), encoding: "utf8",
  });
  assert.equal(identity.status, 0, "cannot resolve expected consumer source");
  const sha = identity.stdout.trim();
  assert.match(sha, /^[0-9a-f]{40}$/);
  const root = await readFile(new URL("../../../../README.md", import.meta.url), "utf8");
  const count = await runPrograms(root, consumer, packageName, expectedOutput(root));
  console.log(`PASS displayed root JavaScript programs ${count}/${count} via ${packageName}`);
  const observerGuide = await readFile(new URL("../../../../docs/OBSERVER.md", import.meta.url), "utf8");
  const observerCount = await runPrograms(observerGuide, consumer, packageName);
  console.log(`PASS displayed observer JavaScript programs ${observerCount}/${observerCount} via ${packageName}`);
  const diameterGuide = await readFile(new URL("../../../../docs/APPARENT_DIAMETERS.md", import.meta.url), "utf8");
  const diameterCount = await runPrograms(diameterGuide, consumer, packageName);
  console.log(`PASS displayed diameter JavaScript programs ${diameterCount}/${diameterCount} via ${packageName}`);
  const altitudeGuide = await readFile(new URL("../../../../docs/ALTITUDE_EVENTS.md", import.meta.url), "utf8");
  const altitudeCount = await runPrograms(altitudeGuide, consumer, packageName);
  console.log(`PASS displayed altitude JavaScript programs ${altitudeCount}/${altitudeCount} via ${packageName}`);
  const riseSetGuide = await readFile(new URL("../../../../docs/RISE_SET.md", import.meta.url), "utf8");
  const riseSetCount = await runPrograms(riseSetGuide, consumer, packageName);
  if (riseSetCount !== 1) throw new Error("Expected one executable daily rise/set JavaScript program");
  console.log(`PASS displayed rise/set JavaScript programs ${riseSetCount}/${riseSetCount} via ${packageName}`);
  const longitudeGuide = await readFile(new URL("../../../../docs/EPHEMERIS_EVENTS.md", import.meta.url), "utf8");
  const longitudeCount = await runPrograms(longitudeGuide, consumer, packageName);
  assert.equal(longitudeCount, 1);
  console.log(`PASS displayed longitude JavaScript programs ${longitudeCount}/${longitudeCount} via ${packageName}`);
  for (const name of packageName === "celestial-calendar" ? ["@0xf3cd/celestial", "celestial-calendar"] : [packageName]) {
    const directory = name === "celestial-calendar" ? "javascript-alias" : "javascript";
    const source = await readFile(new URL(`../../../${directory}/README.md`, import.meta.url), "utf8");
    const installed = await readFile(join(consumer, "node_modules", name, "README.md"), "utf8");
    const manifest = JSON.parse(await readFile(join(consumer, "node_modules", name, "package.json"), "utf8"));
    const repository = "https://github.com/0xf3cd/celestial-calendar";
    let expected = source.replaceAll("\r\n", "\n").replace(
      /<!-- package-context -->[\s\S]*?<!-- \/package-context -->/,
      `Documentation for package version ${manifest.version} at [source ${sha}](${repository}/tree/${sha}).`,
    );
    for (const route of ["blob", "tree"]) {
      expected = expected.replaceAll(`${repository}/${route}/main/`, `${repository}/${route}/${sha}/`);
    }
    expected = expected.replaceAll(
      "https://0xf3cd.github.io/celestial-calendar/bindings/javascript/README.html",
      `${repository}/blob/${sha}/bindings/javascript/README.md`,
    );
    const verify = (readme, metadata) => {
      assert.equal(readme.replaceAll("\r\n", "\n"), expected, "installed README differs from candidate source");
      assert.equal(metadata.homepage, `${repository}/blob/${sha}/bindings/javascript/README.md`);
    };
    verify(installed, manifest);
    assert.throws(() => verify(installed.replaceAll(sha, "0".repeat(40)), manifest));
    assert.throws(() => verify(installed, { ...manifest, homepage: `${repository}/blob/main/bindings/javascript/README.md` }));
    const ran = await runPrograms(installed, consumer, name === "@0xf3cd/celestial" ? packageName : name);
    console.log(`PASS displayed ${name} JavaScript programs ${ran}/${ran} and installed guide bytes`);
  }
}

// Core invokes this pure-reader path without installing a package or loading WASM.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv[2], "--fences-json");
  assert.equal(process.argv.length, 4);
  console.log(JSON.stringify(readFences(await readFile(process.argv[3], "utf8"))));
}
