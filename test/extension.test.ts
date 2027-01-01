import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  MarkdownTransformContext,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { activateWithOptions } from "../src/index.ts";
import { PreviewCache } from "../src/preview.ts";

type Transformer = Parameters<ExtensionAPI["registerMarkdownTransformer"]>[0];
type TransformerOptions = Parameters<ExtensionAPI["registerMarkdownTransformer"]>[1];
type CommandOptions = Parameters<ExtensionAPI["registerCommand"]>[1];
type EventHandler = (event: unknown, ctx: ExtensionContext) => unknown;

interface NotifyCall {
  message: string;
  type: string | undefined;
}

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

function createTempSettings(t: test.TestContext): { dir: string; settingsFile: string } {
  const dir = mkdtempSync(join(tmpdir(), "pi-collapse-thinking-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, settingsFile: join(dir, "pi-collapse-thinking", "settings.json") };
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
  const commands = new Map<string, CommandOptions>();
  const apiCalls = {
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
    setHiddenThinkingLabel: 0,
    setTheme: 0,
    setEditorComponent: 0,
    onTerminalInput: 0,
    setFooter: 0,
    setHeader: 0,
    setStatus: 0,
  };
  const notifications: NotifyCall[] = [];
  const widgetRegistrations: WidgetRegistration[] = [];
  const widgets = new Map<string, WidgetRegistration>();
  const settings: Record<string, unknown> = { hideThinkingBlock: false };
  let settingsReads = 0;
  let expanded = false;

  const theme = {
    name: "test-theme",
    sourcePath: "/fake/theme.json",
    fg: (_token: string, text: string) => `<dim>${text}</dim>`,
  };

  const ui = {
    theme,
    notify(message: string, type?: string) {
      notifications.push({ message, type });
    },
    getToolsExpanded: () => expanded,
    setToolsExpanded(value: boolean) {
      expanded = value;
    },
    setWidget(key: string, content: unknown, options?: unknown) {
      if (typeof content !== "function") return;
      const existing = widgets.get(key);
      if (existing) {
        existing.instance.dispose?.();
        widgets.delete(key);
      }
      const tui = createFakeTui();
      const factory = content as WidgetRegistration["factory"];
      const instance = factory(tui, theme);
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
    registerCommand(name: string, options: CommandOptions) {
      commands.set(name, options);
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

  function makeCtx(mode: ExtensionContext["mode"] = "tui"): ExtensionCommandContext {
    return {
      mode,
      hasUI: mode === "tui" || mode === "rpc",
      cwd: "/unused",
      ui,
      getContextUsage: () => undefined,
      isIdle: () => true,
    } as unknown as ExtensionCommandContext;
  }

  const harness = {
    pi: pi as unknown as ExtensionAPI,
    transformers,
    handlers,
    commands,
    apiCalls,
    uiCalls,
    notifications,
    widgetRegistrations,
    settings,
    theme,
    get settingsReads() {
      return settingsReads;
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
    async runCommand(args: string, ctx: ExtensionCommandContext = makeCtx("tui")): Promise<void> {
      const command = commands.get("collapse-thinking");
      assert.ok(command);
      await command.handler(args, ctx);
    },
    lastWidget(): WidgetRegistration {
      const registration = widgetRegistrations.at(-1);
      assert.ok(registration);
      return registration;
    },
    instantiateWidget(registration: WidgetRegistration, tui: TUI) {
      return registration.factory(tui, theme);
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
  settingsFile: string,
  options: { previewCache?: PreviewCache } = {},
): void {
  activateWithOptions(harness.pi, { settingsPath: settingsFile, ...options });
}

function assertNoForbiddenCalls(harness: ReturnType<typeof createHarness>): void {
  for (const [name, count] of Object.entries(harness.apiCalls)) {
    assert.equal(count, 0, `unexpected API call: ${name}`);
  }
  for (const [name, count] of Object.entries(harness.uiCalls)) {
    assert.equal(count, 0, `unexpected UI call: ${name}`);
  }
}

test("activation registers exactly one thinking transformer and no forbidden hooks", (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);

  assert.equal(harness.transformers.length, 1);
  assert.deepEqual(harness.transformers[0]!.options, { messageTypes: ["assistant-thinking"] });
  assert.deepEqual([...harness.handlers.keys()].sort(), ["agent_end", "session_start", "turn_end"]);
  assert.deepEqual([...harness.commands.keys()], ["collapse-thinking"]);
  assert.ok(harness.commands.get("collapse-thinking")!.description);

  assertNoForbiddenCalls(harness);
  assert.equal(existsSync(settingsFile), false, "activation must not create the settings file");
});

test("transformer collapses collapsed thinking, passes through expanded and disabled, and guards message type", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  await harness.emit("session_start", harness.makeCtx("print"));

  const collapsed = harness.transform(LONG_TRACE);
  assert.notEqual(collapsed, LONG_TRACE);
  assert.match(collapsed, /… 15 earlier, ctrl\+o/);
  assert.ok(collapsed.endsWith("ctrl+o</dim>") || collapsed.endsWith("ctrl+o"));

  assert.equal(harness.transform(LONG_TRACE, { messageType: "assistant" }), LONG_TRACE);

  harness.setExpanded(true);
  assert.equal(harness.transform(LONG_TRACE), LONG_TRACE);

  harness.setExpanded(false);
  await harness.runCommand("off", harness.makeCtx("print"));
  assert.equal(harness.transform(LONG_TRACE), LONG_TRACE);

  assert.equal(harness.transform("short trace"), "short trace");
});

test("session_start registers the zero-height below-editor widget, forces a refresh, and renders no rows", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);

  assert.equal(harness.widgetRegistrations.length, 1);
  const registration = harness.lastWidget();
  assert.equal(registration.key, "pi-collapse-thinking.expansion-probe");
  assert.deepEqual(registration.options, { placement: "belowEditor" });

  const tui = registration.tui;
  const widget = registration.instance;
  assert.equal(tui.state.invalidate, 1, "session_start must invalidate existing markdown caches");
  assert.equal(tui.state.requestRender, 1);

  assert.deepEqual(widget.render(100), []);
  widget.invalidate();
  assert.equal(tui.state.invalidate, 1);
  assert.equal(tui.state.requestRender, 1);
});

test("widget render watcher schedules one refresh microtask on expansion change and does not loop", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  await harness.emit("session_start", harness.makeCtx("tui"));
  const registration = harness.lastWidget();
  const tui = registration.tui;
  const widget = registration.instance;
  resetTuiCalls(tui);

  widget.render(80);
  assert.equal(tui.state.invalidate, 0);
  assert.equal(tui.state.requestRender, 0);

  harness.setExpanded(true);
  widget.render(80);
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
});

test("turn_end and agent_end re-check expansion without a widget render", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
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
});

test("stale widget render, dispose, and pending refresh are ignored after a second session_start", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);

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

  // A stale factory invocation yields a harmless zero-height widget.
  const staleWidget = harness.instantiateWidget(firstRegistration, firstTui);
  assert.deepEqual(staleWidget.render(80), []);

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
});

