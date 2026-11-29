import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { installPluginPackage } from "./lifecycle";

const DEFAULT_PROJECT = "plugmatica-plugin-dev";
const DEFAULT_RUNTIME_PORT = "5150";
const DEFAULT_SHELL_PORT = "8081";
const DEFAULT_KEYCLOAK_PORT = "8080";
const DEFAULT_USERNAME = "plugmatica-admin";
const DEFAULT_PASSWORD = "plugmatica-dev-admin";

/** Options shared by the source-less Plugmatica plugin development target commands. */
export type PluginDevTargetOptions = {
  /** Docker Compose project name. Defaults to `plugmatica-plugin-dev`. */
  project?: string;
};

/** Options for installing a packaged plugin into the source-less Docker development target. */
export type PluginDevTargetInstallOptions = PluginDevTargetOptions & {
  /** Assembled plugin package root. Defaults to `dist/plugin`. */
  packageRoot?: string;
  /** Development Runtime API base URL. Defaults to the configured loopback port. */
  runtimeUrl?: string;
  /** Development Keycloak base URL. Defaults to the configured loopback port. */
  keycloakUrl?: string;
  /** Development administrator username. */
  username?: string;
  /** Development administrator password. */
  password?: string;
};

/** Public endpoints exposed by the source-less local development target. */
export type PluginDevTargetEndpoints = {
  shell: string;
  runtimeApi: string;
  keycloak: string;
  mailpit: string;
};

/** Resolve the Compose asset packaged with `@plugmatica/plugin-build`. */
export function pluginDevTargetComposePath(): string {
  return fileURLToPath(new URL("../dev-target/compose.yaml", import.meta.url));
}

/** Return the local endpoints selected for the development target. */
export function pluginDevTargetEndpoints(): PluginDevTargetEndpoints {
  const runtimePort =
    process.env.PLUGMATICA_DEV_RUNTIME_API_PORT ?? DEFAULT_RUNTIME_PORT;
  const shellPort = process.env.PLUGMATICA_DEV_SHELL_PORT ?? DEFAULT_SHELL_PORT;
  const keycloakPort =
    process.env.PLUGMATICA_DEV_KEYCLOAK_PORT ?? DEFAULT_KEYCLOAK_PORT;
  const mailpitPort = process.env.PLUGMATICA_DEV_MAILPIT_UI_PORT ?? "8025";
  return {
    shell: `http://localhost:${shellPort}`,
    runtimeApi: `http://localhost:${runtimePort}`,
    keycloak: `http://localhost:${keycloakPort}`,
    mailpit: `http://localhost:${mailpitPort}`,
  };
}

/** Start the published-container Plugmatica plugin development target. */
export async function startPluginDevTarget(
  options: PluginDevTargetOptions = {},
): Promise<PluginDevTargetEndpoints> {
  assertDevTargetAsset();
  runDockerCompose(options, ["up", "-d", "--remove-orphans"]);
  const endpoints = pluginDevTargetEndpoints();
  await waitForHttp(
    `${endpoints.keycloak}/realms/plugmatica/.well-known/openid-configuration`,
    120_000,
  );
  await waitForHttp(
    `${endpoints.runtimeApi}/api/me`,
    120_000,
    new Set([200, 401, 403]),
  );
  return endpoints;
}

/** Stop the local target without deleting its databases. */
export function stopPluginDevTarget(
  options: PluginDevTargetOptions = {},
): void {
  assertDevTargetAsset();
  runDockerCompose(options, ["stop"]);
}

/** Remove target containers and persistent development volumes. */
export function resetPluginDevTarget(
  options: PluginDevTargetOptions = {},
): void {
  assertDevTargetAsset();
  runDockerCompose(options, ["down", "--volumes", "--remove-orphans"]);
}

/** Print Docker Compose service status for the local target. */
export function statusPluginDevTarget(
  options: PluginDevTargetOptions = {},
): void {
  assertDevTargetAsset();
  runDockerCompose(options, ["ps"]);
}

/** Follow or print local target logs. */
export function logsPluginDevTarget(
  options: PluginDevTargetOptions & { service?: string; follow?: boolean } = {},
): void {
  assertDevTargetAsset();
  const args = ["logs"];
  if (options.follow) args.push("--follow");
  if (options.service) args.push(options.service);
  runDockerCompose(options, args);
}

/**
 * Copy an assembled package into the Runtime API container and reconcile it
 * through the authenticated public plugin-administration boundary.
 */
