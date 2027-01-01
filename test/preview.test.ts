import assert from "node:assert/strict";
import test from "node:test";
import {
  PreviewCache,
  renderThinkingPreview,
  type PreviewConfig,
  type PreviewTheme,
} from "../src/preview.ts";

const DEFAULT_CONFIG: PreviewConfig = {
  enabled: true,
  previewRows: 5,
  thresholdRows: 2,
  side: "tail",
};

function config(overrides: Partial<PreviewConfig> = {}): PreviewConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}

function makeLines(count: number, prefix = "line"): string {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i}`).join("\n");
}

function render(
  markdown: string,
  options: {
    width?: number;
    streaming?: boolean;
    config?: PreviewConfig;
    theme?: PreviewTheme;
    expanded?: boolean;
    cache?: PreviewCache;
  } = {},
): string {
  return renderThinkingPreview(
    markdown,
    options.width ?? 80,
    options.streaming ?? false,
    options.config ?? DEFAULT_CONFIG,
    {
      theme: options.theme,
      expanded: options.expanded ?? false,
      cache: options.cache,
    },
  );
}

test("short traces at or below the threshold render unchanged without a hint", () => {
  const four = makeLines(4);
  assert.equal(render(four), four);
  assert.equal(render(four, { streaming: true }), four);

  const seven = makeLines(7);
  assert.equal(render(seven), seven);
});

test("collapse threshold is strict: 7 default rows stay unchanged and 8 collapse", () => {
  const seven = makeLines(7);
  assert.equal(render(seven), seven);

  const lines = Array.from({ length: 8 }, (_, i) => `line ${i}`);
  const source = lines.join("\n");
  const out = render(source);
  assert.equal(out, `${lines.slice(3).join("\n")}\n\n… 3 earlier, ctrl+o`);
});

test("tail preview selects whole source lines within budget and reports omitted lines", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `source-${i}`);
  const out = render(lines.join("\n"));
  assert.equal(out, `${lines.slice(5).join("\n")}\n\n… 5 earlier, ctrl+o`);
  assert.ok(out.endsWith("\n\n… 5 earlier, ctrl+o"));
});

test("tail always includes at least the last line even when it overshoots the row budget", () => {
  const longLine = "x".repeat(500);
  const lines = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", longLine];
  const out = render(lines.join("\n"));
  assert.equal(out, `${longLine}\n\n… 6 earlier, ctrl+o`);
});

test("single over-threshold source line is returned unchanged because selection covers all lines", () => {
  const source = "y".repeat(700);
  assert.equal(render(source), source);
});

test("head preview selects first whole source lines and reports the trailing hidden count", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `source-${i}`);
  const out = render(lines.join("\n"), { config: config({ side: "head" }) });
  assert.equal(out, `${lines.slice(0, 5).join("\n")}\n\n… 5 earlier, ctrl+o`);
});

test("wrapping at narrower widths changes selected lines and hidden count", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(50, "z"));
  const source = lines.join("\n");

  const wide = render(source, { width: 80 });
  const narrow = render(source, { width: 40 });

  assert.equal(wide, `${lines.slice(5).join("\n")}\n\n… 5 earlier, ctrl+o`);
  assert.equal(narrow, `${lines.slice(8).join("\n")}\n\n… 8 earlier, ctrl+o`);
});

test("tail slice inside a backtick fence prepends the opening fence and keeps the hint outside", () => {
  const lines = [
    "intro 0",
    "intro 1",
    "```ts",
    "code 1",
    "code 2",
    "code 3",
    "code 4",
    "code 5",
    "code 6",
    "code 7",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["```ts", "code 3", "code 4", "code 5", "code 6", "code 7", "```"].join("\n") +
      "\n\n… 5 earlier, ctrl+o",
  );
  assert.ok(out.endsWith("```\n\n… 5 earlier, ctrl+o"));
});

