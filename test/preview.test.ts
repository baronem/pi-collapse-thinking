import assert from "node:assert/strict";
import test from "node:test";
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import * as previewModule from "../src/preview.ts";
import {
  PREVIEW_ROWS,
  PreviewCache,
  renderThinkingPreview,
  type PreviewEnvironment,
  type PreviewTheme,
} from "../src/preview.ts";

function makeLines(count: number, prefix = "line"): string {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i}`).join("\n");
}

function render(
  markdown: string,
  options: {
    width?: number;
    streaming?: boolean;
    theme?: PreviewTheme;
    expanded?: boolean;
    cache?: PreviewCache;
  } = {},
): string {
  return renderThinkingPreview(markdown, options.width ?? 80, options.streaming ?? false, {
    expanded: options.expanded ?? false,
    theme: options.theme,
    cache: options.cache,
  });
}

test("short traces at or below 5 visual rows return unchanged without a hint", () => {
  const four = makeLines(4);
  assert.equal(render(four), four);
  assert.equal(render(four, { streaming: true }), four);

  const five = makeLines(5);
  assert.equal(render(five), five);
  assert.ok(!render(five).includes("ctrl+o"));

  const wrappedShort = ["a".repeat(30), "b".repeat(30)].join("\n");
  assert.equal(wrapTextWithAnsi("a".repeat(30), 20).length, 2);
  assert.equal(render(wrappedShort, { width: 20 }), wrappedShort);

  const wrappedFive = ["a".repeat(60), "b".repeat(40)].join("\n");
  assert.equal(wrapTextWithAnsi("a".repeat(60), 20).length, 3);
  assert.equal(wrapTextWithAnsi("b".repeat(40), 20).length, 2);
  assert.equal(render(wrappedFive, { width: 20 }), wrappedFive);
});

test("boundary: exactly 5 rows stays unchanged and 6 rows collapses with a hint", () => {
  const lines = Array.from({ length: 6 }, (_, i) => `row ${i}`);
  const five = lines.slice(0, 5).join("\n");
  assert.equal(render(five), five);

  const six = lines.join("\n");
  assert.equal(render(six), `${lines.slice(0, 5).join("\n")}\n\n… 1 more, ctrl+o`);
});

test("collapsed preview takes the first 5 visible wrapped rows and counts hidden source lines", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `source-${i}`);
  const out = render(lines.join("\n"));
  assert.equal(out, `${lines.slice(0, 5).join("\n")}\n\n… 5 more, ctrl+o`);
  assert.ok(out.startsWith("source-0\n"));
  assert.ok(!out.includes("source-5"));
});

test("long first line and trailing lines cut at row 5 and count the partial line hidden", () => {
  const width = 20;
  const longFirst = "x".repeat(140);
  assert.equal(wrapTextWithAnsi(longFirst, width).length, 7);
  const lines = [longFirst, "tail 1", "tail 2"];
  const expectedRows = wrapTextWithAnsi(longFirst, width).slice(0, 5);
  const out = render(lines.join("\n"), { width });
  assert.equal(out, `${expectedRows.join("\n")}\n\n… 3 more, ctrl+o`);

  const partialLaterLines = ["s0", "s1", "s2", "s3", "z".repeat(60), "s5"];
  const partialRow = wrapTextWithAnsi("z".repeat(60), width).slice(0, 1);
  const partialLater = render(partialLaterLines.join("\n"), { width });
  assert.equal(
    partialLater,
    `${[...partialLaterLines.slice(0, 4), ...partialRow].join("\n")}\n\n… 2 more, ctrl+o`,
  );
});

test("a single long line with no newlines collapses to its first 5 wrapped rows plus hint", () => {
  const source = "y".repeat(700);
  for (const width of [80, 40]) {
    const rows = wrapTextWithAnsi(source, width);
    assert.ok(rows.length > 5);
    const out = render(source, { width });
    assert.equal(out, `${rows.slice(0, 5).join("\n")}\n\n… 1 more, ctrl+o`);
    assert.equal(out.split("\n\n")[0]?.split("\n").length, 5);
    assert.notEqual(out, source);
  }

  const streamingRows = wrapTextWithAnsi(source, 80).slice(0, 5);
  assert.equal(
    render(source, { width: 80, streaming: true }),
    `${streamingRows.join("\n")}\n\n… ctrl+o`,
  );
});

test("wrapping at width 80 vs 40 changes preview rows and hidden count", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(50, "z"));
  const source = lines.join("\n");
  const sample = lines[0] ?? "";

  assert.equal(wrapTextWithAnsi(sample, 80).length, 1);
  assert.equal(wrapTextWithAnsi(sample, 40).length, 2);

  const wide = render(source, { width: 80 });
  assert.equal(wide, `${lines.slice(0, 5).join("\n")}\n\n… 5 more, ctrl+o`);

  const narrowRows = [
    ...wrapTextWithAnsi(lines[0] ?? "", 40),
    ...wrapTextWithAnsi(lines[1] ?? "", 40),
    ...wrapTextWithAnsi(lines[2] ?? "", 40).slice(0, 1),
  ];
  const narrow = render(source, { width: 40 });
  assert.equal(
    narrow,
    `${narrowRows.join("\n")}\n\n… 8 more, ctrl+o`,
  );
});

test("preview content stays within 5 wrapped rows across widths and long inputs", () => {
  const widths = [20, 40, 80, 95, 96];
  const inputs = [
    "x".repeat(900),
    Array.from({ length: 100 }, (_, i) => `word${i}`).join(" "),
    Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n"),
    ["x".repeat(600), "tail 1", "tail 2"].join("\n"),
    Array.from({ length: 8 }, (_, i) => `${i}`.padEnd(70, "q")).join("\n"),
    ["```ts", "code 1", "code 2", "code 3", "code 4", "code 5", "code 6"].join("\n"),
    ["~~~~py", "t1", "t2", "t3", "t4", "t5", "t6"].join("\n"),
    ["text 1", "text 2", "text 3", "text 4", "```js", "inside a", "inside b"].join("\n"),
    `${"a".repeat(120)}\r\nline 2\r\nline 3\r\nline 4\r\nline 5\r\nline 6`,
    ["```ts", "a".repeat(200), "hidden 1", "hidden 2"].join("\n"),
  ];

  for (const width of widths) {
    for (const source of inputs) {
      const out = render(source, { width });
      const separator = out.lastIndexOf("\n\n");
      assert.ok(separator >= 0, `missing hint separator at width ${width}`);
      const content = out.slice(0, separator);
      const hint = out.slice(separator + 2);
      assert.ok(hint.includes("ctrl+o"));
      assert.ok(!hint.includes("\n"));

      const contentLines = content.split("\n");
      assert.ok(
        contentLines.length <= PREVIEW_ROWS,
        `content rows ${contentLines.length} exceed ${PREVIEW_ROWS} at width ${width}`,
      );
      const wrappedCount = contentLines.reduce(
        (sum, line) => sum + wrapTextWithAnsi(line, width).length,
        0,
      );
      assert.ok(
        wrappedCount <= PREVIEW_ROWS,
        `wrapped content rows ${wrappedCount} exceed ${PREVIEW_ROWS} at width ${width}`,
      );
    }
  }
});