export async function installIntoPluginDevTarget(
  options: PluginDevTargetInstallOptions = {},
): Promise<{
  pluginKey: string;
  version: string;
  container: string;
  reconcile: unknown;
  inventory: unknown;
}> {
  assertDevTargetAsset();
  const packageRoot = path.resolve(
    options.packageRoot ?? path.join(process.cwd(), "dist/plugin"),
  );
  const stagingRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-dev-install-"),
  );
  try {
    // Reuse the canonical package validator/layout implementation instead of
    // maintaining a separate Docker-only validator.
    const staged = installPluginPackage({
      packageRoot,
      bundleRoot: stagingRoot,
    });
    const container = captureDockerCompose(options, [
      "ps",
      "-q",
      "runtime-api",
    ]).trim();
    if (!container) {
      throw new Error(
        "Plugmatica development target is not running. Run `plugmatica dev up` first.",
      );
    }

    const containerRoot = `/app/runtime-plugins/${staged.pluginKey}/${staged.version}`;
    runDocker(["exec", container, "rm", "-rf", containerRoot]);
    runDocker(["exec", container, "mkdir", "-p", containerRoot]);
    runDocker([
      "cp",
      `${staged.installRoot}${path.sep}.`,
      `${container}:${containerRoot}`,
    ]);

    const endpoints = pluginDevTargetEndpoints();
    const runtimeUrl = options.runtimeUrl ?? endpoints.runtimeApi;
    const keycloakUrl = options.keycloakUrl ?? endpoints.keycloak;
    const token = await developmentAccessToken({
      keycloakUrl,
      username: options.username ?? DEFAULT_USERNAME,
      password: options.password ?? DEFAULT_PASSWORD,
    });
    const response = await fetch(`${runtimeUrl}/api/admin/plugins/reconcile`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await responseBody(response);
    if (!response.ok) {
      throw new Error(
        `Runtime plugin reconciliation failed (${response.status}): ${formatBody(body)}`,
      );
    }

    // Reconciliation must make the copied package visible through the same
    // public administration boundary a developer would use to inspect it.
    // This turns `dev install` into an activation/readiness contract rather
    // than a blind docker-copy operation.
    const inventoryResponse = await fetch(`${runtimeUrl}/api/admin/plugins`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const inventory = await responseBody(inventoryResponse);
    if (!inventoryResponse.ok) {
      throw new Error(
        `Runtime plugin inventory failed (${inventoryResponse.status}): ${formatBody(inventory)}`,
      );
    }
    const inventoryItem = Array.isArray(inventory)
      ? inventory.find(
          (item) =>
            isRecord(item) &&
            item.key === staged.pluginKey &&
            item.version === staged.version,
        )
      : undefined;
    if (!isRecord(inventoryItem)) {
      throw new Error(
        `Runtime did not expose ${staged.pluginKey}@${staged.version} after reconciliation.`,
      );
    }
    if (
      inventoryItem.active !== true ||
      inventoryItem.activeVersion !== staged.version
    ) {
      throw new Error(
        `Runtime discovered ${staged.pluginKey}@${staged.version} but did not activate that release.`,
      );
    }

    return {
      pluginKey: staged.pluginKey,
      version: staged.version,
      container,
      reconcile: body,
      inventory,
    };
  } finally {
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
}

function assertDevTargetAsset(): void {
  const compose = pluginDevTargetComposePath();
  if (!fs.existsSync(compose)) {
    throw new Error(
      `Packaged Plugmatica development target is missing: ${compose}`,
    );
  }
}

function composePrefix(options: PluginDevTargetOptions): string[] {
  return [
    "compose",
    "--project-name",
    options.project?.trim() || DEFAULT_PROJECT,
    "--file",
    pluginDevTargetComposePath(),
  ];
}

function runDockerCompose(
  options: PluginDevTargetOptions,
  args: string[],
): void {
  runDocker([...composePrefix(options), ...args]);
}

function captureDockerCompose(
  options: PluginDevTargetOptions,
  args: string[],
): string {
  return captureDocker([...composePrefix(options), ...args]);
}

function runDocker(args: string[]): void {
  const result = spawnSync("docker", args, {
    stdio: "inherit",
    env: process.env,
    shell: false,
  });
  if (result.error) {
    throw new Error(
      `Docker is required for the Plugmatica development target: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new Error(
      `docker ${args.join(" ")} failed with exit code ${String(result.status ?? 1)}.`,
    );
  }
}

function captureDocker(args: string[]): string {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    env: process.env,
    shell: false,
  });
  if (result.error) {
    throw new Error(
      `Docker is required for the Plugmatica development target: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new Error(
      (result.stderr || `docker ${args.join(" ")} failed`).trim(),
    );
  }
  return result.stdout;
}

async function developmentAccessToken(input: {
  keycloakUrl: string;
  username: string;
  password: string;
}): Promise<string> {
  const response = await fetch(
    `${input.keycloakUrl}/realms/plugmatica/protocol/openid-connect/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "plugmatica-web",
        username: input.username,
        password: input.password,
      }),
    },
  );
  const body = await responseBody(response);
  if (
    !response.ok ||
    !isRecord(body) ||
    typeof body.access_token !== "string"
  ) {
    throw new Error(
      `Could not authenticate to the Plugmatica development target (${response.status}): ${formatBody(body)}`,
    );
  }
  return body.access_token;
}

async function waitForHttp(
  url: string,
  timeoutMs: number,
  acceptedStatuses: ReadonlySet<number> = new Set([200]),
): Promise<void> {
  const started = Date.now();
  let lastError = "not reachable";
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { redirect: "manual" });
      if (acceptedStatuses.has(response.status)) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError}`);
}

async function responseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function formatBody(body: unknown): string {
  return typeof body === "string" ? body : JSON.stringify(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