test("current-generation dispose clears the captured TUI and prevents later refreshes", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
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
});

test("old widget disposal before a second session_start does not invalidate the old TUI", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);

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
});

test("session_start reloads settings and clears the observable preview cache", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  const cache = new PreviewCache();
  activate(harness, settingsFile, { previewCache: cache });
  const ctx = harness.makeCtx("tui");

  // Initial factory load uses defaults because the file is missing.
  assert.match(harness.transform(LONG_TRACE), /… 15 earlier, ctrl\+o/);
  assert.equal(cache.stats().size, 1);
  assert.equal(existsSync(settingsFile), false);

  mkdirSync(dirname(settingsFile), { recursive: true });
  writeFileSync(
    settingsFile,
    JSON.stringify({ enabled: true, previewRows: 2, thresholdRows: 0, side: "head" }),
  );

  await harness.emit("session_start", ctx);
  assert.equal(cache.stats().size, 0, "session_start must clear the preview cache");
  assert.equal(cache.stats().hits, 0);
  assert.equal(cache.stats().misses, 0);

  const headPreview = harness.transform(LONG_TRACE);
  assert.match(headPreview, /… 18 earlier, ctrl\+o/);
  assert.equal(cache.stats().size, 1);

  await harness.runCommand("status", ctx);
  const firstStatus = harness.notifications.at(-1)?.message ?? "";
  assert.match(firstStatus, /previewRows=2/);
  assert.match(firstStatus, /thresholdRows=0/);
  assert.match(firstStatus, /side=head/);

  writeFileSync(
    settingsFile,
    JSON.stringify({ enabled: true, previewRows: 4, thresholdRows: 1, side: "tail" }),
  );

  await harness.emit("session_start", ctx);
  assert.equal(cache.stats().size, 0, "second session_start must clear the preview cache");
  assert.equal(cache.stats().hits, 0);
  assert.equal(cache.stats().misses, 0);

  const tailPreview = harness.transform(LONG_TRACE);
  assert.match(tailPreview, /… 16 earlier, ctrl\+o/);
  assert.equal(cache.stats().size, 1);

  await harness.runCommand("status", ctx);
  const secondStatus = harness.notifications.at(-1)?.message ?? "";
  assert.match(secondStatus, /previewRows=4/);
  assert.match(secondStatus, /thresholdRows=1/);
  assert.match(secondStatus, /side=tail/);
  assertNoForbiddenCalls(harness);
});

