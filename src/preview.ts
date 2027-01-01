import { wrapTextWithAnsi } from "@earendil-works/pi-tui";

export interface PreviewConfig {
  enabled: boolean;
  previewRows: number;
  thresholdRows: number;
  side: "tail" | "head";
}

export interface PreviewTheme {
  fg(token: string, text: string): string;
  name?: string;
  sourcePath?: string;
}

export interface PreviewCacheStats {
  hits: number;
  misses: number;
  size: number;
}

export interface PreviewEnvironment {
  theme?: PreviewTheme;
  expanded: boolean;
  cache?: PreviewCache;
}

interface PreviewCacheEntry {
  key: string;
  source: string;
  output: string;
}

export class PreviewCache {
  private readonly maxEntries: number;
  private entries: PreviewCacheEntry[] = [];
  private hits = 0;
  private misses = 0;

  constructor(maxEntries = 32) {
    const normalized = Number.isFinite(maxEntries) ? Math.floor(maxEntries) : 32;
    this.maxEntries = Math.max(1, normalized);
  }

  clear(): void {
    this.entries = [];
    this.hits = 0;
    this.misses = 0;
  }

  stats(): PreviewCacheStats {
    return { hits: this.hits, misses: this.misses, size: this.entries.length };
  }

  lookup(key: string, source: string): string | undefined {
    const index = this.findEntry(key, source);
    if (index === -1) {
      this.misses += 1;
      return undefined;
    }

    const entry = this.entries[index];
    if (!entry) {
      this.misses += 1;
      return undefined;
    }

    this.hits += 1;
    this.entries.splice(index, 1);
    this.entries.unshift(entry);
    return entry.output;
  }

  store(key: string, source: string, output: string): void {
    const existing = this.findEntry(key, source);
    if (existing !== -1) {
      this.entries.splice(existing, 1);
    }

    this.entries.unshift({ key, source, output });
    if (this.entries.length > this.maxEntries) {
      this.entries.length = this.maxEntries;
    }
  }

  private findEntry(key: string, source: string): number {
    for (let i = 0; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (
        entry !== undefined &&
        entry.key === key &&
        entry.source.length === source.length &&
        entry.source === source
      ) {
        return i;
      }
    }
    return -1;
  }
}

interface OpenFence {
  char: "`" | "~";
  length: number;
  line: string;
}

export function renderThinkingPreview(
  markdown: string,
  availableWidth: number,
  isStreaming: boolean,
  config: PreviewConfig,
  env: PreviewEnvironment,
): string {
  if (!config.enabled || env.expanded === true || markdown.trim() === "") {
    return markdown;
  }

  const width = Math.max(1, Math.floor(availableWidth));
  const cache = env.cache;

  if (!cache) {
    return computePreview(markdown, width, isStreaming, config, env.theme);
  }

  const widthBucket = Math.floor(width / 16);
  const configKey = JSON.stringify({
    enabled: config.enabled,
    previewRows: config.previewRows,
    thresholdRows: config.thresholdRows,
    side: config.side,
  });
  const themeKey = themeFingerprint(env.theme);
  const key = `${widthBucket}\u0000${configKey}\u0000${isStreaming ? "1" : "0"}\u0000${themeKey}\u0000${markdown.length}`;

  const cached = cache.lookup(key, markdown);
  if (cached !== undefined) {
    return cached;
  }

  const output = computePreview(markdown, width, isStreaming, config, env.theme);
  cache.store(key, markdown, output);
  return output;
}

