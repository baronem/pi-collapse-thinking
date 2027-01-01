import assert from "node:assert/strict";
import test from "node:test";
import type {
  ExtensionAPI,
  ExtensionContext,
  MarkdownTransformContext,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { activateWithOptions } from "../src/index.ts";
import { PreviewCache } from "../src/preview.ts";

type Transformer = Parameters<ExtensionAPI["registerMarkdownTransformer"]>[0];
type TransformerOptions = Parameters<ExtensionAPI["registerMarkdownTransformer"]>[1];
type EventHandler = (event: unknown, ctx: ExtensionContext) => unknown;

interface WidgetRegistration {
  key: string;
  factory: (tui: TUI, theme: unknown) => Component & { dispose?(): void };
  options: unknown;
  tui: FakeTui;
  instance: Component & { dispose?(): void };
}

interface FakeTui extends TUI {
  state: { invalidate: number; requestRender: number };
}

function createFakeTui(): FakeTui {
  const state = { invalidate: 0, requestRender: 0 };
  return {
    state,
    invalidate() {
      state.invalidate += 1;
    },
    requestRender() {
      state.requestRender += 1;
    },
  } as unknown as FakeTui;
}

function resetTuiCalls(tui: FakeTui): void {
  tui.state.invalidate = 0;
  tui.state.requestRender = 0;
}

const LONG_TRACE = Array.from({ length: 20 }, (_, index) => `thought ${index + 1}`).join("\n");

function createHarness() {
  const transformers: Array<{ transformer: Transformer; options: TransformerOptions }> = [];
  const handlers = new Map<string, EventHandler[]>();
  const apiCalls = {
    registerCommand: 0,
    registerShortcut: 0,
    registerTool: 0,
    registerMessageRenderer: 0,
    registerEntryRenderer: 0,
    registerToolRenderer: 0,
    registerFlag: 0,
    sendMessage: 0,
    sendUserMessage: 0,
    appendEntry: 0,
    setActiveTools: 0,
    setModel: 0,
    setSessionName: 0,
    setLabel: 0,
    registerPendingNamespace: 0,
  };
  const uiCalls = {
    notify: 0,
    setHiddenThinkingLabel: 0,
    setTheme: 0,
    setEditorComponent: 0,
    onTerminalInput: 0,
    setFooter: 0,
    setHeader: 0,
    setStatus: 0,
    setToolsExpanded: 0,
  };
  const widgetRegistrations: WidgetRegistration[] = [];
  const widgets = new Map<string, WidgetRegistration>();
  let settingsReads = 0;
  let hiddenThinkingBlockReads = 0;
  let hiddenThinkingBlock = false;
  const settings: Record<string, unknown> = {};
  Object.defineProperty(settings, "hideThinkingBlock", {
    enumerable: true,
    configurable: true,
    get() {
      hiddenThinkingBlockReads += 1;
      return hiddenThinkingBlock;
    },
    set(value: unknown) {
      hiddenThinkingBlock = value === true;
    },
  });
  let expanded = false;

  const theme = {
    name: "test-theme",
    sourcePath: "/fake/theme.json",
    fg: (_token: string, text: string) => `<dim>${text}</dim>`,
  };

  const ui = {
    theme,
    notify() {
      uiCalls.notify += 1;
    },
    getToolsExpanded: () => expanded,
    setToolsExpanded(value: boolean) {
      uiCalls.setToolsExpanded += 1;
      expanded = value;
    },
    setWidget(key: string, content: unknown, options?: unknown) {
      const existing = widgets.get(key);
      if (existing) {
        existing.instance.dispose?.();
        widgets.delete(key);
      }
      if (typeof content !== "function") return;
      const tui = createFakeTui();
      const factory = content as WidgetRegistration["factory"];
      // Pi's InteractiveMode.setExtensionWidget invokes the factory synchronously.
      const instance = factory(tui, theme as never);
      const registration: WidgetRegistration = { key, factory, options, tui, instance };
      widgetRegistrations.push(registration);
      widgets.set(key, registration);
    },
    setHiddenThinkingLabel() {
      uiCalls.setHiddenThinkingLabel += 1;
    },
    setTheme() {
      uiCalls.setTheme += 1;
      return { success: true };
    },
    setEditorComponent() {
      uiCalls.setEditorComponent += 1;
    },
    onTerminalInput() {
      uiCalls.onTerminalInput += 1;
      return () => {};
    },
    setFooter() {
      uiCalls.setFooter += 1;
    },
    setHeader() {
      uiCalls.setHeader += 1;
    },
    setStatus() {
      uiCalls.setStatus += 1;
    },
  };

  const pi = {
    on(event: string, handler: EventHandler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        handlers.set(
          event,
          (handlers.get(event) ?? []).filter((entry) => entry !== handler),
        );
      };
    },
    registerMarkdownTransformer(transformer: Transformer, options?: TransformerOptions) {
      transformers.push({ transformer, options });
    },
    registerCommand() {
      apiCalls.registerCommand += 1;
    },
    registerShortcut() {
      apiCalls.registerShortcut += 1;
    },
    registerTool() {
      apiCalls.registerTool += 1;
    },
    registerMessageRenderer() {
      apiCalls.registerMessageRenderer += 1;
    },
    registerEntryRenderer() {
      apiCalls.registerEntryRenderer += 1;
    },
    registerToolRenderer() {
      apiCalls.registerToolRenderer += 1;
    },
    registerFlag() {
      apiCalls.registerFlag += 1;
    },
    sendMessage() {
      apiCalls.sendMessage += 1;
    },
    sendUserMessage() {
      apiCalls.sendUserMessage += 1;
    },
    appendEntry() {
      apiCalls.appendEntry += 1;
    },
    setActiveTools() {
      apiCalls.setActiveTools += 1;
    },
    setModel() {
      apiCalls.setModel += 1;
      return Promise.resolve(true);
    },
    setSessionName() {
      apiCalls.setSessionName += 1;
    },
    setLabel() {
      apiCalls.setLabel += 1;
    },
    registerPendingNamespace() {
      apiCalls.registerPendingNamespace += 1;
    },
    getSettings() {
      settingsReads += 1;
      return settings;
    },
  };

  function makeCtx(mode: ExtensionContext["mode"] = "tui"): ExtensionContext {
    return {
      mode,
      hasUI: mode === "tui" || mode === "rpc",
      cwd: "/unused",
      ui,
    } as unknown as ExtensionContext;
  }

  const harness = {
    pi: pi as unknown as ExtensionAPI,
    transformers,
    handlers,
    apiCalls,
    uiCalls,
    widgetRegistrations,
    settings,
    theme,
    get settingsReads() {
      return settingsReads;
    },
    get hiddenThinkingBlockReads() {
      return hiddenThinkingBlockReads;
    },
    setHiddenThinkingBlock(value: boolean) {
      hiddenThinkingBlock = value;
    },
    setExpanded(value: boolean) {
      expanded = value;
    },
    getExpanded() {
      return expanded;
    },
    makeCtx,
    emit: async (event: string, ctx: ExtensionContext) => {
      for (const handler of handlers.get(event) ?? []) {
        await handler({ type: event }, ctx);
      }
    },
    transform(markdown: string, overrides: Partial<MarkdownTransformContext> = {}): string {
      assert.equal(transformers.length, 1);
      const context: MarkdownTransformContext = {
        messageType: "assistant-thinking",
        isStreaming: false,
        availableWidth: 80,
        ...overrides,
      };
      return transformers[0]!.transformer(markdown, context);
    },
    lastWidget(): WidgetRegistration {
      const registration = widgetRegistrations.at(-1);
      assert.ok(registration);
      return registration;
    },
    instantiateWidget(registration: WidgetRegistration, tui: TUI) {
      return registration.factory(tui, theme as never);
    },
  };

  return harness;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function activate(
  harness: ReturnType<typeof createHarness>,
  options: { previewCache?: PreviewCache } = {},
): void {
  activateWithOptions(harness.pi, options);
}

function assertNoForbiddenCalls(harness: ReturnType<typeof createHarness>): void {
  for (const [name, count] of Object.entries(harness.apiCalls)) {
    assert.equal(count, 0, `unexpected API call: ${name}`);
  }
  for (const [name, count] of Object.entries(harness.uiCalls)) {
    assert.equal(count, 0, `unexpected UI call: ${name}`);
  }
  assert.equal(harness.settingsReads, 0, "unexpected pi.getSettings read");
  assert.equal(harness.hiddenThinkingBlockReads, 0, "hideThinkingBlock must never be read");
}

test("activation registers only the thinking transformer and lifecycle events with no forbidden APIs", () => {
  const harness = createHarness();
  activate(harness);

  assert.equal(harness.transformers.length, 1);
  assert.deepEqual(harness.transformers[0]!.options, { messageTypes: ["assistant-thinking"] });
  assert.deepEqual([...harness.handlers.keys()].sort(), ["agent_end", "session_start", "turn_end"]);
  assert.equal(harness.handlers.get("session_start")!.length, 1);
  assert.equal(harness.handlers.get("turn_end")!.length, 1);
  assert.equal(harness.handlers.get("agent_end")!.length, 1);
  assert.equal(harness.apiCalls.registerCommand, 0, "must not register the removed slash command");

  assertNoForbiddenCalls(harness);
});

test("transformer follows live expansion state, returns expanded input unchanged, and guards message types", async () => {
  const harness = createHarness();
  activate(harness);
  await harness.emit("session_start", harness.makeCtx("print"));

  harness.setExpanded(false);
  const collapsed = harness.transform(LONG_TRACE);
  assert.notEqual(collapsed, LONG_TRACE);
  assert.ok(collapsed.startsWith("thought 1\nthought 2\nthought 3\nthought 4\nthought 5\n\n"));
  assert.ok(collapsed.endsWith("<dim>… 15 more, ctrl+o</dim>"));

  assert.equal(harness.transform(LONG_TRACE, { messageType: "assistant" }), LONG_TRACE);
  assert.equal(harness.transform(LONG_TRACE, { messageType: "user" }), LONG_TRACE);
  assert.equal(harness.transform(LONG_TRACE, { messageType: "custom" }), LONG_TRACE);

  harness.setExpanded(true);
  assert.equal(harness.transform(LONG_TRACE), LONG_TRACE);

  harness.setExpanded(false);
  assert.match(harness.transform(LONG_TRACE), /… 15 more, ctrl\+o/);
  assert.equal(harness.transform("short trace"), "short trace");
  assert.equal(harness.transform("   \n\t "), "   \n\t ");

  assertNoForbiddenCalls(harness);
});

test("TUI session_start clears the preview cache, registers the below-editor widget synchronously, and forces one refresh", async () => {
  const harness = createHarness();
  const cache = new PreviewCache();
  activate(harness, { previewCache: cache });

  // Populate the injected cache before session start, including a hit.
  harness.transform(LONG_TRACE);
  harness.transform(LONG_TRACE);
  assert.equal(cache.stats().size, 1);
  assert.equal(cache.stats().hits, 1);
  assert.equal(cache.stats().misses, 1);

  await harness.emit("session_start", harness.makeCtx("tui"));

  assert.equal(cache.stats().size, 0, "session_start must clear preview cache entries");
  assert.equal(cache.stats().hits, 0, "session_start must reset cache hits");
  assert.equal(cache.stats().misses, 0, "session_start must reset cache misses");

  assert.equal(harness.widgetRegistrations.length, 1);
  const registration = harness.lastWidget();
  assert.equal(registration.key, "pi-collapse-thinking.expansion-probe");
  assert.deepEqual(registration.options, { placement: "belowEditor" });

  const tui = registration.tui;
  const widget = registration.instance;
  assert.equal(tui.state.invalidate, 1, "session_start must invalidate stale markdown caches");
  assert.equal(tui.state.requestRender, 1);

  assert.deepEqual(widget.render(100), []);
  widget.invalidate();
  assert.equal(tui.state.invalidate, 1);
  assert.equal(tui.state.requestRender, 1);

  // A render after session_start refreshes the cache normally.
  const rendered = harness.transform(LONG_TRACE);
  assert.ok(rendered.endsWith("<dim>… 15 more, ctrl+o</dim>"));
  assert.equal(cache.stats().size, 1);

  assertNoForbiddenCalls(harness);
});

test("widget render schedules one microtask refresh on expansion change and does not loop", async () => {
  const harness = createHarness();
  activate(harness);
  await harness.emit("session_start", harness.makeCtx("tui"));
  const registration = harness.lastWidget();
  const tui = registration.tui;
  const widget = registration.instance;
  resetTuiCalls(tui);

  assert.deepEqual(widget.render(80), []);
  assert.equal(tui.state.invalidate, 0);
  assert.equal(tui.state.requestRender, 0);

  harness.setExpanded(true);
  assert.deepEqual(widget.render(80), []);
  widget.render(80);
  assert.equal(tui.state.invalidate, 0, "invalidation must not run synchronously in render");
  assert.equal(tui.state.requestRender, 0);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 1);
  assert.equal(tui.state.requestRender, 1);

  widget.render(80);
  widget.render(80);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 1, "unchanged expansion must not reschedule");
  assert.equal(tui.state.requestRender, 1);

  harness.setExpanded(false);
  widget.render(80);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 2);
  assert.equal(tui.state.requestRender, 2);

  widget.render(80);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 2);
  assert.equal(tui.state.requestRender, 2);

  assertNoForbiddenCalls(harness);
});