test("non-TUI session_start skips widget registration and keeps the command functional", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  const ctx = harness.makeCtx("print");
  await harness.emit("session_start", ctx);

  assert.equal(harness.widgetRegistrations.length, 0);
  assert.equal(harness.notifications.length, 0);

  harness.setExpanded(false);
  assert.match(harness.transform(LONG_TRACE), /… 15 earlier, ctrl\+o/);

  await harness.runCommand("rows 7", ctx);
  assert.equal(existsSync(settingsFile), true);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), {
    enabled: true,
    previewRows: 7,
    thresholdRows: 2,
    side: "tail",
  });
  assert.equal(harness.notifications.at(-1)?.type, "info");

  await harness.runCommand("status", ctx);
  const status = harness.notifications.at(-1)?.message ?? "";
  assert.match(status, /previewRows=7/);
  assert.match(status, /hideThinkingBlock=false/);
  assert.match(status, /expanded=false/);
  assertNoForbiddenCalls(harness);
});

test("non-TUI session_start clears a previously captured TUI reference", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);

  await harness.emit("session_start", harness.makeCtx("tui"));
  const registration = harness.lastWidget();
  const tui = registration.tui;
  const widget = registration.instance;
  resetTuiCalls(tui);

  await harness.emit("session_start", harness.makeCtx("print"));
  harness.setExpanded(true);
  widget.render(80);
  await flushMicrotasks();
  assert.equal(tui.state.invalidate, 0);
  assert.equal(tui.state.requestRender, 0);
});

test("session_start warns once about invalid settings in TUI mode", async (t) => {
  const { settingsFile } = createTempSettings(t);
  mkdirSync(join(settingsFile, ".."), { recursive: true });
  writeFileSync(settingsFile, JSON.stringify({ previewRows: 0 }));
  const harness = createHarness();
  activate(harness, settingsFile);
  harness.notifications.length = 0;

  await harness.emit("session_start", harness.makeCtx("tui"));
  assert.equal(harness.notifications.length, 1);
  assert.equal(harness.notifications[0]!.type, "warning");
  assert.match(harness.notifications[0]!.message, /previewRows/);

  await harness.runCommand("status");
  assert.match(harness.notifications.at(-1)?.message ?? "", /previewRows=5/);
  assertNoForbiddenCalls(harness);
});