function computePreview(
  markdown: string,
  width: number,
  isStreaming: boolean,
  config: PreviewConfig,
  theme: PreviewTheme | undefined,
): string {
  const source = markdown.replace(/\r\n?/g, "\n");
  const lines = source.split("\n");
  const lineRows = lines.map((line) => {
    const wrapped = wrapTextWithAnsi(line, width);
    return Math.max(1, wrapped.length);
  });
  const totalRows = lineRows.reduce((sum, rows) => sum + rows, 0);

  if (totalRows <= config.previewRows + config.thresholdRows) {
    return markdown;
  }

  let hiddenSourceLines = 0;
  let previewLines: string[];

  if (config.side === "head") {
    let endIndex = 0;
    let selectedRows = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const rows = lineRows[i] ?? 1;
      if (i === 0) {
        selectedRows = rows;
        endIndex = 1;
        continue;
      }
      if (selectedRows + rows > config.previewRows) break;
      selectedRows += rows;
      endIndex = i + 1;
    }

    hiddenSourceLines = lines.length - endIndex;
    if (hiddenSourceLines <= 0) {
      return markdown;
    }

    const selectedLines = lines.slice(0, endIndex);
    previewLines = [...selectedLines];
    const openAtEnd = scanFenceLines(selectedLines, undefined);
    if (openAtEnd) {
      previewLines.push(openAtEnd.char.repeat(openAtEnd.length));
    }
  } else {
    let startIndex = lines.length - 1;
    let selectedRows = lineRows[lines.length - 1] ?? 1;
    for (let i = lines.length - 2; i >= 0; i -= 1) {
      const rows = lineRows[i] ?? 1;
      if (selectedRows + rows > config.previewRows) break;
      selectedRows += rows;
      startIndex = i;
    }

    hiddenSourceLines = startIndex;
    if (hiddenSourceLines <= 0) {
      return markdown;
    }

    const selectedLines = lines.slice(startIndex);
    const openBefore = scanFenceLines(lines.slice(0, startIndex), undefined);
    previewLines = [];
    if (openBefore) {
      previewLines.push(openBefore.line);
    }
    previewLines.push(...selectedLines);
    const openAtEnd = scanFenceLines(selectedLines, openBefore);
    if (openAtEnd) {
      previewLines.push(openAtEnd.char.repeat(openAtEnd.length));
    }
  }

  const hintText = isStreaming ? "… ctrl+o" : `… ${hiddenSourceLines} earlier, ctrl+o`;
  const hint = styleHint(theme, hintText);
  return `${previewLines.join("\n")}\n\n${hint}`;
}

function themeFingerprint(theme: PreviewTheme | undefined): string {
  if (!theme) {
    return "none";
  }

  let name = "";
  let sourcePath = "";
  let dim = "none";
  try {
    name = theme.name ?? "";
  } catch {
    name = "";
  }
  try {
    sourcePath = theme.sourcePath ?? "";
  } catch {
    sourcePath = "";
  }
  try {
    const sentinel = theme.fg("dim", "x");
    dim = typeof sentinel === "string" ? sentinel : "none";
  } catch {
    dim = "none";
  }

  return `theme:${JSON.stringify([name, sourcePath, dim])}`;
}

function styleHint(theme: PreviewTheme | undefined, hintText: string): string {
  if (!theme) {
    return hintText;
  }
  try {
    const styled = theme.fg("dim", hintText);
    if (typeof styled === "string") {
      return styled;
    }
  } catch {
    // Fall back to plain text when the theme is not available.
  }
  return hintText;
}

function matchOpeningFence(line: string): OpenFence | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) {
    return undefined;
  }
  const fence = match[1];
  if (!fence) {
    return undefined;
  }
  const char = fence[0];
  if (char !== "`" && char !== "~") {
    return undefined;
  }
  if (char === "`" && (match[2] ?? "").includes("`")) {
    return undefined;
  }
  return { char, length: fence.length, line };
}

function isClosingFence(line: string, fence: OpenFence): boolean {
  let index = 0;
  while (index < 3 && index < line.length && line[index] === " ") {
    index += 1;
  }

  let run = 0;
  while (index + run < line.length && line[index + run] === fence.char) {
    run += 1;
  }
  if (run < fence.length) {
    return false;
  }

  let rest = index + run;
  while (rest < line.length) {
    const ch = line[rest];
    if (ch !== " " && ch !== "\t") {
      return false;
    }
    rest += 1;
  }
  return true;
}

function scanFenceLines(
  lines: string[],
  initial: OpenFence | undefined,
): OpenFence | undefined {
  let open = initial;
  for (const line of lines) {
    if (open) {
      if (isClosingFence(line, open)) {
        open = undefined;
      }
    } else {
      const opened = matchOpeningFence(line);
      if (opened) {
        open = opened;
      }
    }
  }
  return open;
}