test("turn_end and agent_end re-check expansion without a widget render", async () => {
  const harness = createHarness();
  activate(harness);
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);
  const tui = harness.lastWidget().tui;
  resetTuiCalls(tui);

  harness.setExpanded(true);
  await harness.emit("turn_end", ctx);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 1);
  assert.equal(tui.state.requestRender, 1);

  harness.setExpanded(false);
  await harness.emit("agent_end", ctx);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 2);
  assert.equal(tui.state.requestRender, 2);

  // No expansion change -> no refresh.
  await harness.emit("turn_end", ctx);
  await harness.emit("agent_end", ctx);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 2);
  assert.equal(tui.state.requestRender, 2);

  assertNoForbiddenCalls(harness);
});

test("stale widget render, dispose, and pending refresh are ignored after a second session_start", async () => {
  const harness = createHarness();
  activate(harness);

  await harness.emit("session_start", harness.makeCtx("tui"));
  const firstRegistration = harness.lastWidget();
  const firstTui = firstRegistration.tui;
  const firstWidget = firstRegistration.instance;
  resetTuiCalls(firstTui);

  // Queue a refresh for the first generation, then supersede it before the microtask runs.
  harness.setExpanded(true);
  firstWidget.render(80);
  await harness.emit("session_start", harness.makeCtx("tui"));
  const secondRegistration = harness.lastWidget();
  assert.notEqual(secondRegistration, firstRegistration);
  const secondTui = secondRegistration.tui;
  const secondWidget = secondRegistration.instance;

  // The new session_start forces a refresh on the new TUI only.
  assert.equal(firstTui.state.invalidate, 0, "stale queued refresh must not touch the old TUI");
  assert.equal(secondTui.state.invalidate, 1);
  assert.equal(secondTui.state.requestRender, 1);
  resetTuiCalls(secondTui);

  await flushMicrotasks();
  assert.equal(firstTui.state.invalidate, 0, "stale queued refresh must not touch the old TUI");
  assert.equal(secondTui.state.invalidate, 0);

  // A stale factory invocation yields a harmless zero-height widget and does not capture the TUI.
  const staleWidget = harness.instantiateWidget(firstRegistration, firstTui);
  assert.deepEqual(staleWidget.render(80), []);
  staleWidget.dispose?.();

  // A stale render and stale dispose must not affect the new generation.
  harness.setExpanded(false);
  firstWidget.render(80);
  firstWidget.dispose?.();
  await flushMicrotasks();
  assert.equal(firstTui.state.invalidate, 0);
  assert.equal(secondTui.state.invalidate, 0);

  secondWidget.render(80);
  await flushMicrotasks();
  assert.equal(secondTui.state.invalidate, 1);
  assert.equal(secondTui.state.requestRender, 1);
  assert.equal(firstTui.state.invalidate, 0);

  // The stale factory must not have overwritten the second generation's captured TUI.
  resetTuiCalls(secondTui);
  harness.setExpanded(true);
  secondWidget.render(80);
  await flushMicrotasks();
  assert.equal(secondTui.state.invalidate, 1);
  assert.equal(firstTui.state.invalidate, 0);

  assertNoForbiddenCalls(harness);
});