test("status reports effective config, expansion, and hideThinkingBlock without touching the file", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  harness.setExpanded(true);
  harness.settings["hideThinkingBlock"] = true;

  await harness.runCommand("status");
  const message = harness.notifications.at(-1)?.message ?? "";
  assert.equal(harness.notifications.at(-1)?.type, "info");
  assert.match(message, /enabled=true/);
  assert.match(message, /previewRows=5/);
  assert.match(message, /thresholdRows=2/);
  assert.match(message, /side=tail/);
  assert.match(message, /expanded=true/);
  assert.match(message, /hideThinkingBlock=true/);
  assert.equal(existsSync(settingsFile), false);

  await harness.runCommand("");
  const emptyArgsMessage = harness.notifications.at(-1)?.message ?? "";
  assert.match(emptyArgsMessage, /hideThinkingBlock=true/);
  assert.equal(existsSync(settingsFile), false);
  assertNoForbiddenCalls(harness);
});

test("status handles missing or throwing pi.getSettings", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  const ctx = harness.makeCtx("print");
  await harness.emit("session_start", ctx);

  const piWithOptional = harness.pi as unknown as { getSettings?: () => unknown };
  const original = piWithOptional.getSettings;
  delete piWithOptional.getSettings;

  await harness.runCommand("status", ctx);
  assert.equal(harness.notifications.at(-1)?.type, "info");
  assert.match(harness.notifications.at(-1)?.message ?? "", /hideThinkingBlock=false/);

  piWithOptional.getSettings = () => {
    throw new Error("settings unavailable");
  };
  await harness.runCommand("status", ctx);
  assert.equal(harness.notifications.at(-1)?.type, "info");
  assert.match(harness.notifications.at(-1)?.message ?? "", /hideThinkingBlock=false/);

  piWithOptional.getSettings = original;
  assertNoForbiddenCalls(harness);
});

test("mutating commands update config, save, clear cache, notify, and refresh TUI", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  const cache = new PreviewCache();
  activate(harness, settingsFile, { previewCache: cache });
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);
  const registration = harness.lastWidget();
  const tui = registration.tui;
  resetTuiCalls(tui);

  // Populate the injected cache before observing resets.
  harness.transform(LONG_TRACE);
  assert.equal(cache.stats().size, 1);
  cache.clear();

  const cases = [
    { args: "off", expected: { enabled: false, previewRows: 5, thresholdRows: 2, side: "tail" }, pattern: /enabled=false/ },
    { args: "rows 10", expected: { enabled: false, previewRows: 10, thresholdRows: 2, side: "tail" }, pattern: /previewRows=10/ },
    { args: "threshold 3", expected: { enabled: false, previewRows: 10, thresholdRows: 3, side: "tail" }, pattern: /thresholdRows=3/ },
    { args: "side head", expected: { enabled: false, previewRows: 10, thresholdRows: 3, side: "head" }, pattern: /side=head/ },
    { args: "on", expected: { enabled: true, previewRows: 10, thresholdRows: 3, side: "head" }, pattern: /enabled=true/ },
  ];

  let expectedInvalidates = 0;
  for (const entry of cases) {
    cache.store("probe-key", "probe-source", "probe-output");
    assert.equal(cache.stats().size, 1);
    const notificationsBefore = harness.notifications.length;
    await harness.runCommand(entry.args, ctx);

    assert.equal(cache.stats().size, 0, `cache should clear for ${entry.args}`);
    assert.equal(cache.stats().hits, 0);
    assert.equal(cache.stats().misses, 0);
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), entry.expected);
    expectedInvalidates += 1;
    assert.equal(tui.state.invalidate, expectedInvalidates);
    assert.equal(tui.state.requestRender, expectedInvalidates);

    const newNotifications = harness.notifications.slice(notificationsBefore);
    assert.equal(newNotifications.length, 1);
    assert.equal(newNotifications[0]!.type, "info");
    assert.match(newNotifications[0]!.message, entry.pattern);
  }
  assertNoForbiddenCalls(harness);
});