test("tail slice uses an original closing fence when it is part of the selection", () => {
  const lines = [
    "intro 0",
    "intro 1",
    "```ts",
    "code 1",
    "code 2",
    "code 3",
    "code 4",
    "code 5",
    "code 6",
    "code 7",
    "```",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["```ts", "code 4", "code 5", "code 6", "code 7", "```"].join("\n") +
      "\n\n… 6 earlier, ctrl+o",
  );
});

test("head slice ending inside a fence appends a synthetic closing fence", () => {
  const lines = ["```ts", ...Array.from({ length: 9 }, (_, i) => `code ${i + 1}`)];
  const out = render(lines.join("\n"), { config: config({ side: "head" }) });
  assert.equal(
    out,
    ["```ts", "code 1", "code 2", "code 3", "code 4", "```"].join("\n") +
      "\n\n… 5 earlier, ctrl+o",
  );
});

test("unclosed fence in streaming input closes before the streaming hint", () => {
  const lines = ["```bash", ...Array.from({ length: 8 }, (_, i) => `echo ${i + 1}`)];
  const out = render(lines.join("\n"), { streaming: true });
  assert.equal(
    out,
    ["```bash", "echo 4", "echo 5", "echo 6", "echo 7", "echo 8", "```"].join("\n") +
      "\n\n… ctrl+o",
  );
  assert.ok(out.endsWith("```\n\n… ctrl+o"));
  assert.ok(!out.slice(out.lastIndexOf("\n\n")).includes("earlier"));
});

test("head slice ending in an unclosed fence while streaming closes before the streaming hint", () => {
  const lines = ["```sh", ...Array.from({ length: 9 }, (_, i) => `cmd ${i + 1}`)];
  const out = render(lines.join("\n"), {
    config: config({ side: "head" }),
    streaming: true,
  });
  assert.equal(
    out,
    ["```sh", "cmd 1", "cmd 2", "cmd 3", "cmd 4", "```"].join("\n") +
      "\n\n… ctrl+o",
  );
  assert.ok(out.endsWith("```\n\n… ctrl+o"));
  assert.ok(!out.includes("earlier"));
});

test("tilde fences keep their character and length when balancing", () => {
  const lines = [
    "before 0",
    "before 1",
    "~~~~py",
    "t1",
    "t2",
    "t3",
    "t4",
    "t5",
    "t6",
    "t7",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["~~~~py", "t3", "t4", "t5", "t6", "t7", "~~~~"].join("\n") +
      "\n\n… 5 earlier, ctrl+o",
  );
  assert.ok(!out.includes("```"));
});

test("head slice with a tilde fence appends a matching tilde closing fence", () => {
  const lines = ["~~~", "a", "b", "c", "d", "e", "f", "g", "h", "i"];
  const out = render(lines.join("\n"), {
    config: config({ side: "head", previewRows: 2 }),
  });
  assert.equal(out, ["~~~", "a", "~~~"].join("\n") + "\n\n… 8 earlier, ctrl+o");
});

test("fences indented by 1 to 3 leading spaces are balanced in tail and head previews", () => {
  for (const indent of [" ", "  ", "   "]) {
    const tailLines = [
      "intro 0",
      "intro 1",
      indent + "```ts",
      ...Array.from({ length: 7 }, (_, i) => `code ${i + 1}`),
    ];
    const tailOut = render(tailLines.join("\n"));
    assert.equal(
      tailOut,
      [
        indent + "```ts",
        "code 3",
        "code 4",
        "code 5",
        "code 6",
        "code 7",
        "```",
      ].join("\n") + "\n\n… 5 earlier, ctrl+o",
    );

    const headLines = [
      indent + "```ts",
      ...Array.from({ length: 7 }, (_, i) => `code ${i + 1}`),
    ];
    const headOut = render(headLines.join("\n"), { config: config({ side: "head" }) });
    assert.equal(
      headOut,
      [indent + "```ts", "code 1", "code 2", "code 3", "code 4", "```"].join("\n") +
        "\n\n… 3 earlier, ctrl+o",
    );
  }
});