test("current-generation dispose clears the captured TUI and prevents later refresh", async () => {
  const harness = createHarness();
  activate(harness);
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);
  const registration = harness.lastWidget();
  const tui = registration.tui;
  const widget = registration.instance;
  resetTuiCalls(tui);

  // Queue a microtask refresh, then dispose before the microtask runs.
  harness.setExpanded(true);
  widget.render(80);
  widget.dispose?.();
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 0);
  assert.equal(tui.state.requestRender, 0);

  // turn_end/agent_end still track expansion but must not refresh the disposed TUI.
  harness.setExpanded(false);
  await harness.emit("turn_end", ctx);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 0);
  assert.equal(tui.state.requestRender, 0);

  harness.setExpanded(true);
  await harness.emit("agent_end", ctx);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 0);
  assert.equal(tui.state.requestRender, 0);

  assertNoForbiddenCalls(harness);
});

test("old widget disposal before a second session_start does not invalidate the old TUI", async () => {
  const harness = createHarness();
  activate(harness);

  await harness.emit("session_start", harness.makeCtx("tui"));
  const firstRegistration = harness.lastWidget();
  const firstTui = firstRegistration.tui;
  const firstWidget = firstRegistration.instance;
  resetTuiCalls(firstTui);

  // Simulate resetExtensionUI disposing the old widget before the next session starts.
  firstWidget.dispose?.();
  harness.setExpanded(true);
  await harness.emit("turn_end", harness.makeCtx("tui"));
  await flushMicrotasks();
  assert.equal(firstTui.state.invalidate, 0);
  assert.equal(firstTui.state.requestRender, 0);

  await harness.emit("session_start", harness.makeCtx("tui"));
  const secondRegistration = harness.lastWidget();
  const secondTui = secondRegistration.tui;
  await flushMicrotasks();
  assert.equal(firstTui.state.invalidate, 0);
  assert.equal(firstTui.state.requestRender, 0);
  assert.equal(secondTui.state.invalidate, 1);
  assert.equal(secondTui.state.requestRender, 1);

  assertNoForbiddenCalls(harness);
});

