import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import {
  contractFromManifestPayload,
  readContractBaselineFile,
} from "./contract";
import type {
  BaselineResolutionAttempt,
  ContractBaseline,
  ContractBaselineContext,
  ContractBaselineKind,
  ContractBaselineProvider,
  ContractBaselineResolution,
  ContractBaselineMode,
} from "./types";

/**
 * Signals that an authoritative registry compatibility baseline could not be resolved.
 */
export class RegistryBaselineUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RegistryBaselineUnavailableError";
  }
}

/**
 * Resolves a compatibility baseline from one explicitly configured JSON file.
 */
export class ExplicitContractBaselineProvider implements ContractBaselineProvider {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  readonly kind = "explicit" as const;
  /**
   * Source file path.
   */
  readonly file: string;

  constructor(file: string) {
    this.file = path.resolve(file);
  }

  /**
   * Resolve a compatibility baseline for the supplied plugin context.
   *
   * @param context - Plugin/project compatibility context.
   * @returns Resolved baseline, or null when this provider has no applicable baseline.
   */
  async resolve(
    context: ContractBaselineContext,
  ): Promise<ContractBaseline | null> {
    if (!fs.existsSync(this.file)) {
      throw new Error(
        `Explicit Contract Baseline '${this.file}' does not exist.`,
      );
    }
    const payload = JSON.parse(fs.readFileSync(this.file, "utf8"));
    return materializeContractBaseline(
      contractFromManifestPayload(payload),
      context,
      {
        kind: "explicit",
        description: "Explicit Contract Baseline",
        reference: this.file,
      },
    );
  }
}

/**
 * Resolves a compatibility baseline from the plugin repository working tree.
 */
export class RepositoryContractBaselineProvider implements ContractBaselineProvider {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  readonly kind = "repository" as const;
  /**
   * Repository baseline filename or path.
   */
  readonly fileName: string;

  constructor(fileName = "plugmatica.contract.json") {
    this.fileName = fileName;
  }

  /**
   * Resolve a compatibility baseline for the supplied plugin context.
   *
   * @param context - Plugin/project compatibility context.
   * @returns Resolved baseline, or null when this provider has no applicable baseline.
   */
  async resolve(
    context: ContractBaselineContext,
  ): Promise<ContractBaseline | null> {
    const file = path.isAbsolute(this.fileName)
      ? this.fileName
      : path.resolve(context.projectRoot, this.fileName);
    if (!fs.existsSync(file)) return null;
    return materializeContractBaseline(
      readContractBaselineFile(file),
      context,
      {
        kind: this.kind,
        description: "Repository Contract Baseline",
        reference: file,
      },
    );
  }
}

/**
 * Options for resolving a compatibility baseline from a Git tag.
 */
export type GitTagContractBaselineProviderOptions = {
  /**
   * Git tag containing the baseline.
   */
  tag: string;
  /** Repository-relative baseline path, or a project-root-relative path when projectRoot is nested. */
  baselinePath?: string;
  /**
   * Git executable to invoke; defaults to git.
   */
  git?: string;
};

/**
 * Optional historical convenience provider. It reads a durable Contract
 * Baseline from a Git object without checking out the tag and never
 * participates in Current Extension Contract generation. Missing Git, shallow
 * clones and absent tags resolve to null so normal development remains usable.
 */
export class GitTagContractBaselineProvider implements ContractBaselineProvider {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  readonly kind = "git" as const;
  /**
   * Git-tag baseline resolution options.
   */
  readonly options: GitTagContractBaselineProviderOptions;

  constructor(options: GitTagContractBaselineProviderOptions) {
    const tag = options.tag.trim();
    if (!tag || /[\r\n\0]/.test(tag))
      throw new Error(
        "Git Contract Baseline tag must be a non-empty single-line value.",
      );
    this.options = { ...options, tag };
  }

