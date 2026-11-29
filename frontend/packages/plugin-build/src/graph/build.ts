import type { PluginExtensionContribution } from "@plugmatica/core-sdk";

import type { PluginCompilerResult } from "../compiler";
import type { PluginManifestLike } from "../types";
import type {
  PluginContractGraph,
  PluginContractGraphEdge,
  PluginContractGraphNode,
} from "./types";

/**
 * Build the normalized graph of plugin extension contracts and ecosystem dependencies.
 *
 * @param options - Options controlling the operation.
 * @returns Normalized plugin contract graph.
 */
export function buildPluginContractGraph(options: {
  manifest: PluginManifestLike;
  compilerResult?: PluginCompilerResult;
}): PluginContractGraph {
  const manifest = options.manifest;
  const pluginId = manifest.key;
  const nodes = new Map<string, PluginContractGraphNode>();
  const edges: PluginContractGraphEdge[] = [];
  const pluginNode = `plugin:${pluginId}`;

  addNode(nodes, {
    id: pluginNode,
    kind: "plugin",
    label: pluginId,
    plugin: pluginId,
    ...(manifest.version ? { metadata: { version: manifest.version } } : {}),
  });

  const frontend = manifest.frontend ?? undefined;
  for (const module of stringArray(frontend?.exposes)) {
    const id = `module:${pluginId}:${module}`;
    addNode(nodes, { id, kind: "module", label: module, plugin: pluginId });
    edges.push({ from: pluginNode, to: id, kind: "exposes" });
  }

  for (const surface of frontend?.extensionSurfaces ?? []) {
    const id = `surface:${pluginId}:${surface.surface}:${surface.key}`;
    addNode(nodes, {
      id,
      kind: "surface",
      label: `${surface.surface}:${surface.key}`,
      plugin: pluginId,
      metadata: {
        contract: surface.contract,
        points: surface.points,
        operations: surface.operations,
      },
    });
    edges.push({ from: pluginNode, to: id, kind: "declares" });
  }

  for (const event of frontend?.extensionEvents ?? []) {
    const id = `event:${pluginId}:${event.key}`;
    addNode(nodes, {
      id,
      kind: "event",
      label: event.key,
      plugin: pluginId,
      metadata: { contract: event.contract, multiple: event.multiple },
    });
    edges.push({ from: pluginNode, to: id, kind: "declares" });
  }

  for (const provider of frontend?.extensionProviders ?? []) {
    const id = `provider:${pluginId}:${provider.key}`;
    addNode(nodes, {
      id,
      kind: "provider",
      label: provider.key,
      plugin: pluginId,
      metadata: { contract: provider.contract, multiple: provider.multiple },
    });
    edges.push({ from: pluginNode, to: id, kind: "declares" });
  }

  for (const dependency of manifest.dependencies?.plugins ?? []) {
    const id = `dependency:${pluginId}:${dependency.key}`;
    addNode(nodes, {
      id,
      kind: "dependency",
      label: dependency.key,
      plugin: pluginId,
      metadata: {
        version: dependency.version,
        required: dependency.required !== false,
      },
    });
    edges.push({
      from: pluginNode,
      to: id,
      kind: "depends_on",
      label: `${dependency.version}${dependency.required === false ? " optional" : ""}`,
    });
  }

  for (const contribution of frontend?.extensions ?? []) {
    const contributionId = `contribution:${pluginId}:${contribution.key}`;
    addNode(nodes, {
      id: contributionId,
      kind: "contribution",
      label: `${contribution.kind}:${contribution.key}`,
      plugin: pluginId,
      metadata: {
        module: contribution.module,
        order: contribution.order,
        contract: contribution.contract,
      },
    });
    edges.push({ from: pluginNode, to: contributionId, kind: "contributes" });

    const target = contributionTargetIdentity(contribution);
    addNode(nodes, {
      id: target.id,
      kind: "target",
      label: target.label,
      plugin: target.plugin,
    });
    edges.push({ from: contributionId, to: target.id, kind: "targets" });
  }

  if (options.compilerResult) {
    const sourceNodes = new Map<string, string>();
    for (const node of options.compilerResult.nodes.filter(
      (item) => item.emitsSurface,
    )) {
      const sourceId =
        sourceNodes.get(node.source.file) ??
        `source:${pluginId}:${node.source.file}`;
      if (!sourceNodes.has(node.source.file)) {
        sourceNodes.set(node.source.file, sourceId);
        addNode(nodes, {
          id: sourceId,
          kind: "source",
          label: node.source.file,
          plugin: pluginId,
        });
      }
      const surfaceId = `surface:${pluginId}:${node.surface}:${node.key}`;
      if (nodes.has(surfaceId)) {
        edges.push({ from: surfaceId, to: sourceId, kind: "compiled_from" });
      }
    }
  }

  return {
    formatVersion: 1,
    pluginId,
    ...(manifest.version ? { pluginVersion: manifest.version } : {}),
    nodes: [...nodes.values()].sort(compareNodes),
    edges: dedupeEdges(edges).sort(compareEdges),
  };
}

