/**
 * Inspect an assembled plugin package without running plugin code or requiring
 * a Plugmatica source checkout. Optional registry evidence is supplied by the
 * caller; a built bundle must never be mistaken for an activated installation.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  assertBackendManifestProjection,
  projectBackendManifest,
} from "../backend-manifest.mjs";

type JsonObject = Record<string, unknown>;
export type WorkflowInspectionIssue = {
  severity: "error" | "warning";
  /** Which evidence failed: the package can be valid even when the live registry differs. */
  scope: "package" | "registry";
  code: string;
  message: string;
};
export type WorkflowNodePackageInspection = {
  packageRoot: string;
  pluginKey: string;
  version: string;
  packageStatus: "valid" | "invalid";
  registryStatus: "not_checked" | "matched" | "mismatch";
  browserStatus: "not_checked";
  nodes: {
    nodeType: string;
    executor: string;
    contractVersion: number | null;
    contractFingerprint: string | null;
    frontendModule: string | null;
    frontendAssociation: "compiler_metadata" | "convention_only" | "unresolved";
    registryStatus: "not_checked" | "matched" | "missing" | "mismatch";
  }[];
  /** Descriptor-owned event triggers are executable Workflow types, not frontend actions. */
  triggers: {
    nodeType: string;
    event: string;
    contractVersion: number | null;
    contractFingerprint: string | null;
    registryStatus: "not_checked" | "matched" | "missing" | "mismatch";
  }[];
  modules: {
    module: string;
    points: string[];
    compiledExposePresent: boolean;
  }[];
  issues: WorkflowInspectionIssue[];
};

const POINTS = ["catalog", "editor", "presentation"] as const;
const CONTRACT = "plugmatica.workflow.node.host";
const VERSION = "^1.1.0";