  /**
   * Resolve a compatibility baseline for the supplied plugin context.
   *
   * @param context - Plugin/project compatibility context.
   * @returns Resolved baseline, or null when this provider has no applicable baseline.
   */
  async resolve(
    context: ContractBaselineContext,
  ): Promise<ContractBaseline | null> {
    const git = this.options.git ?? "git";
    const rootResult = spawnSync(git, ["rev-parse", "--show-toplevel"], {
      cwd: context.projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (rootResult.status !== 0 || !rootResult.stdout.trim()) return null;

    // Git and Node can spell the same directory differently (for example,
    // macOS /var versus /private/var or Windows short directory names).
    const repositoryRoot = fs.realpathSync.native(rootResult.stdout.trim());
    const configured = this.options.baselinePath ?? "plugmatica.contract.json";
    const absolute = path.isAbsolute(configured);
    const baselineFile = absolute
      ? path.resolve(configured)
      : path.resolve(fs.realpathSync.native(context.projectRoot), configured);
    let relativeBaseline = path.relative(repositoryRoot, baselineFile);
    if (absolute && isOutsideRepository(relativeBaseline)) {
      // An absolute path may use another alias for the repository. Resolve
      // existing parent directories, not the historical Git object's filename.
      relativeBaseline = path.relative(
        repositoryRoot,
        path.join(
          realPathWithMissingParents(path.dirname(baselineFile)),
          path.basename(baselineFile),
        ),
      );
    }
    if (!relativeBaseline || isOutsideRepository(relativeBaseline)) {
      throw new Error(
        `Git Contract Baseline '${baselineFile}' is outside repository '${repositoryRoot}'.`,
      );
    }

    const reference = `${this.options.tag}:${relativeBaseline.replaceAll(path.sep, "/")}`;
    const show = spawnSync(git, ["show", reference], {
      cwd: repositoryRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 8 * 1024 * 1024,
    });
    if (show.status !== 0 || !show.stdout.trim()) return null;

    return materializeContractBaseline(
      contractFromManifestPayload(JSON.parse(show.stdout)),
      context,
      {
        kind: "git",
        description: "Git tag Contract Baseline",
        reference: `git:${reference}`,
        mismatchLabel: "Git Contract Baseline",
      },
    );
  }
}

function isOutsideRepository(relative: string): boolean {
  return (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  );
}

// A path in a historical Git tree need not exist in the current working tree.
// Retain missing path components while canonicalizing the existing ancestor.
function realPathWithMissingParents(directory: string): string {
  try {
    return fs.realpathSync.native(directory);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const parent = path.dirname(directory);
    if ((code !== "ENOENT" && code !== "ENOTDIR") || parent === directory)
      throw error;
    return path.join(
      realPathWithMissingParents(parent),
      path.basename(directory),
    );
  }
}

/**
 * Resolves a compatibility baseline from one of the installed plugin manifest candidates.
 */
export class InstalledPluginContractBaselineProvider implements ContractBaselineProvider {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  readonly kind = "installed" as const;
  /**
   * Installed plugin manifest/package candidates searched in order.
   */
  readonly candidates: readonly string[];

  constructor(candidates: string | readonly string[]) {
    this.candidates = (
      typeof candidates === "string" ? [candidates] : candidates
    ).map((item) => path.resolve(item));
  }

  /**
   * Resolve a compatibility baseline for the supplied plugin context.
   *
   * @param context - Plugin/project compatibility context.
   * @returns Resolved baseline, or null when this provider has no applicable baseline.
   */
  async resolve(
    context: ContractBaselineContext,
  ): Promise<ContractBaseline | null> {
    for (const candidate of this.candidates) {
      const file = resolveInstalledManifest(candidate);
      if (!file || !fs.existsSync(file)) continue;
      const payload = JSON.parse(fs.readFileSync(file, "utf8"));
      const parsed = contractFromManifestPayload(payload);
      if (parsed.pluginId && parsed.pluginId !== context.pluginId) continue;
      return materializeContractBaseline(parsed, context, {
        kind: "installed",
        description: "Installed plugin manifest",
        reference: file,
      });
    }
    return null;
  }
}

/**
 * Options for registry-backed compatibility baseline resolution.
 */
export type RegistryContractBaselineProviderOptions = {
  /** URL or URL template. `{pluginId}` and `{version}` are URL-encoded. */
  endpoint: string | ((context: ContractBaselineContext) => string);
  /**
   * Directory used for registry response caching.
   */
  cacheDir?: string;
  /**
   * Fresh-cache lifetime in milliseconds.
   */
  cacheTtlMs?: number;
  /**
   * Fetch implementation used for registry HTTP requests.
   *
   * @param input - Input used to create an extension target reference.
   * @param init - Optional fetch request initialization.
   * @returns Fetch response promise.
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Additional HTTP headers sent to the registry.
   */
  headers?: Record<string, string>;
  /**
   * Human-readable destination registry name.
   */
  registryName?: string;
  /** Bound registry latency so development can continue with installed/no baseline. */
  timeoutMs?: number;
};

/**
 * Resolves the authoritative published compatibility baseline from a destination registry with bounded caching.
 */
export class RegistryContractBaselineProvider implements ContractBaselineProvider {
  /**
   * Stable discriminator describing the record/provider kind.
   */
  readonly kind = "registry" as const;
  /**
   * Registry baseline resolution, cache, and timeout options.
   */
  readonly options: RegistryContractBaselineProviderOptions;

  constructor(options: RegistryContractBaselineProviderOptions) {
    this.options = options;
  }

  /**
   * Resolve a compatibility baseline for the supplied plugin context.
   *
   * @param context - Plugin/project compatibility context.
   * @returns Resolved baseline, or null when this provider has no applicable baseline.
   */
  async resolve(
    context: ContractBaselineContext,
  ): Promise<ContractBaseline | null> {
    const endpoint = resolveRegistryEndpoint(this.options.endpoint, context);
    const cacheFile = this.options.cacheDir
      ? registryCacheFile(this.options.cacheDir, context.pluginId, endpoint)
      : null;
    const cached = cacheFile ? readRegistryCache(cacheFile) : null;
    const ttl = this.options.cacheTtlMs ?? 15 * 60 * 1000;

    if (context.offline) {
      if (context.mode === "publish") {
        throw new RegistryBaselineUnavailableError(
          "Publish validation requires the authoritative destination registry and cannot run in offline mode.",
        );
      }
      if (!cached) return null;
      return registryBaselineFromPayload(cached.payload, context, endpoint, {
        cache: "offline",
        registryName: this.options.registryName,
      });
    }

    if (
      context.mode === "development" &&
      cached &&
      Date.now() - cached.cachedAt <= ttl
    ) {
      return registryBaselineFromPayload(cached.payload, context, endpoint, {
        cache: "fresh",
        registryName: this.options.registryName,
      });
    }

    const fetcher = this.options.fetch ?? globalThis.fetch;
    if (!fetcher) {
      if (cached) {
        return registryBaselineFromPayload(cached.payload, context, endpoint, {
          cache: "stale-fallback",
          registryName: this.options.registryName,
        });
      }
      throw new RegistryBaselineUnavailableError(
        "No fetch implementation is available for registry baseline resolution.",
      );
    }

    const timeoutMs =
      this.options.timeoutMs ??
      (context.mode === "development" ? 3_000 : 15_000);
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timeoutError = new Error(
      `Registry Contract Baseline request exceeded ${timeoutMs}ms.`,
    );
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        controller.abort(timeoutError);
        reject(timeoutError);
      }, timeoutMs);
    });

    try {
      const response = await Promise.race([
        fetcher(endpoint, {
          headers: this.options.headers,
          signal: controller.signal,
        }),
        timeoutPromise,
      ]);
      if (response.status === 404 || response.status === 204) return null;
      if (!response.ok) {
        throw new Error(
          `Registry returned HTTP ${response.status} ${response.statusText}`,
        );
      }
      const payload = await response.json();
      if (cacheFile) writeRegistryCache(cacheFile, payload);
      return registryBaselineFromPayload(payload, context, endpoint, {
        registryName: this.options.registryName,
      });
    } catch (error) {
      if (context.mode === "development" && cached) {
        return registryBaselineFromPayload(cached.payload, context, endpoint, {
          cache: "stale-fallback",
          registryName: this.options.registryName,
        });
      }
      throw new RegistryBaselineUnavailableError(
        `Registry Contract Baseline is unavailable from '${endpoint}'.`,
        { cause: error },
      );
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }
}