/**
 * Render a plugin contract graph as Mermaid flowchart source.
 *
 * @param graph - Plugin contract graph to render.
 * @returns Mermaid flowchart source.
 */
export function renderPluginContractGraphMermaid(
  graph: PluginContractGraph,
): string {
  const nodeAlias = new Map<string, string>();
  graph.nodes.forEach((node, index) => nodeAlias.set(node.id, `n${index + 1}`));
  const lines = ["flowchart LR"];
  for (const node of graph.nodes) {
    lines.push(`  ${nodeAlias.get(node.id)}[\"${escapeMermaid(node.label)}\"]`);
  }
  for (const edge of graph.edges) {
    const from = nodeAlias.get(edge.from);
    const to = nodeAlias.get(edge.to);
    if (!from || !to) continue;
    const label = edge.label ? `${edge.kind}: ${edge.label}` : edge.kind;
    lines.push(`  ${from} -- \"${escapeMermaid(label)}\" --> ${to}`);
  }
  return `${lines.join("\n")}\n`;
}

function contributionTargetIdentity(
  contribution: PluginExtensionContribution,
): { id: string; label: string; plugin?: string } {
  const directPlugin = contribution.target.plugin;
  const ownerId = directPlugin
    ? `plugin:${directPlugin}`
    : `capability:${contribution.contract.id}@${contribution.contract.version}`;
  const ownerLabel = directPlugin
    ? directPlugin
    : `capability ${contribution.contract.id}@${contribution.contract.version}`;
  if (contribution.kind === "ui") {
    const target = contribution.target;
    return {
      id: `target:${ownerId}:surface:${target.surface}:${target.key}:point:${target.point}`,
      label: `${ownerLabel} ${target.surface}:${target.key}.${target.point}`,
      ...(directPlugin ? { plugin: directPlugin } : {}),
    };
  }
  if (contribution.kind === "operation_hook") {
    const target = contribution.target;
    return {
      id: `target:${ownerId}:surface:${target.surface}:${target.key}:operation:${target.operation}`,
      label: `${ownerLabel} ${target.surface}:${target.key}#${target.operation}`,
      ...(directPlugin ? { plugin: directPlugin } : {}),
    };
  }
  if (contribution.kind === "event_handler") {
    const target = contribution.target;
    return {
      id: `target:${ownerId}:event:${target.event}`,
      label: `${ownerLabel} event:${target.event}`,
      ...(directPlugin ? { plugin: directPlugin } : {}),
    };
  }
  const target = contribution.target;
  return {
    id: `target:${ownerId}:provider:${target.provider}`,
    label: `${ownerLabel} provider:${target.provider}`,
    ...(directPlugin ? { plugin: directPlugin } : {}),
  };
}

function addNode(
  nodes: Map<string, PluginContractGraphNode>,
  node: PluginContractGraphNode,
): void {
  if (!nodes.has(node.id)) nodes.set(node.id, node);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function dedupeEdges(
  edges: readonly PluginContractGraphEdge[],
): PluginContractGraphEdge[] {
  const seen = new Set<string>();
  return edges.filter((edge) => {
    const key = `${edge.from}\n${edge.to}\n${edge.kind}\n${edge.label ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function compareNodes(
  left: PluginContractGraphNode,
  right: PluginContractGraphNode,
): number {
  return left.kind.localeCompare(right.kind) || left.id.localeCompare(right.id);
}

function compareEdges(
  left: PluginContractGraphEdge,
  right: PluginContractGraphEdge,
): number {
  return (
    left.from.localeCompare(right.from) ||
    left.to.localeCompare(right.to) ||
    left.kind.localeCompare(right.kind) ||
    (left.label ?? "").localeCompare(right.label ?? "")
  );
}

function escapeMermaid(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', "'")
    .replaceAll("\n", " ");
}