test("non-TUI session_start skips widget registration and clears a previously captured TUI", async () => {
  const harness = createHarness();
  activate(harness);

  await harness.emit("session_start", harness.makeCtx("print"));
  assert.equal(harness.widgetRegistrations.length, 0);
  assert.equal(harness.uiCalls.notify, 0);

  harness.setExpanded(false);
  assert.match(harness.transform(LONG_TRACE), /… 15 more, ctrl\+o/);

  await harness.emit("session_start", harness.makeCtx("tui"));
  const registration = harness.lastWidget();
  const tui = registration.tui;
  const widget = registration.instance;
  resetTuiCalls(tui);

  await harness.emit("session_start", harness.makeCtx("print"));
  harness.setExpanded(true);
  await harness.emit("turn_end", harness.makeCtx("print"));
  await flushMicrotasks();
  widget.render(80);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 0);
  assert.equal(tui.state.requestRender, 0);

  assert.equal(harness.transform(LONG_TRACE), LONG_TRACE);

  assertNoForbiddenCalls(harness);
});

test("hidden-mode setting never affects rendering, is never read, and hidden label is never touched", async () => {
  const harness = createHarness();
  const cache = new PreviewCache();
  activate(harness, { previewCache: cache });
  await harness.emit("session_start", harness.makeCtx("tui"));

  harness.setHiddenThinkingBlock(false);
  const previewWhenVisible = harness.transform(LONG_TRACE);
  assert.match(previewWhenVisible, /… 15 more, ctrl\+o/);

  cache.clear();
  harness.setHiddenThinkingBlock(true);
  const previewWhenHidden = harness.transform(LONG_TRACE);
  assert.equal(previewWhenHidden, previewWhenVisible);
  assert.equal(harness.settingsReads, 0);
  assert.equal(harness.hiddenThinkingBlockReads, 0);
  assert.equal(harness.uiCalls.setHiddenThinkingLabel, 0);

  assertNoForbiddenCalls(harness);
});

