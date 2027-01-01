import {
  getAgentDir,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import {
  DEFAULT_CONFIG,
  loadConfigFile,
  saveConfigFile,
  settingsPath,
  type CollapseThinkingConfig,
} from "./config.ts";
import {
  PreviewCache,
  renderThinkingPreview,
  type PreviewTheme,
} from "./preview.ts";

const WIDGET_KEY = "pi-collapse-thinking.expansion-probe";
const USAGE = "Usage: /collapse-thinking [status|on|off|rows N|threshold N|side head|tail]";

export interface ActivateOptions {
  settingsPath?: string;
  previewCache?: PreviewCache;
}

export default function activate(pi: ExtensionAPI): void {
  activateWithOptions(pi);
}

export function activateWithOptions(pi: ExtensionAPI, options?: ActivateOptions): void {
  const settingsFile = options?.settingsPath ?? settingsPath(getAgentDir());

  let config: CollapseThinkingConfig = { ...DEFAULT_CONFIG };
  let latestCtx: ExtensionContext | undefined;
  let tuiRef: TUI | undefined;
  let trackedExpanded = false;
  let refreshQueued = false;
  let generation = 0;
  const previewCache = options?.previewCache ?? new PreviewCache();

  const initial = loadConfigFile(settingsFile);
  config = { ...initial.config };
  let settingsIssues = initial.issues;

  function safeGetTheme(ctx: ExtensionContext | undefined): PreviewTheme | undefined {
    if (!ctx) return undefined;
    try {
      return ctx.ui.theme as PreviewTheme;
    } catch {
      return undefined;
    }
  }

  function readExpanded(ctx: ExtensionContext | undefined = latestCtx): boolean | undefined {
    if (!ctx) return undefined;
    try {
      return ctx.ui.getToolsExpanded();
    } catch {
      return undefined;
    }
  }

  function scheduleRefresh(myGeneration: number): void {
    if (refreshQueued) return;
    refreshQueued = true;
    queueMicrotask(() => {
      if (myGeneration !== generation) return;
      refreshQueued = false;
      const tui = tuiRef;
      if (!tui) return;
      tui.invalidate();
      tui.requestRender();
    });
  }

  function checkExpandedChange(sourceGeneration: number = generation): void {
    const next = readExpanded();
    if (next === undefined || next === trackedExpanded) return;
    trackedExpanded = next;
    scheduleRefresh(sourceGeneration);
  }

  function forceRefreshTui(): void {
    const tui = tuiRef;
    if (!tui) return;
    try {
      tui.invalidate();
      tui.requestRender();
    } catch {
      // The TUI may already be torn down; the state update still applies.
    }
  }

  pi.registerMarkdownTransformer(
    (markdown, context) => {
      if (context.messageType !== "assistant-thinking") return markdown;
      const expanded = readExpanded() ?? trackedExpanded;
      return renderThinkingPreview(
        markdown,
        context.availableWidth,
        context.isStreaming,
        config,
        {
          theme: safeGetTheme(latestCtx),
          expanded,
          cache: previewCache,
        },
      );
    },
    { messageTypes: ["assistant-thinking"] },
  );

  pi.on("session_start", (_event, ctx) => {
    generation += 1;
    const myGeneration = generation;
    refreshQueued = false;
    latestCtx = ctx;
    const loaded = loadConfigFile(settingsFile);
    config = { ...loaded.config };
    settingsIssues = loaded.issues;
    previewCache.clear();
    trackedExpanded = readExpanded(ctx) ?? false;

    if (settingsIssues.length > 0 && ctx.mode === "tui") {
      try {
        ctx.ui.notify(`pi-collapse-thinking settings: ${settingsIssues.join("; ")}`, "warning");
      } catch {
        // Notification is best-effort; rendering must still work.
      }
    }

    if (ctx.mode !== "tui") {
      tuiRef = undefined;
      return;
    }

    ctx.ui.setWidget(
      WIDGET_KEY,
      (tui) => {
        const zeroHeight: Component = {
          render: () => [],
          invalidate() {},
        };
        if (myGeneration !== generation) return zeroHeight;
        tuiRef = tui;
        return {
          render: () => {
            if (myGeneration === generation) checkExpandedChange(myGeneration);
            return [];
          },
          invalidate() {},
          dispose() {
            if (myGeneration === generation && tuiRef === tui) tuiRef = undefined;
          },
        };
      },
      { placement: "belowEditor" },
    );

    // Markdown caches may have been rendered before session_start or before
    // this handler ran; force a refresh so stale config/expansion output is gone.
    forceRefreshTui();
  });

  pi.on("turn_end", () => {
    checkExpandedChange();
  });

  pi.on("agent_end", () => {
    checkExpandedChange();
  });

  function readHiddenThinkingBlock(): boolean {
    try {
      const settings = typeof pi.getSettings === "function" ? pi.getSettings() : undefined;
      return settings?.hideThinkingBlock === true;
    } catch {
      return false;
    }
  }

  function formatConfig(cfg: CollapseThinkingConfig): string {
    return `enabled=${cfg.enabled} previewRows=${cfg.previewRows} thresholdRows=${cfg.thresholdRows} side=${cfg.side}`;
  }

  function parseStrictInteger(token: string | undefined): number | undefined {
    if (token === undefined || !/^\d+$/.test(token)) return undefined;
    const value = Number(token);
    return Number.isInteger(value) ? value : undefined;
  }

  function usageError(ctx: ExtensionCommandContext): void {
    ctx.ui.notify(USAGE, "error");
  }

  pi.registerCommand("collapse-thinking", {
    description: "Configure thinking trace previews (status|on|off|rows N|threshold N|side head|tail)",
    handler: async (args, ctx) => {
      const trimmed = args.trim();
      const tokens = trimmed === "" ? [] : trimmed.split(/\s+/);

      if (tokens.length === 0 || (tokens.length === 1 && tokens[0] === "status")) {
        const expanded = readExpanded(ctx) ?? false;
        const hidden = readHiddenThinkingBlock();
        ctx.ui.notify(
          `pi-collapse-thinking: ${formatConfig(config)} expanded=${expanded} hideThinkingBlock=${hidden}`,
          "info",
        );
        return;
      }

      let next: CollapseThinkingConfig | undefined;
      if (tokens.length === 1 && (tokens[0] === "on" || tokens[0] === "off")) {
        next = { ...config, enabled: tokens[0] === "on" };
      } else if (tokens.length === 2 && tokens[0] === "rows") {
        const value = parseStrictInteger(tokens[1]);
        if (value === undefined || value < 1 || value > 50) {
          usageError(ctx);
          return;
        }
        next = { ...config, previewRows: value };
      } else if (tokens.length === 2 && tokens[0] === "threshold") {
        const value = parseStrictInteger(tokens[1]);
        if (value === undefined || value > 50) {
          usageError(ctx);
          return;
        }
        next = { ...config, thresholdRows: value };
      } else if (tokens.length === 2 && tokens[0] === "side") {
        if (tokens[1] !== "head" && tokens[1] !== "tail") {
          usageError(ctx);
          return;
        }
        next = { ...config, side: tokens[1] };
      } else {
        usageError(ctx);
        return;
      }

      config = next;
      previewCache.clear();

      let saved = true;
      try {
        saveConfigFile(settingsFile, config);
      } catch (error: unknown) {
        saved = false;
        const reason = error instanceof Error ? error.message : String(error);
        ctx.ui.notify(
          `pi-collapse-thinking: could not save settings to ${settingsFile}: ${reason}`,
          "warning",
        );
      }

      if (ctx.mode === "tui") {
        latestCtx = ctx;
        trackedExpanded = readExpanded(ctx) ?? trackedExpanded;
        forceRefreshTui();
      }

      if (saved) {
        ctx.ui.notify(`pi-collapse-thinking: ${formatConfig(config)}`, "info");
      }
    },
  });
}