test("backtick fence with an info string is recognized", () => {
  const lines = [
    "before 0",
    "before 1",
    "```js",
    "code 1",
    "code 2",
    "code 3",
    "code 4",
    "code 5",
    "code 6",
    "code 7",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["```js", "code 3", "code 4", "code 5", "code 6", "code 7", "```"].join("\n") +
      "\n\n… 5 earlier, ctrl+o",
  );
});

test("backtick fence with a backtick in its info string is not treated as an opening fence in tail previews", () => {
  const lines = [
    "intro 0",
    "```const x = `y",
    "text 2",
    "text 3",
    "text 4",
    "text 5",
    "text 6",
    "text 7",
    "text 8",
    "text 9",
  ];
  const out = render(lines.join("\n"));
  assert.equal(out, `${lines.slice(5).join("\n")}\n\n… 5 earlier, ctrl+o`);
  assert.ok(!out.includes("```const x = `y"));
  assert.ok(!out.includes("```"));
  assert.ok(out.endsWith("\n\n… 5 earlier, ctrl+o"));
});

test("tilde fence with a backtick in its info string is still recognized", () => {
  const lines = [
    "before 0",
    "before 1",
    "~~~py `info`",
    "t1",
    "t2",
    "t3",
    "t4",
    "t5",
    "t6",
    "t7",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["~~~py `info`", "t3", "t4", "t5", "t6", "t7", "~~~"].join("\n") +
      "\n\n… 5 earlier, ctrl+o",
  );
  assert.ok(!out.includes("```"));
});

test("four-backtick fence with a backtick in its info string is not treated as an opening fence", () => {
  const lines = [
    "intro 0",
    "````js `inline`",
    "text 2",
    "text 3",
    "text 4",
    "text 5",
    "text 6",
    "text 7",
    "text 8",
    "text 9",
  ];
  const out = render(lines.join("\n"));
  assert.equal(out, `${lines.slice(5).join("\n")}\n\n… 5 earlier, ctrl+o`);
  assert.ok(!out.includes("````"));
  assert.ok(!out.includes("```"));
  assert.ok(out.endsWith("\n\n… 5 earlier, ctrl+o"));
});

test("fence scanner honors fence length and ignores shorter closing fences", () => {
  const lines = [
    "intro",
    "````md",
    "inside 1",
    "```",
    "inside 2",
    "tail 1",
    "tail 2",
    "tail 3",
    "tail 4",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["````md", "inside 2", "tail 1", "tail 2", "tail 3", "tail 4", "````"].join("\n") +
      "\n\n… 4 earlier, ctrl+o",
  );
});

test("streaming hint omits the count while finished hint includes the exact hidden line count", () => {
  const source = ["a", "b", "c", "d", "e", "f", "g", "h"].join("\n");
  const streaming = render(source, { streaming: true });
  const finished = render(source, { streaming: false });

  assert.equal(streaming, `${["d", "e", "f", "g", "h"].join("\n")}\n\n… ctrl+o`);
  assert.equal(finished, `${["d", "e", "f", "g", "h"].join("\n")}\n\n… 3 earlier, ctrl+o`);
  assert.ok(!streaming.includes("3"));
});

test("expanded mode returns exact input unchanged and bypasses the cache", () => {
  const source = Array.from({ length: 12 }, (_, i) => `row ${i}`).join("\r\n");
  const cache = new PreviewCache();
  const out = render(source, { expanded: true, cache });
  assert.equal(out, source);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, size: 0 });
});

test("disabled config returns exact input unchanged and bypasses the cache", () => {
  const source = makeLines(12);
  const cache = new PreviewCache();
  const out = render(source, { config: config({ enabled: false }), cache });
  assert.equal(out, source);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, size: 0 });
});