test("streaming keeps a static head preview and only finished adds the hidden count", () => {
  const base = Array.from({ length: 6 }, (_, i) => `p ${i}`);
  const longer = [...base, "p 6", "p 7", "p 8"];

  const early = render(base.join("\n"), { streaming: true });
  const late = render(longer.join("\n"), { streaming: true });

  assert.equal(early, `${base.slice(0, 5).join("\n")}\n\n… ctrl+o`);
  assert.equal(late, early);
  assert.ok(!late.includes("more"));
  assert.ok(!late.includes("p 6"));

  const finished = render(longer.join("\n"), { streaming: false });
  assert.equal(finished, `${base.slice(0, 5).join("\n")}\n\n… 4 more, ctrl+o`);

  const finishedBase = render(base.join("\n"), { streaming: false });
  assert.equal(finishedBase, `${base.slice(0, 5).join("\n")}\n\n… 1 more, ctrl+o`);

  const five = base.slice(0, 5).join("\n");
  assert.equal(render(five, { streaming: true }), five);
});

test("head preview ending inside a backtick fence closes within the 5-row cap", () => {
  const lines = ["```ts", ...Array.from({ length: 8 }, (_, i) => `code ${i + 1}`)];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["```ts", "code 1", "code 2", "code 3", "```"].join("\n") +
      "\n\n… 4 more, ctrl+o",
  );
  assert.equal(out.split("\n\n")[0]?.split("\n").length, 5);
});