function record(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function entries(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(record) : [];
}
function asRegistry(value: unknown): JsonObject[] | null {
  const list = Array.isArray(value)
    ? value
    : record(value)
      ? Array.isArray(value.nodes)
        ? value.nodes
        : Array.isArray(value.nodeTypes)
          ? value.nodeTypes
          : null
      : null;
  // A saved API response is evidence. Do not silently drop malformed elements:
  // filtering them could turn a corrupt snapshot into a claimed match.
  if (
    !list ||
    !list.every(
      (item: unknown) => record(item) && str(item.nodeType).length > 0,
    )
  )
    return null;
  return list as JsonObject[];
}
function toKebab(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

export function inspectWorkflowNodePackage(options: {
  packageRoot: string;
  /** JSON response saved from /api/workflow-node-types?scopeKind=oss&scopeKey=default&locale=en-GB. */
  registryJson?: string;
  /** Require a complete catalog/editor/presentation facet set for each backend action. */
  requireUi?: boolean;
}): WorkflowNodePackageInspection {
  const root = path.resolve(options.packageRoot);
  const issues: WorkflowInspectionIssue[] = [];
  const error = (code: string, message: string) =>
    issues.push({ severity: "error", scope: "package", code, message });
  const registryError = (code: string, message: string) =>
    issues.push({ severity: "error", scope: "registry", code, message });
  const warn = (code: string, message: string) =>
    issues.push({ severity: "warning", scope: "package", code, message });
  const result: WorkflowNodePackageInspection = {
    packageRoot: root,
    pluginKey: "",
    version: "",
    packageStatus: "invalid",
    registryStatus: "not_checked",
    browserStatus: "not_checked",
    nodes: [],
    triggers: [],
    modules: [],
    issues,
  };
  // In particular, do not allow an untrusted manifest entry point to escape
  // the package or traverse symlinked files/directories.
  function asset(relative: string): string | null {
    if (
      !relative ||
      path.isAbsolute(relative) ||
      relative.split(/[\\/]/).some((s) => !s || s === "." || s === "..")
    ) {
      error("unsafe_package_path", `Unsafe package asset path '${relative}'`);
      return null;
    }
    let target = root;
    try {
      if (fs.lstatSync(root).isSymbolicLink())
        throw new Error("package root is a symlink");
      for (const segment of relative.split(/[\\/]/)) {
        target = path.join(target, segment);
        if (fs.lstatSync(target).isSymbolicLink())
          throw new Error("symlink is not allowed");
      }
      if (!fs.statSync(target).isFile()) throw new Error("not a regular file");
      return target;
    } catch (cause) {
      error(
        "package_asset_missing",
        `Invalid or missing '${relative}': ${cause instanceof Error ? cause.message : String(cause)}`,
      );
      return null;
    }
  }
  function json(relative: string): JsonObject | null {
    const location = asset(relative);
    if (!location) return null;
    try {
      const value: unknown = JSON.parse(fs.readFileSync(location, "utf8"));
      if (!record(value)) throw new Error("expected JSON object");
      return value;
    } catch (cause) {
      error(
        "package_json_invalid",
        `${relative}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
      return null;
    }
  }

  const manifest = json("manifest.json");
  if (!manifest) return result;
  result.pluginKey = str(manifest.key);
  result.version = str(manifest.version);
  if (!result.pluginKey || !result.version)
    error(
      "manifest_identity_missing",
      "manifest.json needs a plugin key and version",
    );

  const backend = record(manifest.backend) ? manifest.backend : null;
  const frontend = record(manifest.frontend) ? manifest.frontend : null;
  if (manifest.backend != null && !backend)
    error("backend_facet_invalid", "Packaged backend facet must be an object");
  if (manifest.frontend != null && !frontend)
    error(
      "frontend_facet_invalid",
      "Packaged frontend facet must be an object",
    );
  const descriptor = backend ? json("backend/descriptor.json") : null;
  if (backend) {
    const wasmPath = str(backend.entryPoint);
    const wasm = asset(wasmPath);
    if (wasm) {
      const fd = fs.openSync(wasm, "r");
      try {
        const header = Buffer.alloc(8);
        if (
          fs.readSync(fd, header, 0, 8, 0) !== 8 ||
          header.toString("hex") !== "0061736d01000000"
        ) {
          error(
            "invalid_wasm",
            "backend entry point is not a WebAssembly v1 module",
          );
        }
      } finally {
        fs.closeSync(fd);
      }
    }
  }

  if (
    descriptor?.workflowNodes != null &&
    (!Array.isArray(descriptor.workflowNodes) ||
      descriptor.workflowNodes.some(
        (item: unknown) => !record(item) || !str(item.nodeType),
      ))
  ) {
    error(
      "backend_nodes_invalid",
      "Compiled backend workflowNodes must be an array of node descriptors with nodeType",
    );
  }
  if (
    manifest.workflowNodes != null &&
    (!Array.isArray(manifest.workflowNodes) ||
      manifest.workflowNodes.some(
        (item: unknown) => !record(item) || !str(item.nodeType),
      ))
  ) {
    error(
      "manifest_nodes_invalid",
      "Packaged workflowNodes must be an array of node descriptors with nodeType",
    );
  }
  // Package assembly owns this projection. Checking just the fingerprint and
  // version misses stale executor, schema, Connection and event-trigger data.
  // In particular, triggerable owned events become manifest-only Workflow
  // triggers: they are *not* independently authored backend action descriptors.
  let projectedNodes: JsonObject[] = [];
  if (backend && descriptor) {
    try {
      projectedNodes = projectBackendManifest(
        { key: result.pluginKey },
        descriptor,
      ).workflowNodes;
      assertBackendManifestProjection(manifest, descriptor);
    } catch (cause) {
      error(
        "backend_projection_invalid",
        `Packaged backend projection differs from the compiled descriptor or is invalid: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  } else if (manifest.workflowNodes !== undefined && !backend) {
    error(
      "manifest_nodes_without_backend",
      "Workflow executable nodes require an installed backend facet",
    );
  }
  const declaredNodes = entries(descriptor?.workflowNodes).filter((item) =>
    str(item.nodeType),
  );
  const packagedNodes = entries(manifest.workflowNodes).filter((item) =>
    str(item.nodeType),
  );
  const generatedTriggers = projectedNodes.filter(
    (item) => item.kind === "trigger",
  );
  for (const trigger of generatedTriggers) {
    const event = record(trigger.trigger) ? str(trigger.trigger.event) : "";
    result.triggers.push({
      nodeType: str(trigger.nodeType),
      event,
      contractVersion:
        typeof trigger.contractVersion === "number"
          ? trigger.contractVersion
          : null,
      contractFingerprint: str(trigger.contractFingerprint) || null,
      registryStatus: "not_checked",
    });
  }
  const backendCommands = new Set(
    entries(descriptor?.commands)
      .map((command) => str(command.key))
      .filter(Boolean),
  );
  const byType = new Map(
    packagedNodes.map((item) => [str(item.nodeType), item]),
  );
  const seenTypes = new Set<string>();
  if (
    new Set(packagedNodes.map((item) => str(item.nodeType))).size !==
    packagedNodes.length
  ) {
    error(
      "duplicate_manifest_node",
      "Packaged Workflow action list has duplicate nodeType entries",
    );
  }
  for (const action of declaredNodes) {
    const nodeType = str(action.nodeType);
    if (seenTypes.has(nodeType))
      error("duplicate_backend_node", `Duplicate backend node '${nodeType}'`);
    seenTypes.add(nodeType);
    if (
      !nodeType.startsWith(`${result.pluginKey}:action:`) ||
      action.kind !== "action"
    ) {
      error(
        "foreign_or_invalid_node",
        `Backend action '${nodeType}' is not owned by the package`,
      );
    }
    const packaged = byType.get(nodeType);
    if (
      !packaged ||
      packaged.contractFingerprint !== action.contractFingerprint ||
      packaged.contractVersion !== action.contractVersion
    ) {
      error(
        "stale_backend_projection",
        `Manifest and compiled backend disagree about '${nodeType}'`,
      );
    }
    if (
      !Number.isInteger(action.contractVersion) ||
      Number(action.contractVersion) < 1 ||
      !/^[0-9a-f]{64}$/i.test(str(action.contractFingerprint))
    ) {
      error(
        "invalid_backend_contract",
        `Action '${nodeType}' is missing a valid contract version/fingerprint`,
      );
    }
    const executor = record(action.executor) ? action.executor : {};
    if (
      !str(executor.kind) ||
      (executor.kind === "command" && !str(executor.command))
    ) {
      error(
        "invalid_backend_executor",
        `Action '${nodeType}' is missing an executable command`,
      );
    } else if (
      executor.kind === "command" &&
      !backendCommands.has(str(executor.command))
    ) {
      error(
        "missing_backend_command",
        `Action '${nodeType}' refers to undeclared command '${str(executor.command)}'`,
      );
    }
    result.nodes.push({
      nodeType,
      executor: `${str(executor.kind)}${executor.command ? `:${str(executor.command)}` : ""}`,
      contractVersion:
        typeof action.contractVersion === "number"
          ? action.contractVersion
          : null,
      contractFingerprint: str(action.contractFingerprint) || null,
      frontendModule: null,
      frontendAssociation: "unresolved",
      registryStatus: "not_checked",
    });
  }
  // The canonical projection above checks *every* manifest node, including
  // generated event triggers. Do not reject legitimate trigger types as extra
  // actions or demand editor facets for them.
  if (backend && !declaredNodes.length && !generatedTriggers.length)
    warn(
      "no_backend_workflow_actions",
      "Backend descriptor declares no Workflow action nodes or generated event triggers",
    );

  if (frontend) {
    const exposes = Array.isArray(frontend.exposes)
      ? frontend.exposes.filter((e): e is string => typeof e === "string")
      : [];
    if (
      exposes.length !==
        (Array.isArray(frontend.exposes) ? frontend.exposes.length : 0) ||
      new Set(exposes).size !== exposes.length
    ) {
      error(
        "frontend_exposes_invalid",
        "Frontend exposes must be unique strings",
      );
    }
    const remotePath = str(frontend.entryPoint);
    const remote = asset(remotePath);
    if (remote) {
      const source = fs.readFileSync(remote, "utf8");
      if (source.trim().length < 128)
        error(
          "frontend_placeholder",
          "Remote frontend entry is empty or a placeholder",
        );
      const syntax = spawnSync(process.execPath, ["--check", remote], {
        encoding: "utf8",
      });
      if (syntax.status !== 0)
        error(
          "frontend_invalid_js",
          "Frontend entry is not parseable JavaScript",
        );
    }
    const contributionModules = new Map<string, Map<string, number>>();
    const contributionKeys = new Set<string>();
    const actionTypes = new Set(result.nodes.map((node) => node.nodeType));
    // Compiler-owned contribution metadata links UI facets to the backend
    // action without guessing from an arbitrary Module Federation expose name.
    const nodeContributions = new Map<
      string,
      { module: string; points: Map<string, number> }
    >();
    const moduleOwners = new Map<string, string>();
    if (frontend.extensions != null && !Array.isArray(frontend.extensions)) {
      error(
        "frontend_extensions_invalid",
        "Frontend extensions must be an array",
      );
    }
    for (const ext of entries(frontend.extensions)) {
      const target = record(ext.target) ? ext.target : {};
      if (target.surface !== "custom" || target.key !== "workflow.node")
        continue;
      const point = str(target.point);
      const moduleName = str(ext.module);
      const contributionKey = str(ext.key);
      if (!contributionKey || contributionKeys.has(contributionKey)) {
        error(
          "workflow_contribution_key_invalid",
          `Workflow contribution has missing/duplicate key '${contributionKey}'`,
        );
      }
      contributionKeys.add(contributionKey);
      if (!POINTS.some((p) => p === point)) {
        error(
          "workflow_point_invalid",
          `Unknown workflow.node point '${point}'`,
        );
        continue;
      }
      if (!exposes.includes(moduleName))
        error(
          "workflow_module_not_exposed",
          `Workflow module '${moduleName}' is not in frontend.exposes`,
        );
      const contract = record(ext.contract) ? ext.contract : {};
      if (
        ext.kind !== "ui" ||
        contract.id !== CONTRACT ||
        contract.version !== VERSION
      ) {
        error(
          "workflow_contract_invalid",
          `Workflow module '${moduleName}' has incompatible ${point} contract`,
        );
      }
      const metadata = record(ext.metadata) ? ext.metadata : {};
      const association = record(metadata.workflowNode)
        ? metadata.workflowNode
        : null;
      const associatedType = association ? str(association.nodeType) : "";
      if (Object.hasOwn(metadata, "workflowNode") && !associatedType) {
        error(
          "workflow_node_metadata_invalid",
          `Workflow contribution '${contributionKey}' has invalid compiler-owned nodeType metadata`,
        );
      }
      if (associatedType) {
        if (!actionTypes.has(associatedType)) {
          error(
            "workflow_node_metadata_unknown_action",
            `Workflow contribution '${contributionKey}' references non-owned or unknown backend action '${associatedType}'`,
          );
        } else {
          const previousOwner = moduleOwners.get(moduleName);
          if (previousOwner && previousOwner !== associatedType) {
            error(
              "workflow_module_multiple_actions",
              `Workflow module '${moduleName}' cannot describe both '${previousOwner}' and '${associatedType}'`,
            );
          }
          moduleOwners.set(moduleName, associatedType);
          const previous = nodeContributions.get(associatedType);
          if (previous && previous.module !== moduleName) {
            error(
              "workflow_node_multiple_modules",
              `Workflow action '${associatedType}' has facets in two different exposes`,
            );
          }
          const facets = previous?.points ?? new Map<string, number>();
          facets.set(point, (facets.get(point) ?? 0) + 1);
          nodeContributions.set(associatedType, {
            module: moduleName,
            points: facets,
          });
        }
      } else if (options.requireUi && result.nodes.length) {
        error(
          "workflow_node_metadata_missing",
          `Workflow contribution '${contributionKey}' lacks compiler-owned nodeType association`,
        );
      }
      const points =
        contributionModules.get(moduleName) ?? new Map<string, number>();
      points.set(point, (points.get(point) ?? 0) + 1);
      contributionModules.set(moduleName, points);
    }
    let compiledContent = "";
    const scripts: string[] = [];
    // Check that the public expose keys exist in built JS. This is a package
    // check, not proof that a browser will successfully execute those modules.
    const frontendRoot = path.join(root, "frontend");
    function visit(folder: string) {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) {
          error("frontend_symlink", "Compiled frontend contains a symlink");
          continue;
        }
        const location = path.join(folder, entry.name);
        if (entry.isDirectory()) visit(location);
        else if (entry.isFile() && /\.m?js$/.test(entry.name)) {
          scripts.push(location);
          compiledContent += fs.readFileSync(location, "utf8");
        }
      }
    }
    if (fs.existsSync(frontendRoot)) {
      if (fs.lstatSync(frontendRoot).isSymbolicLink()) {
        error("frontend_symlink", "Frontend package root cannot be a symlink");
      } else if (fs.statSync(frontendRoot).isDirectory()) {
        visit(frontendRoot);
      }
    }
    // Preserve relative ESM chunks; JS parser success alone cannot detect
    // stale imports after the package was assembled or copied.
    const localImport =
      /(?:\bimport\s*(?:\(\s*)?|\bfrom\s*)["'](\.\.?\/[^"']+)["']/g;
    for (const script of scripts) {
      const code = fs.readFileSync(script, "utf8");
      for (const match of code.matchAll(localImport)) {
        let specifier = match[1].split(/[?#]/)[0];
        try {
          specifier = decodeURIComponent(specifier);
        } catch {
          error(
            "frontend_chunk_invalid",
            `Malformed local import '${specifier}'`,
          );
          continue;
        }
        const imported = path.resolve(path.dirname(script), specifier);
        const relative = path.relative(frontendRoot, imported);
        if (
          !relative ||
          relative === ".." ||
          relative.startsWith(`..${path.sep}`) ||
          path.isAbsolute(relative)
        ) {
          error(
            "frontend_chunk_escaped",
            `JS asset imports outside its frontend root: '${specifier}'`,
          );
        } else if (
          !fs.existsSync(imported) ||
          !fs.statSync(imported).isFile() ||
          fs.lstatSync(imported).isSymbolicLink()
        ) {
          error(
            "frontend_chunk_missing",
            `Missing/symlinked JS asset '${specifier}'`,
          );
        }
      }
    }
    for (const [moduleName, points] of contributionModules) {
      for (const [point, count] of points) {
        if (count !== 1)
          error(
            "workflow_point_duplicate",
            `Module '${moduleName}' declares ${count} ${point} contributions`,
          );
      }
      const present = compiledContent.includes(moduleName);
      if (!present)
        error(
          "frontend_expose_not_compiled",
          `Built frontend JS does not advertise '${moduleName}'`,
        );
      result.modules.push({
        module: moduleName,
        points: POINTS.filter((point) => points.has(point)),
        compiledExposePresent: present,
      });
      if (options.requireUi) {
        for (const point of POINTS) {
          if (points.get(point) !== 1)
            error(
              "workflow_facet_missing",
              `Module '${moduleName}' has no unique ${point} contribution`,
            );
        }
      }
    }
    for (const expose of exposes) {
      if (!compiledContent.includes(expose))
        error(
          "frontend_expose_not_compiled",
          `Built frontend JS does not advertise '${expose}'`,
        );
    }
    if (
      options.requireUi &&
      result.nodes.length &&
      result.modules.length !== result.nodes.length
    ) {
      error(
        "workflow_node_facet_count",
        `Expected ${result.nodes.length} unique Workflow UI modules; got ${result.modules.length}`,
      );
    }
    for (const node of result.nodes) {
      const association = nodeContributions.get(node.nodeType);
      if (association) {
        node.frontendModule = association.module;
        node.frontendAssociation = "compiler_metadata";
        if (options.requireUi)
          for (const point of POINTS) {
            if (association.points.get(point) !== 1) {
              error(
                "workflow_node_facet_missing",
                `Backend action '${node.nodeType}' must have exactly one ${point} contribution`,
              );
            }
          }
      } else if (options.requireUi) {
        error(
          "workflow_node_facet_missing",
          `Backend action '${node.nodeType}' has no compiler-owned UI contributions`,
        );
      } else {
        // For manually authored/older extension manifests, expose naming is
        // only a diagnostic hint. It cannot establish a security association.
        const suffix = node.nodeType.split(":action:")[1];
        const matching = result.modules.filter(
          (module) => toKebab(module.module.split("/").at(-1) ?? "") === suffix,
        );
        if (matching.length === 1) {
          node.frontendModule = matching[0].module;
          node.frontendAssociation = "convention_only";
        }
      }
    }
  } else if (options.requireUi && result.nodes.length) {
    error(
      "workflow_ui_missing",
      "Package contains executable Workflow actions but no frontend facet",
    );
  }

  if (options.registryJson) {
    let installed: JsonObject[] | null = null;
    try {
      installed = asRegistry(
        JSON.parse(fs.readFileSync(path.resolve(options.registryJson), "utf8")),
      );
    } catch (cause) {
      registryError(
        "registry_json_invalid",
        `Cannot read saved runtime registry: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    if (!installed) {
      registryError(
        "registry_json_invalid",
        "Saved runtime registry must be an array or {nodes:[]} / {nodeTypes:[]}, containing node descriptors",
      );
      result.registryStatus = "mismatch";
    } else {
      // Registry evidence covers the full executable Workflow surface, not
      // only actions with optional frontend authoring facets.
      const expected = [...result.nodes, ...result.triggers];
      for (const node of expected) {
        const matches = installed.filter(
          (entry) => entry.nodeType === node.nodeType,
        );
        const match = matches[0];
        node.registryStatus =
          matches.length === 0
            ? "missing"
            : matches.length !== 1 ||
                match.contractFingerprint !== node.contractFingerprint ||
                match.contractVersion !== node.contractVersion
              ? "mismatch"
              : "matched";
        if (node.registryStatus !== "matched")
          registryError(
            "active_registry_mismatch",
            `Active registry status for '${node.nodeType}': ${node.registryStatus} (${matches.length} matching type entries)`,
          );
      }
      result.registryStatus =
        expected.length &&
        expected.every((node) => node.registryStatus === "matched")
          ? "matched"
          : "mismatch";
    }
  }
  if (!options.registryJson)
    warn(
      "live_registry_not_checked",
      "No effective runtime registry provided; installation/activation is not verified",
    );
  warn(
    "browser_not_checked",
    "A packaged frontend is not proof that the host loaded/rendered the module in a browser",
  );
  result.packageStatus = issues.some(
    (item) => item.severity === "error" && item.scope === "package",
  )
    ? "invalid"
    : "valid";
  return result;
}

export function formatWorkflowNodePackageInspection(
  result: WorkflowNodePackageInspection,
): string {
  const lines = [
    `Workflow package inspection: ${result.pluginKey || "<unknown>"}@${result.version || "<unknown>"}`,
    `Package: ${result.packageRoot} (${result.packageStatus})`,
    `Effective backend registry: ${result.registryStatus}; browser facet loading: ${result.browserStatus}`,
    "Executable nodes (compiled backend contract):",
  ];
  for (const node of result.nodes)
    lines.push(
      `  ${node.nodeType} -> ${node.executor} (v${node.contractVersion ?? "?"}, ${node.contractFingerprint ?? "no fingerprint"}) -> ${node.frontendModule ?? "module not authoritatively linked"} (${node.frontendAssociation}) -> registry:${node.registryStatus}`,
    );
  if (result.triggers.length) {
    lines.push(
      "Generated event-trigger Workflow types (backend-owned; no action editor required):",
    );
    for (const trigger of result.triggers)
      lines.push(
        `  ${trigger.nodeType} -> event:${trigger.event} (v${trigger.contractVersion ?? "?"}, ${trigger.contractFingerprint ?? "no fingerprint"}) -> registry:${trigger.registryStatus}`,
      );
  }
  lines.push("Frontend Workflow modules (assembled contributions):");
  for (const module of result.modules)
    lines.push(
      `  ${module.module}: ${module.points.join("/") || "no facets"}; built expose: ${module.compiledExposePresent}`,
    );
  for (const issue of result.issues)
    lines.push(
      `  ${issue.severity.toUpperCase()} [${issue.scope}:${issue.code}] ${issue.message}`,
    );
  return `${lines.join("\n")}\n`;
}
