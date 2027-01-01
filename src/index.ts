import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import {
  PreviewCache,
  renderThinkingPreview,
  type PreviewTheme,
} from "./preview.ts";

const WIDGET_KEY = "pi-collapse-thinking.expansion-probe";

export interface ActivateOptions {
  previewCache?: PreviewCache;
}

export default function activate(pi: ExtensionAPI): void {
  activateWithOptions(pi);
}

export function activateWithOptions(pi: ExtensionAPI, options?: ActivateOptions): void {
  let latestCtx: ExtensionContext | undefined;
  let tuiRef: TUI | undefined;
  let trackedExpanded = false;
  let refreshQueued = false;
  let generation = 0;
  const previewCache = options?.previewCache ?? new PreviewCache();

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
        {
          expanded,
          theme: safeGetTheme(latestCtx),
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
    previewCache.clear();
    trackedExpanded = readExpanded(ctx) ?? false;

    if (ctx.mode !== "tui") {
      tuiRef = undefined;
      return;
    }

    ctx.ui.setWidget(
      WIDGET_KEY,
      (tui) => {
        if (myGeneration !== generation) {
          const zeroHeight: Component = {
            render: () => [],
            invalidate() {},
          };
          return zeroHeight;
        }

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
    // this handler ran; force a refresh so stale expansion output is gone.
    forceRefreshTui();
  });

  pi.on("turn_end", () => {
    checkExpandedChange();
  });

  pi.on("agent_end", () => {
    checkExpandedChange();
  });
}