test("streaming appends keep the fixed head preview and finished rendering adds the hidden line count", async () => {
  const harness = createHarness();
  activate(harness);
  await harness.emit("session_start", harness.makeCtx("tui"));

  const initialLines = Array.from({ length: 12 }, (_, index) => `thought ${index + 1}`);
  const streamingInitial = harness.transform(initialLines.join("\n"), { isStreaming: true });
  assert.ok(
    streamingInitial.startsWith("thought 1\nthought 2\nthought 3\nthought 4\nthought 5\n\n"),
  );
  assert.ok(streamingInitial.endsWith("<dim>… ctrl+o</dim>"));
  assert.doesNotMatch(streamingInitial, /\d+ more/);

  const appendedLines = [...initialLines, "thought 13", "thought 14"];
  const streamingAppended = harness.transform(appendedLines.join("\n"), { isStreaming: true });
  const headOf = (value: string) => value.split("\n\n")[0];
  assert.equal(headOf(streamingAppended), headOf(streamingInitial));
  assert.equal(streamingAppended, streamingInitial);
  assert.doesNotMatch(streamingAppended, /thought 13/);

  const finished = harness.transform(appendedLines.join("\n"), { isStreaming: false });
  assert.equal(headOf(finished), headOf(streamingInitial));
  assert.ok(finished.endsWith("<dim>… 9 more, ctrl+o</dim>"));
  assert.doesNotMatch(finished, /thought 13/);

  assertNoForbiddenCalls(harness);
});