test("valid command boundaries rows 50 and threshold 0 are accepted", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);

  await harness.runCommand("rows 50", ctx);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), {
    enabled: true,
    previewRows: 50,
    thresholdRows: 2,
    side: "tail",
  });

  await harness.runCommand("threshold 0", ctx);
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), {
    enabled: true,
    previewRows: 50,
    thresholdRows: 0,
    side: "tail",
  });

  await harness.runCommand("status", ctx);
  const status = harness.notifications.at(-1)?.message ?? "";
  assert.match(status, /previewRows=50/);
  assert.match(status, /thresholdRows=0/);
  assertNoForbiddenCalls(harness);
});

test("invalid command arguments notify usage errors and change nothing", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);
  const tui = harness.lastWidget().tui;

  await harness.runCommand("rows 10", ctx);
  const fileBefore = readFileSync(settingsFile, "utf8");
  const invalidatesBefore = tui.state.invalidate;
  const rendersBefore = tui.state.requestRender;

  const invalidArgs = [
    "rows 0",
    "rows 51",
    "rows abc",
    "rows 3 4",
    "rows",
    "threshold -1",
    "threshold 51",
    "threshold x",
    "side middle",
    "side",
    "side head extra",
    "on extra",
    "off extra",
    "bogus",
    "status extra",
  ];

  for (const args of invalidArgs) {
    const notificationsBefore = harness.notifications.length;
    await harness.runCommand(args, ctx);
    const added = harness.notifications.slice(notificationsBefore);
    assert.equal(added.length, 1, `expected one notification for ${args}`);
    assert.equal(added[0]!.type, "error", `expected error for ${args}`);
    assert.match(added[0]!.message, /Usage: \/collapse-thinking/);
    assert.equal(readFileSync(settingsFile, "utf8"), fileBefore, `file changed for ${args}`);
    assert.equal(tui.state.invalidate, invalidatesBefore);
    assert.equal(tui.state.requestRender, rendersBefore);
  }

  await harness.runCommand("status", ctx);
  assert.match(harness.notifications.at(-1)?.message ?? "", /previewRows=10/);
  assertNoForbiddenCalls(harness);
});

test("save failure warns, keeps the in-memory change, and still refreshes TUI", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);
  const tui = harness.lastWidget().tui;
  resetTuiCalls(tui);

  await harness.runCommand("rows 10", ctx);
  assert.equal(tui.state.invalidate, 1);

  // Replace the settings file with a directory so the next save fails.
  rmSync(settingsFile);
  mkdirSync(settingsFile);

  const notificationsBefore = harness.notifications.length;
  await harness.runCommand("rows 11", ctx);
  const added = harness.notifications.slice(notificationsBefore);
  assert.equal(added.length, 1);
  assert.equal(added[0]!.type, "warning");
  assert.match(added[0]!.message, /could not save/);
  assert.equal(tui.state.invalidate, 2);
  assert.equal(tui.state.requestRender, 2);

  await harness.runCommand("status", ctx);
  assert.match(harness.notifications.at(-1)?.message ?? "", /previewRows=11/);
  assertNoForbiddenCalls(harness);
});

test("hidden-mode setting is independent, read-only status input, and hidden label is never touched", async (t) => {
  const { settingsFile } = createTempSettings(t);
  const harness = createHarness();
  activate(harness, settingsFile);
  const ctx = harness.makeCtx("tui");
  await harness.emit("session_start", ctx);

  harness.settings["hideThinkingBlock"] = false;
  const previewWhenVisible = harness.transform(LONG_TRACE);
  harness.settings["hideThinkingBlock"] = true;
  const previewWhenHidden = harness.transform(LONG_TRACE);
  assert.equal(previewWhenHidden, previewWhenVisible);
  assert.equal(harness.settingsReads, 0, "transformer must not read hideThinkingBlock");

  await harness.runCommand("status", ctx);
  assert.match(harness.notifications.at(-1)?.message ?? "", /hideThinkingBlock=true/);
  assert.equal(harness.settingsReads, 1);

  harness.settings["hideThinkingBlock"] = false;
  await harness.runCommand("status", ctx);
  assert.match(harness.notifications.at(-1)?.message ?? "", /hideThinkingBlock=false/);

  assertNoForbiddenCalls(harness);
});