test("whitespace-only input is returned unchanged and not cached", () => {
  const source = " \r\n\t \n  ";
  const cache = new PreviewCache();
  const out = render(source, { cache });
  assert.equal(out, source);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, size: 0 });
});

test("hint uses theme.fg('dim', ...) when a theme is available", () => {
  const calls: Array<{ token: string; text: string }> = [];
  const theme: PreviewTheme = {
    name: "mock",
    sourcePath: "/tmp/mock-theme.json",
    fg(token, text) {
      calls.push({ token, text });
      return `<dim>${text}</dim>`;
    },
  };
  const source = ["a", "b", "c", "d", "e", "f", "g", "h"].join("\n");
  const out = render(source, { theme });
  assert.ok(out.endsWith("\n\n<dim>… 3 earlier, ctrl+o</dim>"));
  assert.ok(
    calls.some((call) => call.token === "dim" && call.text === "… 3 earlier, ctrl+o"),
  );
});

test("theme failures fall back safely to plain hint text", () => {
  const throwingTheme: PreviewTheme = {
    fg() {
      throw new Error("theme not initialized");
    },
  };
  const source = ["a", "b", "c", "d", "e", "f", "g", "h"].join("\n");

  const out = render(source, { theme: throwingTheme });
  assert.equal(out, `${["d", "e", "f", "g", "h"].join("\n")}\n\n… 3 earlier, ctrl+o`);

  const cache = new PreviewCache();
  const cachedOut = render(source, { theme: throwingTheme, cache });
  assert.ok(cachedOut.endsWith("\n\n… 3 earlier, ctrl+o"));
  assert.deepEqual(cache.stats(), { hits: 0, misses: 1, size: 1 });
});

test("cache hits for equal source, width bucket, config, theme, and streaming state", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `cache-line-${i}`).join("\n");
  const theme: PreviewTheme = {
    name: "t",
    sourcePath: "/t",
    fg: (_token, text) => `[dim]${text}[/]`,
  };
  const env = { theme, expanded: false, cache };

  const first = renderThinkingPreview(source, 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 1, size: 1 });

  const second = renderThinkingPreview(source, 80, false, DEFAULT_CONFIG, env);
  assert.equal(second, first);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });
});

test("no-collapse results are cached for identical keyed requests", () => {
  const cache = new PreviewCache();
  const short = makeLines(3);
  const env = { cache, expanded: false };

  assert.equal(renderThinkingPreview(short, 80, false, DEFAULT_CONFIG, env), short);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 1, size: 1 });

  assert.equal(renderThinkingPreview(short, 80, false, DEFAULT_CONFIG, env), short);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });
});

test("cache fuzzes widths into 16-column buckets and misses across bucket boundaries", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `bucket-line-${i}`).join("\n");
  const env = { cache, expanded: false };

  renderThinkingPreview(source, 80, false, DEFAULT_CONFIG, env);
  renderThinkingPreview(source, 90, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });

  renderThinkingPreview(source, 96, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 2, size: 2 });

  renderThinkingPreview(source, 0, false, DEFAULT_CONFIG, env);
  renderThinkingPreview(source, 15, false, DEFAULT_CONFIG, env);
  renderThinkingPreview(source, 16, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 2, misses: 4, size: 4 });
});