test("tilde fences keep their character and length when balancing", () => {
  const lines = ["~~~~py", ...Array.from({ length: 8 }, (_, i) => `tilde ${i + 1}`)];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["~~~~py", "tilde 1", "tilde 2", "tilde 3", "~~~~"].join("\n") +
      "\n\n… 4 more, ctrl+o",
  );
  assert.ok(!out.includes("```"));
});

test("head preview with fences indented by 1 to 3 spaces balances them", () => {
  for (const indent of [" ", "  ", "   "]) {
    const lines = [
      indent + "```ts",
      ...Array.from({ length: 7 }, (_, i) => `code ${i + 1}`),
    ];
    const out = render(lines.join("\n"));
    assert.equal(
      out,
      [
        indent + "```ts",
        "code 1",
        "code 2",
        "code 3",
        "```",
      ].join("\n") + "\n\n… 3 more, ctrl+o",
    );
    assert.equal(out.split("\n\n")[0]?.split("\n").length, 5);
  }
});

test("fence scanner honors fence length for shorter and longer closing fences", () => {
  const shorterCloserLines = [
    "````md",
    "inside 1",
    "```",
    "inside 2",
    "inside 3",
    "hidden 1",
    "hidden 2",
  ];
  const shorterCloserOut = render(shorterCloserLines.join("\n"));
  assert.equal(
    shorterCloserOut,
    [
      "````md",
      "inside 1",
      "```",
      "inside 2",
      "````",
    ].join("\n") + "\n\n… 2 more, ctrl+o",
  );
  assert.equal(shorterCloserOut.split("\n\n")[0]?.split("\n").length, 5);

  const longerCloserLines = [
    "```",
    "code 1",
    "````",
    "after 1",
    "after 2",
    "hidden 1",
    "hidden 2",
  ];
  const longerCloserOut = render(longerCloserLines.join("\n"));
  assert.equal(
    longerCloserOut,
    longerCloserLines.slice(0, 5).join("\n") + "\n\n… 2 more, ctrl+o",
  );
});

test("unclosed fence at the fifth row drops the last row and fits its closer within 5", () => {
  const lines = [
    "```ts",
    "code 1",
    "code 2",
    "code 3",
    "code 4",
    "code 5",
    "code 6",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["```ts", "code 1", "code 2", "code 3", "```", "", "… 2 more, ctrl+o"].join(
      "\n",
    ),
  );
  const content = out.slice(0, out.lastIndexOf("\n\n"));
  assert.equal(content.split("\n").length, 5);
  assert.equal(content.split("\n")[4], "```");
});

test("dropping a fifth-row opening fence leaves no synthetic closer", () => {
  const lines = ["p0", "p1", "p2", "p3", "```ts", "hidden"];
  const out = render(lines.join("\n"));
  assert.equal(out, `${["p0", "p1", "p2", "p3"].join("\n")}\n\n… 1 more, ctrl+o`);
  assert.ok(!out.includes("```"));
  assert.equal(out.slice(0, out.lastIndexOf("\n\n")).split("\n").length, 4);
});

test("unclosed streaming fence closes before the streaming hint", () => {
  const lines = ["```sh", ...Array.from({ length: 8 }, (_, i) => `cmd ${i + 1}`)];
  const out = render(lines.join("\n"), { streaming: true });
  assert.equal(
    out,
    ["```sh", "cmd 1", "cmd 2", "cmd 3", "```"].join("\n") +
      "\n\n… ctrl+o",
  );
  assert.ok(!out.includes("more"));
});

test("backtick fences whose info string contains a backtick are not opening fences", () => {
  const variants = ["```const x = `y", "````js `inline`"];
  for (const fenceLine of variants) {
    const lines = [
      fenceLine,
      "text 2",
      "text 3",
      "text 4",
      "text 5",
      "text 6",
      "text 7",
    ];
    const head = lines.slice(0, 5);
    const out = render(lines.join("\n"));
    assert.equal(out, `${head.join("\n")}\n\n… 2 more, ctrl+o`);
    assert.ok(!out.includes("\n```\n\n"));
    assert.ok(!out.includes("\n````\n\n"));
  }
});

test("tilde fence with a backtick in its info string is still recognized", () => {
  const lines = [
    "~~~py `info`",
    "t1",
    "t2",
    "t3",
    "t4",
    "t5",
    "t6",
  ];
  const out = render(lines.join("\n"));
  assert.equal(
    out,
    ["~~~py `info`", "t1", "t2", "t3", "~~~"].join("\n") +
      "\n\n… 2 more, ctrl+o",
  );
  assert.ok(!out.includes("```"));
});

