import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface CollapseThinkingConfig {
  enabled: boolean;
  previewRows: number;
  thresholdRows: number;
  side: "tail" | "head";
}

export const DEFAULT_CONFIG: CollapseThinkingConfig = {
  enabled: true,
  previewRows: 5,
  thresholdRows: 2,
  side: "tail",
};

export function settingsPath(agentDir: string): string {
  return join(agentDir, "pi-collapse-thinking", "settings.json");
}

export function parseConfig(raw: unknown): { config: CollapseThinkingConfig; issues: string[] } {
  const config: CollapseThinkingConfig = { ...DEFAULT_CONFIG };
  const issues: string[] = [];

  if (raw === undefined) return { config, issues };
  if (!isPlainObject(raw)) {
    issues.push("settings must be a JSON object");
    return { config, issues };
  }

  const enabled = raw["enabled"];
  if (enabled !== undefined) {
    if (typeof enabled === "boolean") config.enabled = enabled;
    else issues.push("enabled must be a boolean");
  }

  const previewRows = raw["previewRows"];
  if (previewRows !== undefined) {
    if (isIntegerInRange(previewRows, 1, 50)) config.previewRows = previewRows;
    else issues.push("previewRows must be an integer from 1 to 50");
  }

  const thresholdRows = raw["thresholdRows"];
  if (thresholdRows !== undefined) {
    if (isIntegerInRange(thresholdRows, 0, 50)) config.thresholdRows = thresholdRows;
    else issues.push("thresholdRows must be an integer from 0 to 50");
  }

  const side = raw["side"];
  if (side !== undefined) {
    if (side === "tail" || side === "head") config.side = side;
    else issues.push('side must be "tail" or "head"');
  }

  return { config, issues };
}

export function loadConfigFile(path: string): {
  config: CollapseThinkingConfig;
  issues: string[];
  exists: boolean;
} {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error: unknown) {
    if (hasErrorCode(error, "ENOENT")) {
      return { config: { ...DEFAULT_CONFIG }, issues: [], exists: false };
    }
    return {
      config: { ...DEFAULT_CONFIG },
      issues: [`Could not read or parse ${path}; using defaults`],
      exists: true,
    };
  }

  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as unknown;
    const parsed = parseConfig(raw);
    return { config: parsed.config, issues: parsed.issues, exists: true };
  } catch {
    return {
      config: { ...DEFAULT_CONFIG },
      issues: [`Could not read or parse ${path}; using defaults`],
      exists: true,
    };
  }
}

export function saveConfigFile(path: string, config: CollapseThinkingConfig): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === code;
}
