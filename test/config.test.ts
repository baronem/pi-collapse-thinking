import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  DEFAULT_CONFIG,
  loadConfigFile,
  parseConfig,
  saveConfigFile,
  settingsPath,
  type CollapseThinkingConfig,
} from "../src/config.ts";

function tempDir(t: test.TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-collapse-thinking-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("settingsPath joins agentDir with extension settings path", () => {
  assert.equal(settingsPath("/agent"), join("/agent", "pi-collapse-thinking", "settings.json"));
});

test("missing file returns defaults, no issues, and creates nothing", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "pi-collapse-thinking", "settings.json");
  const result = loadConfigFile(path);
  assert.deepEqual(result.config, DEFAULT_CONFIG);
  assert.deepEqual(result.issues, []);
  assert.equal(result.exists, false);
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(dirname(path)), false);
});

test("valid file is parsed", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "settings.json");
  writeFileSync(
    path,
    JSON.stringify({ enabled: false, previewRows: 12, thresholdRows: 4, side: "head" }),
  );
  const result = loadConfigFile(path);
  assert.deepEqual(result.config, {
    enabled: false,
    previewRows: 12,
    thresholdRows: 4,
    side: "head",
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.exists, true);
});

test("partial file keeps defaults; invalid field falls back with issue", () => {
  const parsed = parseConfig({ previewRows: 10, side: "middle" });
  assert.deepEqual(parsed.config, { ...DEFAULT_CONFIG, previewRows: 10 });
  assert.equal(parsed.issues.length, 1);
  assert.match(parsed.issues[0] ?? "", /side/);
});

test("parseConfig(undefined) returns defaults with no issues", () => {
  const parsed = parseConfig(undefined);
  assert.deepEqual(parsed.config, DEFAULT_CONFIG);
  assert.deepEqual(parsed.issues, []);
});

test("wrong root types return defaults with issue", () => {
  for (const raw of [[], null, "text", 42, true]) {
    const parsed = parseConfig(raw);
    assert.deepEqual(parsed.config, DEFAULT_CONFIG);
    assert.deepEqual(parsed.issues, ["settings must be a JSON object"]);
  }
});

test("malformed JSON returns defaults with read/parse issue", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "settings.json");
  writeFileSync(path, "{ not json");
  const result = loadConfigFile(path);
  assert.deepEqual(result.config, DEFAULT_CONFIG);
  assert.deepEqual(result.issues, [`Could not read or parse ${path}; using defaults`]);
  assert.equal(result.exists, true);
});

test("non-ENOENT read errors return defaults with issue and exists true", (t) => {
  const directoryPath = tempDir(t);
  const result = loadConfigFile(directoryPath);
  assert.deepEqual(result.config, DEFAULT_CONFIG);
  assert.deepEqual(result.issues, [
    `Could not read or parse ${directoryPath}; using defaults`,
  ]);
  assert.equal(result.exists, true);
});

test("out-of-range and invalid fields fall back per-field with issues", () => {
  const parsed = parseConfig({
    enabled: "yes",
    previewRows: 0,
    thresholdRows: 51,
    side: "top",
  });
  assert.deepEqual(parsed.config, DEFAULT_CONFIG);
  assert.equal(parsed.issues.length, 4);
  assert.match(parsed.issues.join("\n"), /enabled/);
  assert.match(parsed.issues.join("\n"), /previewRows/);
  assert.match(parsed.issues.join("\n"), /thresholdRows/);
  assert.match(parsed.issues.join("\n"), /side/);

  const nonInteger = parseConfig({ previewRows: 2.5, thresholdRows: -1 });
  assert.deepEqual(nonInteger.config, DEFAULT_CONFIG);
  assert.equal(nonInteger.issues.length, 2);
});

test("previewRows upper bound 51 is rejected", () => {
  const parsed = parseConfig({ previewRows: 51 });
  assert.deepEqual(parsed.config, DEFAULT_CONFIG);
  assert.equal(parsed.issues.length, 1);
  assert.match(parsed.issues[0] ?? "", /previewRows/);
});

test("boundary values are accepted", () => {
  const low = parseConfig({ previewRows: 1, thresholdRows: 0 });
  assert.deepEqual(low.config, { enabled: true, previewRows: 1, thresholdRows: 0, side: "tail" });
  assert.deepEqual(low.issues, []);

  const high = parseConfig({ previewRows: 50, thresholdRows: 50, side: "head", enabled: false });
  assert.deepEqual(high.config, {
    enabled: false,
    previewRows: 50,
    thresholdRows: 50,
    side: "head",
  });
  assert.deepEqual(high.issues, []);
});

test("unknown keys are ignored and BOM is handled", (t) => {
  assert.deepEqual(parseConfig({ extra: true, nested: { a: 1 } }).issues, []);
  assert.deepEqual(parseConfig({ extra: true, nested: { a: 1 } }).config, DEFAULT_CONFIG);

  const dir = tempDir(t);
  const path = join(dir, "settings.json");
  writeFileSync(
    path,
    `\uFEFF${JSON.stringify({ enabled: true, previewRows: 3, thresholdRows: 1, side: "head", ignored: "x" })}`,
  );
  const result = loadConfigFile(path);
  assert.deepEqual(result.config, {
    enabled: true,
    previewRows: 3,
    thresholdRows: 1,
    side: "head",
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.exists, true);
});

test("saveConfigFile creates nested dirs with modes and round-trips", (t) => {
  const dir = tempDir(t);
  const path = join(dir, "nested", "pi-collapse-thinking", "settings.json");
  const config: CollapseThinkingConfig = {
    enabled: false,
    previewRows: 7,
    thresholdRows: 3,
    side: "head",
  };
  saveConfigFile(path, config);

  assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readFileSync(path, "utf8"), `${JSON.stringify(config, null, 2)}\n`);

  const loaded = loadConfigFile(path);
  assert.deepEqual(loaded.config, config);
  assert.deepEqual(loaded.issues, []);
  assert.equal(loaded.exists, true);
});