/**
 * Resolve the effective compatibility baseline using the configured providers and development/publish policy.
 *
 * @param options - Options controlling the operation.
 * @returns Selected baseline and provider-attempt history.
 */
export async function resolveContractBaseline(options: {
  context: ContractBaselineContext;
  providers: readonly ContractBaselineProvider[];
}): Promise<ContractBaselineResolution> {
  const { context } = options;
  const byKind = new Map<ContractBaselineKind, ContractBaselineProvider>();
  for (const provider of options.providers) byKind.set(provider.kind, provider);

  if (context.mode === "publish") {
    const registry = byKind.get("registry");
    if (registry) {
      const attempts: BaselineResolutionAttempt[] = [];
      try {
        const baseline = await registry.resolve(context);
        if (baseline) {
          attempts.push({
            kind: "registry",
            status: "selected",
            message:
              "Selected the destination's published contract as authoritative publish history.",
          });
          markPublishSkipped(byKind, attempts, "registry");
          return { baseline, attempts, mode: context.mode };
        }
        attempts.push({
          kind: "registry",
          status: "not-found",
          message:
            "The destination has no previously published contract for this plugin.",
        });
        markPublishSkipped(byKind, attempts, "registry");
        return { baseline: null, attempts, mode: context.mode };
      } catch (error) {
        throw new RegistryBaselineUnavailableError(
          "Publish compatibility cannot fall back to repository or installed history because the destination registry is authoritative.",
          { cause: error },
        );
      }
    }

    const explicit = byKind.get("explicit");
    if (explicit) {
      const baseline = await explicit.resolve(context);
      return {
        baseline,
        mode: context.mode,
        attempts: [
          {
            kind: "explicit",
            status: baseline ? "selected" : "not-found",
            message: baseline
              ? "Selected the explicitly supplied publish baseline because no destination registry provider was configured."
              : "The explicit publish baseline did not resolve.",
          },
        ],
      };
    }

    return { baseline: null, attempts: [], mode: context.mode };
  }

  const attempts: BaselineResolutionAttempt[] = [];
  const precedence: readonly ContractBaselineKind[] = [
    "explicit",
    "git",
    "repository",
    "registry",
    "installed",
  ];

  for (const kind of precedence) {
    const provider = byKind.get(kind);
    if (!provider) continue;
    try {
      const baseline = await provider.resolve(context);
      if (!baseline) {
        attempts.push({
          kind,
          status: "not-found",
          message: `${baselineLabel(kind)} was not available.`,
        });
        continue;
      }
      attempts.push({
        kind,
        status: "selected",
        message: `Selected ${baselineLabel(kind)} by development precedence.`,
      });
      for (const remaining of precedence.slice(precedence.indexOf(kind) + 1)) {
        if (byKind.has(remaining)) {
          attempts.push({
            kind: remaining,
            status: "skipped",
            message: `Skipped because ${baselineLabel(kind)} has higher development precedence.`,
          });
        }
      }
      return { baseline, attempts, mode: context.mode };
    } catch (error) {
      if (kind === "registry") {
        attempts.push({
          kind,
          status: "unavailable",
          message: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      throw error;
    }
  }

  return { baseline: null, attempts, mode: context.mode };
}

/** The five baseline providers have different selection and trust policies, but
 * resolved data and provenance must be projected by exactly one private owner.
 * Timestamp visibility is source-specific; never copy an untrusted field from
 * a Git/repository baseline or surface installed metadata as publication proof. */
function materializeContractBaseline(
  parsed: ReturnType<typeof contractFromManifestPayload>,
  context: ContractBaselineContext,
  source: {
    kind: ContractBaselineKind;
    description: string;
    reference: string;
    mismatchLabel?: string;
    registryName?: string;
    cache?: "fresh" | "stale-fallback" | "offline";
  },
): ContractBaseline {
  const pluginId = parsed.pluginId ?? context.pluginId;
  if (pluginId !== context.pluginId) {
    throw new Error(
      source.kind === "registry"
        ? `Registry baseline pluginId '${pluginId}' does not match '${context.pluginId}'.`
        : `${source.mismatchLabel ?? source.description} pluginId '${pluginId}' does not match current plugin '${context.pluginId}'.`,
    );
  }
  const publishedAt =
    source.kind === "explicit" || source.kind === "registry"
      ? parsed.publishedAt
      : undefined;
  const installedAt =
    source.kind === "explicit" || source.kind === "installed"
      ? parsed.installedAt
      : undefined;
  return {
    pluginId,
    ...(parsed.pluginVersion ? { pluginVersion: parsed.pluginVersion } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(installedAt ? { installedAt } : {}),
    contract: parsed.contract,
    ...(parsed.diagnostics ? { diagnostics: parsed.diagnostics } : {}),
    provenance: {
      kind: source.kind,
      description: source.description,
      reference: source.reference,
      ...(parsed.pluginVersion ? { pluginVersion: parsed.pluginVersion } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(installedAt ? { installedAt } : {}),
      ...(source.registryName ? { registry: source.registryName } : {}),
      ...(source.cache ? { cache: source.cache } : {}),
    },
  };
}

function registryBaselineFromPayload(
  payload: unknown,
  context: ContractBaselineContext,
  endpoint: string,
  options: {
    cache?: "fresh" | "stale-fallback" | "offline";
    registryName?: string;
  },
): ContractBaseline {
  return materializeContractBaseline(
    contractFromManifestPayload(payload),
    context,
    {
      kind: "registry",
      description: "Published Contract Baseline",
      reference: endpoint,
      registryName: options.registryName,
      cache: options.cache,
    },
  );
}

function resolveInstalledManifest(candidate: string): string | null {
  if (!fs.existsSync(candidate)) return null;
  const stat = fs.statSync(candidate);
  if (stat.isFile()) return candidate;
  for (const name of ["manifest.json", "manifest.source.json", "plugin.json"]) {
    const file = path.join(candidate, name);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

function resolveRegistryEndpoint(
  endpoint: RegistryContractBaselineProviderOptions["endpoint"],
  context: ContractBaselineContext,
): string {
  if (typeof endpoint === "function") return endpoint(context);
  return endpoint
    .replaceAll("{pluginId}", encodeURIComponent(context.pluginId))
    .replaceAll("{version}", encodeURIComponent(context.pluginVersion ?? ""));
}

function registryCacheFile(
  cacheDir: string,
  pluginId: string,
  endpoint: string,
): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${pluginId}\n${endpoint}`)
    .digest("hex")
    .slice(0, 20);
  return path.resolve(cacheDir, `${safeFilePart(pluginId)}-${hash}.json`);
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "_");
}

function readRegistryCache(
  file: string,
): { cachedAt: number; payload: unknown } | null {
  if (!fs.existsSync(file)) return null;
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8")) as Record<
      string,
      unknown
    >;
    if (typeof value.cachedAt !== "number" || !("payload" in value))
      return null;
    return { cachedAt: value.cachedAt, payload: value.payload };
  } catch {
    return null;
  }
}

function writeRegistryCache(file: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `${JSON.stringify({ cachedAt: Date.now(), payload }, null, 2)}\n`,
  );
}

function baselineLabel(kind: ContractBaselineKind): string {
  switch (kind) {
    case "explicit":
      return "Explicit Contract Baseline";
    case "repository":
      return "Repository Contract Baseline";
    case "git":
      return "Git tag Contract Baseline";
    case "registry":
      return "Published Contract Baseline";
    case "installed":
      return "installed-plugin Contract Baseline";
  }
}

function markPublishSkipped(
  providers: Map<ContractBaselineKind, ContractBaselineProvider>,
  attempts: BaselineResolutionAttempt[],
  selected: ContractBaselineKind,
): void {
  for (const kind of ["explicit", "git", "repository", "installed"] as const) {
    if (providers.has(kind)) {
      attempts.push({
        kind,
        status: "skipped",
        message: `Skipped during publish validation because ${baselineLabel(selected)} is authoritative.`,
      });
    }
  }
}