test("cache key includes source equality, config, streaming state, and theme fingerprint", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `key-line-${i}`).join("\n");
  const baseTheme: PreviewTheme = {
    name: "base",
    sourcePath: "/base.json",
    fg: () => "[dim]",
  };
  const env = { expanded: false, cache };

  renderThinkingPreview(source, 80, false, DEFAULT_CONFIG, { ...env, theme: baseTheme });

  const sameLengthDifferent = source.replace(/key-line-9$/, "key-line-X");
  assert.equal(sameLengthDifferent.length, source.length);
  renderThinkingPreview(sameLengthDifferent, 80, false, DEFAULT_CONFIG, {
    ...env,
    theme: baseTheme,
  });
  assert.deepEqual(cache.stats(), { hits: 0, misses: 2, size: 2 });

  renderThinkingPreview(source, 80, true, DEFAULT_CONFIG, { ...env, theme: baseTheme });
  renderThinkingPreview(source, 80, false, { ...DEFAULT_CONFIG, side: "head" }, {
    ...env,
    theme: baseTheme,
  });
  renderThinkingPreview(source, 80, false, { ...DEFAULT_CONFIG, previewRows: 4 }, {
    ...env,
    theme: baseTheme,
  });
  renderThinkingPreview(source, 80, false, { ...DEFAULT_CONFIG, thresholdRows: 3 }, {
    ...env,
    theme: baseTheme,
  });

  renderThinkingPreview(source, 80, false, DEFAULT_CONFIG, {
    ...env,
    theme: { ...baseTheme, name: "renamed" },
  });
  renderThinkingPreview(source, 80, false, DEFAULT_CONFIG, {
    ...env,
    theme: { ...baseTheme, sourcePath: "/moved.json" },
  });
  renderThinkingPreview(source, 80, false, DEFAULT_CONFIG, {
    ...env,
    theme: { ...baseTheme, fg: () => "\u001b[2m" },
  });

  assert.deepEqual(cache.stats(), { hits: 0, misses: 9, size: 9 });
});

test("cache is bounded to 32 entries with MRU updates and LRU eviction", () => {
  const cache = new PreviewCache();
  const env = { cache, expanded: false };
  const makeSource = (index: number) =>
    Array.from({ length: 8 }, (_, line) => `item-${index}-${line}`).join("\n");

  for (let i = 0; i < 32; i += 1) {
    renderThinkingPreview(makeSource(i), 80, false, DEFAULT_CONFIG, env);
  }
  assert.deepEqual(cache.stats(), { hits: 0, misses: 32, size: 32 });

  renderThinkingPreview(makeSource(0), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 32, size: 32 });

  renderThinkingPreview(makeSource(32), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 33, size: 32 });

  renderThinkingPreview(makeSource(1), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 34, size: 32 });

  renderThinkingPreview(makeSource(0), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 2, misses: 34, size: 32 });

  renderThinkingPreview(makeSource(2), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 2, misses: 35, size: 32 });
});

test("PreviewCache honors a custom maximum and clear resets entries and stats", () => {
  const cache = new PreviewCache(2);
  const env = { cache, expanded: false };
  const makeSource = (index: number) =>
    Array.from({ length: 8 }, (_, line) => `small-${index}-${line}`).join("\n");

  renderThinkingPreview(makeSource(0), 80, false, DEFAULT_CONFIG, env);
  renderThinkingPreview(makeSource(1), 80, false, DEFAULT_CONFIG, env);
  renderThinkingPreview(makeSource(0), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 2, size: 2 });

  renderThinkingPreview(makeSource(2), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 3, size: 2 });

  renderThinkingPreview(makeSource(1), 80, false, DEFAULT_CONFIG, env);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 4, size: 2 });

  cache.clear();
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, size: 0 });
});

test("collapsed output normalizes CRLF to LF without carriage returns", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `crlf-${i}`);
  const source = lines.join("\r\n");
  const out = render(source);
  assert.ok(!out.includes("\r"));
  assert.equal(out, `${lines.slice(5).join("\n")}\n\n… 5 earlier, ctrl+o`);
});

test("non-collapsed paths preserve CRLF input exactly", () => {
  const short = Array.from({ length: 4 }, (_, i) => `crlf-${i}`).join("\r\n");
  assert.equal(render(short), short);
  assert.ok(render(short).includes("\r\n"));

  const long = Array.from({ length: 10 }, (_, i) => `crlf-${i}`).join("\r\n");
  assert.equal(render(long, { expanded: true }), long);
  assert.equal(render(long, { config: config({ enabled: false }) }), long);
});