test("expanded mode returns exact input unchanged and bypasses the cache", () => {
  const source = Array.from({ length: 12 }, (_, i) => `row ${i}`).join("\r\n");
  const cache = new PreviewCache();
  const out = render(source, { expanded: true, cache });
  assert.equal(out, source);
  assert.ok(out.includes("\r\n"));
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, size: 0 });
});

test("whitespace-only input is returned unchanged and bypasses the cache", () => {
  const source = " \r\n\t \n  ";
  const cache = new PreviewCache();
  const out = render(source, { cache });
  assert.equal(out, source);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, size: 0 });
});

test("collapsed output normalizes CRLF/CR while non-collapsed paths preserve exact input", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `crlf-${i}`);
  const crlf = lines.join("\r\n");
  const collapsed = render(crlf);
  assert.ok(!collapsed.includes("\r"));
  assert.equal(collapsed, `${lines.slice(0, 5).join("\n")}\n\n… 5 more, ctrl+o`);

  const crOnly = lines.join("\r");
  assert.equal(render(crOnly), collapsed);

  const shortCrlf = lines.slice(0, 4).join("\r\n");
  assert.equal(render(shortCrlf), shortCrlf);
  assert.ok(render(shortCrlf).includes("\r\n"));

  const shortCr = lines.slice(0, 4).join("\r");
  assert.equal(render(shortCr), shortCr);

  assert.equal(render(crlf, { expanded: true }), crlf);
  assert.ok(render(crlf, { expanded: true }).includes("\r\n"));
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
  const source = Array.from({ length: 8 }, (_, i) => `theme-${i}`).join("\n");
  const out = render(source, { theme });
  assert.ok(out.endsWith("\n\n<dim>… 3 more, ctrl+o</dim>"));
  assert.ok(
    calls.some(
      (call) => call.token === "dim" && call.text === "… 3 more, ctrl+o",
    ),
  );
});

test("theme failures fall back safely to plain hint text", () => {
  const throwingTheme: PreviewTheme = {
    fg() {
      throw new Error("theme not initialized");
    },
  };
  const nonStringTheme = {
    fg() {
      return undefined as unknown as string;
    },
  } satisfies PreviewTheme;
  const source = Array.from({ length: 8 }, (_, i) => `fallback-${i}`).join("\n");
  const expected = `${source.split("\n").slice(0, 5).join("\n")}\n\n… 3 more, ctrl+o`;

  assert.equal(render(source, { theme: throwingTheme }), expected);
  assert.equal(render(source, { theme: nonStringTheme }), expected);

  const cache = new PreviewCache();
  assert.equal(render(source, { theme: throwingTheme, cache }), expected);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 1, size: 1 });
  assert.equal(render(source, { theme: throwingTheme, cache }), expected);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });
});

test("cache hits for equal source, width bucket, streaming state, and theme", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `cache-line-${i}`).join("\n");
  const theme: PreviewTheme = {
    name: "t",
    sourcePath: "/t",
    fg: (_token, text) => `[dim]${text}[/]`,
  };

  const first = render(source, { width: 80, theme, cache });
  assert.deepEqual(cache.stats(), { hits: 0, misses: 1, size: 1 });

  const second = render(source, { width: 80, theme, cache });
  assert.equal(second, first);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });
});

test("short unchanged results are cached for identical keyed requests", () => {
  const cache = new PreviewCache();
  const short = makeLines(3);

  assert.equal(render(short, { cache }), short);
  assert.deepEqual(cache.stats(), { hits: 0, misses: 1, size: 1 });

  assert.equal(render(short, { cache }), short);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });
});

test("cache fuzzes widths into 16-column buckets: 80 to 90 hits, 80 to 96 misses", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `bucket-line-${i}`).join("\n");

  render(source, { width: 80, cache });
  render(source, { width: 90, cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });

  render(source, { width: 96, cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 2, size: 2 });
});

test("cache clamps non-positive widths to at least 1 and misses at the 16-column boundary", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `width-line-${i}`).join("\n");

  render(source, { width: 15, cache });
  render(source, { width: 0, cache });
  render(source, { width: -20, cache });
  render(source, { width: 16, cache });

  assert.deepEqual(cache.stats(), { hits: 2, misses: 2, size: 2 });
});

test("cache key distinguishes exact source equality and streaming state", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `key-line-${i}`).join("\n");
  const sameLengthDifferent = source.replace(/key-line-9$/, "key-line-X");
  assert.equal(sameLengthDifferent.length, source.length);

  render(source, { cache });
  render(sameLengthDifferent, { cache });
  assert.deepEqual(cache.stats(), { hits: 0, misses: 2, size: 2 });

  render(source, { streaming: true, cache });
  assert.deepEqual(cache.stats(), { hits: 0, misses: 3, size: 3 });

  render(source, { cache });
  render(sameLengthDifferent, { cache });
  render(source, { streaming: true, cache });
  assert.deepEqual(cache.stats(), { hits: 3, misses: 3, size: 3 });
});

test("cache key includes theme name, sourcePath, and dim styling fingerprint", () => {
  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `theme-key-${i}`).join("\n");
  const baseTheme: PreviewTheme = {
    name: "base",
    sourcePath: "/base.json",
    fg: (_token, text) => `<d>${text}</d>`,
  };

  render(source, { theme: baseTheme, cache });
  render(source, { theme: { ...baseTheme }, cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });

  render(source, { theme: { ...baseTheme, name: "renamed" }, cache });
  render(source, { theme: { ...baseTheme, sourcePath: "/moved.json" }, cache });
  render(source, {
    theme: {
      ...baseTheme,
      fg: (_token, text) => `\u001b[2m${text}\u001b[22m`,
    },
    cache,
  });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 4, size: 4 });
});

test("exports fixed preview rows and cache keys have no config dimensions", () => {
  assert.equal(PREVIEW_ROWS, 5);
  assert.deepEqual(Object.keys(previewModule).sort(), [
    "PREVIEW_ROWS",
    "PreviewCache",
    "renderThinkingPreview",
  ]);

  const cache = new PreviewCache();
  const source = Array.from({ length: 10 }, (_, i) => `fixed-${i}`).join("\n");
  const first = render(source, { cache });
  assert.equal(first, `${source.split("\n").slice(0, 5).join("\n")}\n\n… 5 more, ctrl+o`);

  const envWithExtra = {
    expanded: false,
    cache,
    config: { previewRows: 2, thresholdRows: 99, side: "tail" },
    previewRows: 2,
    thresholdRows: 99,
    side: "tail",
  } as unknown as PreviewEnvironment;
  const second = renderThinkingPreview(source, 80, false, envWithExtra);
  assert.equal(second, first);
  assert.deepEqual(cache.stats(), { hits: 1, misses: 1, size: 1 });
});

test("cache is bounded to 32 entries with MRU updates, LRU eviction, and clear()", () => {
  const cache = new PreviewCache();
  const makeSource = (index: number) =>
    Array.from({ length: 8 }, (_, line) => `item-${index}-${line}`).join("\n");

  for (let i = 0; i < 32; i += 1) {
    render(makeSource(i), { cache });
  }
  assert.deepEqual(cache.stats(), { hits: 0, misses: 32, size: 32 });

  render(makeSource(0), { cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 32, size: 32 });

  render(makeSource(32), { cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 33, size: 32 });

  render(makeSource(1), { cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 34, size: 32 });

  render(makeSource(0), { cache });
  assert.deepEqual(cache.stats(), { hits: 2, misses: 34, size: 32 });

  render(makeSource(2), { cache });
  assert.deepEqual(cache.stats(), { hits: 2, misses: 35, size: 32 });

  cache.clear();
  assert.deepEqual(cache.stats(), { hits: 0, misses: 0, size: 0 });

  render(makeSource(0), { cache });
  assert.deepEqual(cache.stats(), { hits: 0, misses: 1, size: 1 });
});

test("PreviewCache honors a custom maximum size", () => {
  const cache = new PreviewCache(2);
  const makeSource = (index: number) =>
    Array.from({ length: 8 }, (_, line) => `small-${index}-${line}`).join("\n");

  render(makeSource(0), { cache });
  render(makeSource(1), { cache });
  render(makeSource(0), { cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 2, size: 2 });

  render(makeSource(2), { cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 3, size: 2 });

  render(makeSource(1), { cache });
  assert.deepEqual(cache.stats(), { hits: 1, misses: 4, size: 2 });
});
