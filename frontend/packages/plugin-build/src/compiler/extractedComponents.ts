import {
  composeExtensionPublicKey,
  derivePublicExtensionIdentity,
  standardSurfaceContract,
  staticExtensionIdentity,
  type StandardExtensionSurfaceName,
} from "@plugmatica/core-sdk";
import path from "node:path";
import ts from "typescript";

import {
  jsxTagName,
  readImportedApis,
  resolveExportedTag,
  unwrapExpression,
  type ImportedApi,
} from "./astHelpers";
import type { CompiledExtensionNode, CompilerFileResult } from "./types";

type MaterializeExtractedSemanticComponentsArgs = {
  root: string;
  program: ts.Program;
  checker: ts.TypeChecker;
  files: CompilerFileResult[];
};

type ComponentBody = {
  body: ts.ConciseBody;
  sourceFile: ts.SourceFile;
  parameters: readonly ts.ParameterDeclaration[];
};

type ComponentPropBindings = {
  /** Local identifiers created by object destructuring -> authored prop name. */
  destructured: Map<string, string>;
  /** Whole-props parameter identifiers, for example `props.children`. */
  propsIdentifiers: Set<string>;
};

type RelativeContainerRule = {
  surface: StandardExtensionSurfaceName;
  semantic: string;
};

type RelativeChildRule = {
  semanticKind: "tab-item" | "wizard-step";
  surface: "tabs" | "wizard";
  point: "items" | "steps";
  keyProps: readonly string[];
};

type RelativeCollectionRule = {
  semanticKind: "table-column" | "tab-item";
  surface: "table" | "tabs";
  point: "columns" | "items";
  attributeName: "columns" | "items";
  keyProps: readonly string[];
};

/**
 * Namespace-owning semantic components whose identity can be represented as a
 * stable relative template when their real owner exists outside an extracted
 * React component.
 *
 * Keep this list aligned with compiler semantic container rules. A relative
 * template is only created when a concrete caller scope materialises it, so an
 * actually orphaned container still keeps the normal compiler diagnostic.
 */
const relativeContainerRules = new Map<string, RelativeContainerRule>([
  ["PageHeader", { surface: "page_header", semantic: "header" }],
  ["Dialog", { surface: "dialog", semantic: "dialog" }],
  ["Grid", { surface: "grid", semantic: "layout" }],
  ["NavMenu", { surface: "nav_menu", semantic: "nav-menu" }],
  ["Form", { surface: "form", semantic: "form" }],
  ["Form.Wizard", { surface: "wizard", semantic: "wizard" }],
  ["Wizard", { surface: "wizard", semantic: "wizard" }],
  ["Card", { surface: "card", semantic: "card" }],
  ["DataTable", { surface: "table", semantic: "table" }],
  ["Tabs", { surface: "tabs", semantic: "tabs" }],
  ["Panel", { surface: "panel", semantic: "panel" }],
  ["SettingsSection", { surface: "settings_section", semantic: "settings" }],
  ["LineChart", { surface: "chart", semantic: "line-chart" }],
  ["AreaChart", { surface: "chart", semantic: "area-chart" }],
  ["ColumnChart", { surface: "chart", semantic: "column-chart" }],
  ["BarChart", { surface: "chart", semantic: "bar-chart" }],
  ["PieChart", { surface: "chart", semantic: "pie-chart" }],
  ["DonutChart", { surface: "chart", semantic: "donut-chart" }],
  ["ScatterChart", { surface: "chart", semantic: "scatter-chart" }],
  ["ComboChart", { surface: "chart", semantic: "combo-chart" }],
  ["Sparkline", { surface: "chart", semantic: "sparkline" }],
  ["Stat", { surface: "metric", semantic: "metric" }],
  ["SlotFrame", { surface: "slot_frame", semantic: "slot-frame" }],
  ["ExtensionSlot", { surface: "slot", semantic: "slot" }],
  [
    "ExtensionSlotContainer",
    { surface: "slot_container", semantic: "slot-container" },
  ],
]);

const relativeChildRules = new Map<string, RelativeChildRule>([
  [
    "Form.Step",
    {
      semanticKind: "wizard-step",
      surface: "wizard",
      point: "steps",
      keyProps: ["stepKey", "key"],
    },
  ],
  [
    "Wizard.Step",
    {
      semanticKind: "wizard-step",
      surface: "wizard",
      point: "steps",
      keyProps: ["stepKey", "key"],
    },
  ],
  [
    "WizardStep",
    {
      semanticKind: "wizard-step",
      surface: "wizard",
      point: "steps",
      keyProps: ["stepKey", "key"],
    },
  ],
  [
    "Tabs.Item",
    {
      semanticKind: "tab-item",
      surface: "tabs",
      point: "items",
      keyProps: ["tabKey", "key", "value"],
    },
  ],
  [
    "TabsItem",
    {
      semanticKind: "tab-item",
      surface: "tabs",
      point: "items",
      keyProps: ["tabKey", "key", "value"],
    },
  ],
]);

const relativeCollectionRules = new Map<
  StandardExtensionSurfaceName,
  RelativeCollectionRule
>([
  [
    "table",
    {
      semanticKind: "table-column",
      surface: "table",
      point: "columns",
      attributeName: "columns",
      keyProps: ["id", "accessorKey", "key"],
    },
  ],
  [
    "tabs",
    {
      semanticKind: "tab-item",
      surface: "tabs",
      point: "items",
      attributeName: "items",
      keyProps: ["value", "key", "tabKey"],
    },
  ],
]);

/**
 * Materialises relative semantic templates declared inside ordinary extracted
 * React components under each concrete caller scope.
 *
 * A reusable source component carries only relative compiler-runtime metadata
 * (`layout`, `customerPid`, `submit`, ...). The public contract receives one
 * fully-qualified identity per concrete caller. This keeps normal React
 * extraction compatible with deterministic source-less extension contracts
 * without caller-specific `extension=` strings.
 *
 * Delta 5 extends the same model through semantic child anchors and static
 * collection descriptors. Extracted Wizard steps and DataTable/Tabs descriptor
 * entries are materialised beneath each caller-specific owner while remaining
 * compiler-only relative templates in reusable source.
 */
export function materializeExtractedSemanticComponents({
  root,
  program,
  checker,
  files,
}: MaterializeExtractedSemanticComponentsArgs): CompiledExtensionNode[] {
  const fileByAbsolutePath = new Map(
    files.map((file) => [path.resolve(file.absoluteFile), file] as const),
  );
  const nodeByLocation = new Map<string, CompiledExtensionNode[]>();
  const importedApiByFile = new Map<string, ImportedApi>();

  const indexNode = (file: string, node: CompiledExtensionNode): void => {
    const start = node.source.range?.start;
    if (start === undefined) return;
    const key = locationKey(file, start);
    const existing = nodeByLocation.get(key);
    if (existing) existing.push(node);
    else nodeByLocation.set(key, [node]);
  };

  for (const file of files) {
    for (const node of file.nodes) indexNode(file.absoluteFile, node);
  }

  const materialized: CompiledExtensionNode[] = [];
  const seenMaterializations = new Set<string>();
  const consumedRelativeDiagnostics = new Map<
    string,
    Set<
      | "ambiguous_semantic_container"
      | "ambiguous_action_identity"
      | "orphan_semantic_child"
    >
  >();
  const emittedRelativeDiagnostics = new Set<string>();

  const importedApiFor = (sourceFile: ts.SourceFile): ImportedApi => {
    const absolute = path.resolve(sourceFile.fileName);
    const cached = importedApiByFile.get(absolute);
    if (cached) return cached;
    const imported = readImportedApis(sourceFile, [
      "@plugmatica/ui-kit",
      "@plugmatica/data-viz",
    ]);
    importedApiByFile.set(absolute, imported);
    return imported;
  };

  const ensureRelativeContainerTemplate = (
    opening: ts.JsxOpeningLikeElement,
    exportedTag: string,
    componentFile: CompilerFileResult,
    sourceFile: ts.SourceFile,
  ): CompiledExtensionNode | null => {
    const rule = relativeContainerRules.get(exportedTag);
    if (!rule) return null;
    if (hasStaticExtensionOverride(opening.attributes)) return null;

    const sourceStart = opening.getStart(sourceFile);
    const location = locationKey(sourceFile.fileName, sourceStart);
    const existing = nodeByLocation
      .get(location)
      ?.find(
        (candidate) =>
          candidate.emitsSurface &&
          candidate.surface === rule.surface &&
          candidate.scope === null,
      );
    if (existing) return existing;

    const source = sourceMetadata(root, sourceFile, opening, exportedTag);
    const template: CompiledExtensionNode = {
      semanticKind: "surface",
      key: rule.semantic,
      surface: rule.surface,
      contract: { ...standardSurfaceContract(rule.surface) },
      scope: null,
      emitsSurface: true,
      templateOnly: true,
      identitySource: "container-kind",
      source: { ...source, semanticSourceName: rule.semantic },
      runtime: {
        key: rule.semantic,
        surface: rule.surface,
        contract: { ...standardSurfaceContract(rule.surface) },
        scope: null,
      },
    };
    componentFile.nodes.push(template);
    indexNode(componentFile.absoluteFile, template);
    return template;
  };

  const ensureRelativeSubmitResetTemplate = (
    opening: ts.JsxOpeningLikeElement,
    exportedTag: string,
    componentFile: CompilerFileResult,
    sourceFile: ts.SourceFile,
    ancestors: readonly StandardExtensionSurfaceName[],
  ): CompiledExtensionNode | null => {
    if (exportedTag !== "Button" || !ancestors.includes("form")) return null;
    if (hasStaticExtensionOverride(opening.attributes)) return null;

    const type = readStaticJsxStringAttribute(opening.attributes, "type");
    if (type !== "submit" && type !== "reset") return null;

    const sourceStart = opening.getStart(sourceFile);
    const location = locationKey(sourceFile.fileName, sourceStart);
    const existing = nodeByLocation
      .get(location)
      ?.find(
        (candidate) =>
          candidate.surface === "action" &&
          candidate.scope === null &&
          candidate.identitySource === "semantic",
      );
    if (existing) return existing;

    const source = sourceMetadata(root, sourceFile, opening, exportedTag);
    const template: CompiledExtensionNode = {
      semanticKind: "action",
      key: type,
      surface: "action",
      contract: { ...standardSurfaceContract("action") },
      scope: null,
      emitsSurface: true,
      templateOnly: true,
      identitySource: "semantic",
      operation: "click",
      source: { ...source, semanticSourceName: `type=${type}` },
      runtime: {
        key: type,
        surface: "action",
        contract: { ...standardSurfaceContract("action") },
        scope: null,
        operation: "click",
      },
    };
    componentFile.nodes.push(template);
    indexNode(componentFile.absoluteFile, template);
    return template;
  };

  const pushRelativeIssue = (
    componentFile: CompilerFileResult,
    sourceFile: ts.SourceFile,
    node: ts.Node,
    component: string,
    code: string,
    message: string,
    suggestion?: string,
  ): void => {
    const start = node.getStart(sourceFile);
    const dedupe = `${path.resolve(sourceFile.fileName)}:${start}:${code}`;
    if (emittedRelativeDiagnostics.has(dedupe)) return;
    emittedRelativeDiagnostics.add(dedupe);
    const source = sourceMetadata(root, sourceFile, node, component);
    componentFile.issues.push({
      severity: "error",
      code,
      message,
      file: source.file,
      line: source.range?.line ?? 1,
      column: source.range?.column ?? 1,
      ...(source.snippet ? { snippet: source.snippet } : {}),
      ...(suggestion ? { suggestion } : {}),
    });
  };

  const normalizeRelativeSemantic = (
    value: string,
    componentFile: CompilerFileResult,
    sourceFile: ts.SourceFile,
    node: ts.Node,
    component: string,
  ): string | null => {
    try {
      return derivePublicExtensionIdentity({
        semantic: staticExtensionIdentity(value),
      }).key;
    } catch (error) {
      pushRelativeIssue(
        componentFile,
        sourceFile,
        node,
        component,
        "invalid_identity",
        error instanceof Error
          ? error.message
          : `Plugmatica cannot use ${JSON.stringify(value)} as a public semantic identity.`,
      );
      return null;
    }
  };

  const ensureRelativeChildTemplate = (
    opening: ts.JsxOpeningLikeElement,
    exportedTag: string,
    componentFile: CompilerFileResult,
    sourceFile: ts.SourceFile,
  ): CompiledExtensionNode | null => {
    const rule = relativeChildRules.get(exportedTag);
    if (!rule) return null;

    const sourceStart = opening.getStart(sourceFile);
    const location = locationKey(sourceFile.fileName, sourceStart);
    const existing = nodeByLocation
      .get(location)
      ?.find(
        (candidate) =>
          candidate.semanticKind === rule.semanticKind &&
          candidate.scope === null,
      );
    if (existing) return existing;

    let value: string | null = null;
    let foundIdentityAttribute = false;
    for (const keyProp of rule.keyProps) {
      const attribute = findJsxAttribute(opening.attributes, keyProp);
      if (!attribute) continue;
      foundIdentityAttribute = true;
      const identityExpression = jsxAttributeExpression(attribute);
      if (
        identityExpression &&
        isLikelyTranslationExpression(identityExpression)
      ) {
        pushRelativeIssue(
          componentFile,
          sourceFile,
          opening,
          exportedTag,
          "translated_label_identity",
          `Plugmatica cannot use translated text as the public identity for ${exportedTag}.`,
          `Use a stable ${keyProp} value and keep translated text in the visible label/title.`,
        );
        return null;
      }
      value = readStaticJsxStringAttributeWithChecker(attribute, checker);
      break;
    }

    const source = sourceMetadata(root, sourceFile, opening, exportedTag);
    if (!value) {
      pushRelativeIssue(
        componentFile,
        sourceFile,
        opening,
        exportedTag,
        foundIdentityAttribute
          ? "dynamic_semantic_child_identity"
          : "missing_semantic_child_identity",
        `Plugmatica cannot determine a stable identity for ${exportedTag}. Visible labels and source position are not identity.`,
        `Give ${exportedTag} a static ${rule.keyProps.join("/")} value that is safe to keep as public API.`,
      );
      return null;
    }

    const semantic = normalizeRelativeSemantic(
      value,
      componentFile,
      sourceFile,
      opening,
      exportedTag,
    );
    if (!semantic) return null;

    const template: CompiledExtensionNode = {
      semanticKind: rule.semanticKind,
      key: semantic,
      surface: rule.surface,
      contract: { ...standardSurfaceContract(rule.surface) },
      scope: null,
      emitsSurface: false,
      templateOnly: true,
      identitySource: "semantic",
      point: rule.point,
      source: { ...source, semanticSourceName: value },
    };
    componentFile.nodes.push(template);
    indexNode(componentFile.absoluteFile, template);
    return template;
  };

  const ensureRelativeCollectionTemplates = (
    opening: ts.JsxOpeningLikeElement,
    owner: CompiledExtensionNode,
    componentFile: CompilerFileResult,
    sourceFile: ts.SourceFile,
    exportedTag: string,
  ): CompiledExtensionNode[] => {
    const rule = relativeCollectionRules.get(owner.surface);
    if (!rule) return [];

    const attribute = findJsxAttribute(opening.attributes, rule.attributeName);
    if (
      !attribute?.initializer ||
      !ts.isJsxExpression(attribute.initializer) ||
      !attribute.initializer.expression
    ) {
      return [];
    }

    const resolved = resolveStaticExpressionWithChecker(
      attribute.initializer.expression,
      checker,
    );
    if (
      !resolved ||
      resolved.getSourceFile() !== sourceFile ||
      !ts.isArrayLiteralExpression(resolved)
    ) {
      pushRelativeIssue(
        componentFile,
        sourceFile,
        opening,
        exportedTag,
        rule.semanticKind === "table-column"
          ? "dynamic_table_columns"
          : "dynamic_tab_items",
        `Plugmatica cannot inspect ${exportedTag}.${rule.attributeName} at build time, so stable ${rule.semanticKind} identities cannot be guaranteed.`,
        `Keep ${rule.attributeName} in a statically inspectable local const array, or explicitly name the extensible elements.`,
      );
      return [];
    }

    const templates: CompiledExtensionNode[] = [];
    for (const element of resolved.elements) {
      const item = resolveStaticExpressionWithChecker(
        element as ts.Expression,
        checker,
      );
      if (
        !item ||
        item.getSourceFile() !== sourceFile ||
        !ts.isObjectLiteralExpression(item)
      ) {
        pushRelativeIssue(
          componentFile,
          sourceFile,
          element,
          `${exportedTag}.${rule.attributeName}`,
          "dynamic_collection_item_identity",
          `Plugmatica cannot inspect one ${rule.semanticKind} entry at build time.`,
          "Use a literal/static object with a stable semantic key instead of constructing the item at runtime.",
        );
        continue;
      }

      let value: string | null = null;
      let translatedIdentity = false;
      for (const keyProp of rule.keyProps) {
        const property = findObjectProperty(item, keyProp);
        if (!property) continue;
        if (
          ts.isPropertyAssignment(property) &&
          isLikelyTranslationExpression(property.initializer)
        ) {
          translatedIdentity = true;
          pushRelativeIssue(
            componentFile,
            sourceFile,
            item,
            `${exportedTag}.${rule.attributeName}`,
            "translated_label_identity",
            `Plugmatica cannot use translated text as the public identity for this ${rule.semanticKind}.`,
            `Use a stable ${rule.keyProps.join("/")} value and keep translated text in visible label/header content.`,
          );
          break;
        }
        value = readStaticObjectPropertyString(property, checker);
        if (value) break;
      }

      if (translatedIdentity) continue;

      if (!value) {
        pushRelativeIssue(
          componentFile,
          sourceFile,
          item,
          `${exportedTag}.${rule.attributeName}`,
          "missing_collection_item_identity",
          `Plugmatica cannot determine a stable identity for one ${rule.semanticKind}. Labels, order and array position are not identity.`,
          `Add one stable ${rule.keyProps.join("/")} value to every item.`,
        );
        continue;
      }

      const semantic = normalizeRelativeSemantic(
        value,
        componentFile,
        sourceFile,
        item,
        `${exportedTag}.${rule.attributeName}`,
      );
      if (!semantic) continue;

      const itemSource = sourceMetadata(
        root,
        sourceFile,
        item,
        `${exportedTag}.${rule.attributeName}`,
      );
      const itemLocation = locationKey(
        sourceFile.fileName,
        item.getStart(sourceFile),
      );
      const existing = nodeByLocation
        .get(itemLocation)
        ?.find(
          (candidate) =>
            candidate.semanticKind === rule.semanticKind &&
            candidate.scope === null &&
            candidate.key === semantic,
        );
      if (existing) {
        templates.push(existing);
        continue;
      }

      const template: CompiledExtensionNode = {
        semanticKind: rule.semanticKind,
        key: semantic,
        surface: rule.surface,
        contract: { ...standardSurfaceContract(rule.surface) },
        scope: null,
        emitsSurface: false,
        templateOnly: true,
        identitySource: "semantic",
        point: rule.point,
        source: { ...itemSource, semanticSourceName: value },
      };
      componentFile.nodes.push(template);
      indexNode(componentFile.absoluteFile, template);
      templates.push(template);
    }

    return templates;
  };

  const recordConsumedDiagnostic = (
    sourceFile: ts.SourceFile,
    start: number,
    code:
      | "ambiguous_semantic_container"
      | "ambiguous_action_identity"
      | "orphan_semantic_child",
  ): void => {
    const key = locationKey(sourceFile.fileName, start);
    const codes = consumedRelativeDiagnostics.get(key) ?? new Set();
    codes.add(code);
    consumedRelativeDiagnostics.set(key, codes);
  };

  const materializeTemplate = (
    template: CompiledExtensionNode,
    callerScope: string,
    invocationSource: ts.SourceFile,
    invocationStart: number,
  ): string => {
    template.templateOnly = true;
    const key = composeExtensionPublicKey(callerScope, template.key);
    const materializationKey = [
      path.resolve(invocationSource.fileName),
      invocationStart,
      path.resolve(template.source.file),
      template.source.range?.start ?? -1,
      template.surface,
      key,
    ].join(":");

    if (!seenMaterializations.has(materializationKey)) {
      seenMaterializations.add(materializationKey);
      materialized.push({
        ...template,
        key,
        scope: callerScope,
        templateOnly: false,
        // Runtime metadata stays on the reusable source template and is
        // intentionally relative to the runtime owner namespace.
        runtime: undefined,
      });
    }
    return key;
  };

  function expandComponent(
    invocation: ts.JsxElement | ts.JsxSelfClosingElement,
    callerScope: string,
    callerAncestors: readonly StandardExtensionSurfaceName[],
    invocationSource: ts.SourceFile,
    stack: Set<ts.Node>,
  ): void {
    const opening = ts.isJsxElement(invocation)
      ? invocation.openingElement
      : invocation;
    const invocationStart = opening.getStart(invocationSource);
    const component = resolveComponentBody(opening.tagName, checker);
    if (!component || stack.has(component.body)) return;
    const componentSource = component.sourceFile;

    const componentFile = fileByAbsolutePath.get(
      path.resolve(component.sourceFile.fileName),
    );
    if (!componentFile) return;

    const nextStack = new Set(stack);
    nextStack.add(component.body);
    const imported = importedApiFor(component.sourceFile);
    const propBindings = readComponentPropBindings(component.parameters);

    /**
     * Turns a caller-authored semantic node that was first compiled against the
     * caller's visible AST parent into a relative runtime template. The wrapper
     * may insert a semantic owner between those two nodes at runtime, so the
     * first-pass public identity is stale and must not leak into the contract.
     */
    const relativizeProjectedNode = (
      candidate: CompiledExtensionNode,
    ): CompiledExtensionNode | null => {
      if (
        candidate.identitySource === "extension" ||
        candidate.identitySource === "route"
      ) {
        return null;
      }
      if (candidate.templateOnly && candidate.scope === null) return candidate;

      let semantic = candidate.key;
      if (candidate.scope && candidate.key.startsWith(`${candidate.scope}.`)) {
        semantic = candidate.key.slice(candidate.scope.length + 1);
      } else if (candidate.source.semanticSourceName) {
        const sourceSemantic = candidate.source.semanticSourceName;
        semantic = sourceSemantic.startsWith("type=")
          ? sourceSemantic.slice("type=".length)
          : sourceSemantic;
      }

      let normalized: string;
      try {
        normalized = derivePublicExtensionIdentity({
          semantic: staticExtensionIdentity(semantic),
        }).key;
      } catch {
        return null;
      }

      candidate.key = normalized;
      candidate.scope = null;
      candidate.templateOnly = true;
      if (candidate.runtime) {
        candidate.runtime = {
          ...candidate.runtime,
          key: normalized,
          scope: null,
        };
      }
      return candidate;
    };

    /**
     * Both a component body and a statically projected caller slot can supply
     * relative semantic JSX. Materialise the same identity/diagnostics in one
     * place; only the caller decides whether a relative child is traversed.
     */
    const materializeRelativeJsx = (args: {
      opening: ts.JsxOpeningLikeElement;
      exportedTag: string;
      file: CompilerFileResult;
      source: ts.SourceFile;
      start: number;
      ownerScope: string;
      ancestors: readonly StandardExtensionSurfaceName[];
      walkChildContent: boolean;
      visitChildren: (
        scope: string,
        ancestors: readonly StandardExtensionSurfaceName[],
      ) => void;
    }): boolean => {
      const {
        opening,
        exportedTag,
        file,
        source,
        start,
        ownerScope,
        ancestors,
      } = args;
      const relativeChild = ensureRelativeChildTemplate(
        opening,
        exportedTag,
        file,
        source,
      );
      if (relativeChild) {
        materializeTemplate(
          relativeChild,
          ownerScope,
          invocationSource,
          invocationStart,
        );
        recordConsumedDiagnostic(source, start, "orphan_semantic_child");
        if (args.walkChildContent) args.visitChildren(ownerScope, ancestors);
        return true;
      }

      const relativeContainer = ensureRelativeContainerTemplate(
        opening,
        exportedTag,
        file,
        source,
      );
      if (relativeContainer) {
        const nestedScope = materializeTemplate(
          relativeContainer,
          ownerScope,
          invocationSource,
          invocationStart,
        );
        recordConsumedDiagnostic(source, start, "ambiguous_semantic_container");
        for (const anchor of ensureRelativeCollectionTemplates(
          opening,
          relativeContainer,
          file,
          source,
          exportedTag,
        )) {
          materializeTemplate(
            anchor,
            nestedScope,
            invocationSource,
            invocationStart,
          );
        }
        args.visitChildren(nestedScope, [
          ...ancestors,
          relativeContainer.surface,
        ]);
        return true;
      }

      const submitReset = ensureRelativeSubmitResetTemplate(
        opening,
        exportedTag,
        file,
        source,
        ancestors,
      );
      if (submitReset) {
        materializeTemplate(
          submitReset,
          ownerScope,
          invocationSource,
          invocationStart,
        );
        recordConsumedDiagnostic(source, start, "ambiguous_action_identity");
        return true;
      }
      return false;
    };

    type TraversalOrigin = "component" | "projected";

    /** Walk only rendered JSX children, preserving the current owner scope. */
    function visitJsxChildren(
      node: ts.Node,
      scope: string,
      ancestors: readonly StandardExtensionSurfaceName[],
      origin: TraversalOrigin,
    ): void {
      if (!ts.isJsxElement(node)) return;
      for (const child of node.children) {
        visitSemanticNode(child, scope, ancestors, origin);
      }
    }

    /**
     * Component-body JSX and statically projected caller JSX share namespace
     * propagation, relative identity ownership and child traversal. The two
     * origins deliberately differ for precompiled semantics and JSX slots.
     */
    function visitSemanticNode(
      node: ts.Node,
      ownerScope: string,
      ancestors: readonly StandardExtensionSurfaceName[],
      origin: TraversalOrigin,
    ): void {
      const source =
        origin === "projected" ? node.getSourceFile() : componentSource;
      const file =
        origin === "projected"
          ? fileByAbsolutePath.get(path.resolve(source.fileName))
          : componentFile;
      if (!file) return;

      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const opening = ts.isJsxElement(node) ? node.openingElement : node;
        const sourceStart = opening.getStart(source);
        const compiledAtLocation =
          nodeByLocation.get(locationKey(source.fileName, sourceStart)) ?? [];
        const exportedTag = resolveExportedTag(
          jsxTagName(opening.tagName),
          origin === "projected" ? importedApiFor(source) : imported,
        );

        // Caller projections preserve explicitly named public ABI owners. A
        // component body also recognizes its other already-concrete owners.
        const concreteOwner = compiledAtLocation.find(
          (candidate) =>
            candidate.emitsSurface &&
            candidate.surface !== "field" &&
            candidate.surface !== "action" &&
            !candidate.templateOnly &&
            (origin === "component" ||
              candidate.identitySource === "extension"),
        );
        if (concreteOwner) {
          visitJsxChildren(
            node,
            concreteOwner.key,
            [...ancestors, concreteOwner.surface],
            origin,
          );
          return;
        }

        if (origin === "projected") {
          const compiledSemantics = compiledAtLocation.filter(
            (candidate) =>
              (candidate.semanticKind === "surface" ||
                candidate.semanticKind === "field" ||
                candidate.semanticKind === "action" ||
                candidate.semanticKind === "wizard-step" ||
                candidate.semanticKind === "tab-item") &&
              candidate.identitySource !== "extension",
          );
          const compiledSemantic = compiledSemantics[0];
          if (compiledSemantic) {
            const originalKey = compiledSemantic.key;
            // Static JSX can be visited twice. Relativize all stale first-pass
            // variants at its source location before projecting the new owner.
            const projectedTemplates = compiledSemantics
              .map((candidate) => relativizeProjectedNode(candidate))
              .filter((candidate): candidate is CompiledExtensionNode =>
                Boolean(candidate),
              );
            const template = projectedTemplates[0] ?? null;
            if (template) {
              const materializedScope = materializeTemplate(
                template,
                ownerScope,
                invocationSource,
                invocationStart,
              );
              if (
                template.emitsSurface &&
                template.surface !== "field" &&
                template.surface !== "action"
              ) {
                for (const anchor of file.nodes.filter(
                  (candidate) =>
                    !candidate.emitsSurface &&
                    candidate.scope === originalKey &&
                    candidate.surface === template.surface,
                ))
                  relativizeProjectedNode(anchor);
                if (exportedTag) {
                  for (const anchor of ensureRelativeCollectionTemplates(
                    opening,
                    template,
                    file,
                    source,
                    exportedTag,
                  )) {
                    materializeTemplate(
                      anchor,
                      materializedScope,
                      invocationSource,
                      invocationStart,
                    );
                  }
                }
                visitJsxChildren(
                  node,
                  materializedScope,
                  [...ancestors, template.surface],
                  origin,
                );
              } else {
                visitJsxChildren(node, ownerScope, ancestors, origin);
              }
              return;
            }
          }
        } else {
          const relativeLeaf = compiledAtLocation.find(
            (candidate) =>
              (candidate.surface === "field" ||
                candidate.surface === "action") &&
              candidate.scope === null &&
              candidate.identitySource === "semantic",
          );
          if (relativeLeaf) {
            materializeTemplate(
              relativeLeaf,
              ownerScope,
              invocationSource,
              invocationStart,
            );
            return;
          }
        }

        if (
          exportedTag &&
          materializeRelativeJsx({
            opening,
            exportedTag,
            file,
            source,
            start: sourceStart,
            ownerScope,
            ancestors,
            walkChildContent: origin === "component",
            visitChildren: (scope, nextAncestors) =>
              visitJsxChildren(node, scope, nextAncestors, origin),
          })
        )
          return;

        if (isPotentialComponentTag(opening.tagName) && !exportedTag) {
          expandComponent(node, ownerScope, ancestors, source, nextStack);
          return;
        }
        visitJsxChildren(node, ownerScope, ancestors, origin);
        return;
      }

      if (ts.isJsxExpression(node) && node.expression) {
        const expression = unwrapExpression(node.expression);
        if (origin === "component") {
          const slotName = resolveComponentPropReference(
            expression,
            propBindings,
          );
          if (slotName) {
            projectSlot(slotName, node, ownerScope, ancestors);
            return;
          }
        } else {
          const resolved = resolveStaticExpressionWithChecker(
            expression,
            checker,
          );
          if (resolved && isStaticJsxProjection(resolved)) {
            visitSemanticNode(resolved, ownerScope, ancestors, origin);
            return;
          }
        }
      }

      if (ts.isJsxFragment(node)) {
        for (const child of node.children) {
          visitSemanticNode(child, ownerScope, ancestors, origin);
        }
        return;
      }

      ts.forEachChild(node, (child) =>
        visitSemanticNode(child, ownerScope, ancestors, origin),
      );
    }

    const projectSlot = (
      slotName: string,
      insertionNode: ts.Node,
      ownerScope: string,
      ancestors: readonly StandardExtensionSurfaceName[],
    ): void => {
      const projection = readInvocationSlotProjection(
        invocation,
        slotName,
        invocationSource,
        checker,
      );
      if (projection.kind === "none") return;
      if (projection.kind === "dynamic") {
        if (
          containsSemanticJsx(projection.node, importedApiFor(invocationSource))
        ) {
          pushRelativeIssue(
            fileByAbsolutePath.get(path.resolve(invocationSource.fileName)) ??
              componentFile,
            invocationSource,
            projection.node,
            jsxTagName(opening.tagName) ?? "component",
            "dynamic_semantic_slot_content",
            `Plugmatica cannot statically project semantic JSX passed through the '${slotName}' slot.`,
            "Pass static JSX/fragment content through the slot, or move the semantic UI into an ordinary extracted component whose output the compiler can inspect.",
          );
        }
        return;
      }
      for (const projected of projection.nodes) {
        visitSemanticNode(projected, ownerScope, ancestors, "projected");
      }
    };

    visitSemanticNode(
      component.body,
      callerScope,
      callerAncestors,
      "component",
    );
  }

  // Cross ordinary React component boundaries from every concrete semantic
  // namespace owner, not only Forms. This mirrors runtime owner propagation and
  // allows extracted Card/Panel/Grid/etc. components to remain normal React.
  for (const sourceFile of program.getSourceFiles()) {
    const compiledFile = fileByAbsolutePath.get(
      path.resolve(sourceFile.fileName),
    );
    if (!compiledFile) continue;

    const visitOwnerDescendant = (
      node: ts.Node,
      ownerScope: string,
      ownerAncestors: readonly StandardExtensionSurfaceName[],
    ): void => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const opening = ts.isJsxElement(node) ? node.openingElement : node;
        const start = opening.getStart(sourceFile);
        const compiledAtLocation =
          nodeByLocation.get(locationKey(sourceFile.fileName, start)) ?? [];
        const namespaceOwner = compiledAtLocation.find(
          (candidate) =>
            candidate.emitsSurface &&
            candidate.surface !== "field" &&
            candidate.surface !== "action" &&
            !candidate.templateOnly,
        );

        const nestedScope = namespaceOwner?.key ?? ownerScope;
        const nestedAncestors = namespaceOwner
          ? ([
              ...ownerAncestors,
              namespaceOwner.surface,
            ] as StandardExtensionSurfaceName[])
          : ownerAncestors;

        if (
          compiledAtLocation.length === 0 &&
          isPotentialComponentTag(opening.tagName)
        ) {
          expandComponent(
            node,
            ownerScope,
            ownerAncestors,
            sourceFile,
            new Set(),
          );
          return;
        }

        // Semantic nodes in JSX attributes (render callbacks, actions, empty
        // states, etc.) are traversed by TypeScript below, so ordinary
        // components inside those callbacks inherit this owner's namespace too.
        ts.forEachChild(node, (child) =>
          visitOwnerDescendant(child, nestedScope, nestedAncestors),
        );
        return;
      }

      ts.forEachChild(node, (child) =>
        visitOwnerDescendant(child, ownerScope, ownerAncestors),
      );
    };

    const visitCaller = (node: ts.Node): void => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const opening = ts.isJsxElement(node) ? node.openingElement : node;
        const start = opening.getStart(sourceFile);
        const compiledAtLocation =
          nodeByLocation.get(locationKey(sourceFile.fileName, start)) ?? [];
        const owner = compiledAtLocation.find(
          (candidate) =>
            candidate.emitsSurface &&
            candidate.surface !== "field" &&
            candidate.surface !== "action" &&
            !candidate.templateOnly,
        );

        if (owner) {
          ts.forEachChild(node, (child) =>
            visitOwnerDescendant(child, owner.key, [owner.surface]),
          );
        }
      }
      ts.forEachChild(node, visitCaller);
    };

    visitCaller(sourceFile);
  }

  // Standalone analysis correctly reports these nodes as ambiguous because the
  // caller scope is not visible in their source file. Once a concrete caller
  // has materialised the relative template, those specific diagnostics are no
  // longer valid. Unused/orphaned components retain their original errors.
  for (const file of files) {
    const sourceFile = program.getSourceFile(file.absoluteFile);
    if (!sourceFile) continue;
    file.issues = file.issues.filter((issue) => {
      if (
        issue.code !== "ambiguous_semantic_container" &&
        issue.code !== "ambiguous_action_identity" &&
        issue.code !== "orphan_semantic_child"
      ) {
        return true;
      }
      const position = sourceFile.getPositionOfLineAndCharacter(
        Math.max(0, issue.line - 1),
        Math.max(0, issue.column - 1),
      );
      const consumed = consumedRelativeDiagnostics.get(
        locationKey(file.absoluteFile, position),
      );
      return !consumed?.has(issue.code);
    });
  }

  return materialized;
}

function resolveComponentBody(
  tagName: ts.JsxTagNameExpression,
  checker: ts.TypeChecker,
): ComponentBody | null {
  if (!ts.isIdentifier(tagName)) return null;

  let symbol = checker.getSymbolAtLocation(tagName);
  if (!symbol) return null;
  if (symbol.flags & ts.SymbolFlags.Alias) {
    symbol = checker.getAliasedSymbol(symbol);
  }

  for (const declaration of symbol.declarations ?? []) {
    if (ts.isFunctionDeclaration(declaration) && declaration.body) {
      return {
        body: declaration.body,
        sourceFile: declaration.getSourceFile(),
        parameters: declaration.parameters,
      };
    }
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const initializer = unwrapExpression(declaration.initializer);
      if (
        (ts.isArrowFunction(initializer) ||
          ts.isFunctionExpression(initializer)) &&
        initializer.body
      ) {
        return {
          body: initializer.body,
          sourceFile: declaration.getSourceFile(),
          parameters: initializer.parameters,
        };
      }
    }
  }

  return null;
}

function readComponentPropBindings(
  parameters: readonly ts.ParameterDeclaration[],
): ComponentPropBindings {
  const destructured = new Map<string, string>();
  const propsIdentifiers = new Set<string>();
  const first = parameters[0];
  if (!first) return { destructured, propsIdentifiers };

  if (ts.isIdentifier(first.name)) {
    propsIdentifiers.add(first.name.text);
    return { destructured, propsIdentifiers };
  }
  if (!ts.isObjectBindingPattern(first.name)) {
    return { destructured, propsIdentifiers };
  }

  for (const element of first.name.elements) {
    if (element.dotDotDotToken || !ts.isIdentifier(element.name)) continue;
    let propName = element.name.text;
    if (element.propertyName) {
      if (
        ts.isIdentifier(element.propertyName) ||
        ts.isStringLiteralLike(element.propertyName)
      ) {
        propName = element.propertyName.text;
      } else {
        continue;
      }
    }
    destructured.set(element.name.text, propName);
  }
  return { destructured, propsIdentifiers };
}

function resolveComponentPropReference(
  expression: ts.Expression,
  bindings: ComponentPropBindings,
): string | null {
  const current = unwrapExpression(expression);
  if (ts.isCallExpression(current)) {
    return resolveComponentPropReference(
      unwrapExpression(current.expression as ts.Expression),
      bindings,
    );
  }
  if (ts.isIdentifier(current)) {
    return bindings.destructured.get(current.text) ?? null;
  }
  if (
    ts.isPropertyAccessExpression(current) &&
    ts.isIdentifier(current.expression) &&
    bindings.propsIdentifiers.has(current.expression.text)
  ) {
    return current.name.text;
  }
  if (
    ts.isElementAccessExpression(current) &&
    ts.isIdentifier(current.expression) &&
    bindings.propsIdentifiers.has(current.expression.text) &&
    current.argumentExpression
  ) {
    const argument = unwrapExpression(current.argumentExpression);
    if (ts.isStringLiteralLike(argument)) return argument.text;
  }
  return null;
}

type InvocationSlotProjection =
  | { kind: "none" }
  | { kind: "static"; nodes: readonly ts.Node[] }
  | { kind: "dynamic"; node: ts.Node };

function readInvocationSlotProjection(
  invocation: ts.JsxElement | ts.JsxSelfClosingElement,
  slotName: string,
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
): InvocationSlotProjection {
  if (slotName === "children") {
    if (!ts.isJsxElement(invocation)) return { kind: "none" };
    const nodes = invocation.children.filter(
      (child) =>
        !ts.isJsxText(child) || child.getText(sourceFile).trim().length > 0,
    );
    for (const child of nodes) {
      if (!ts.isJsxExpression(child) || !child.expression) continue;
      const expression = unwrapExpression(child.expression);
      if (
        ts.isArrowFunction(expression) ||
        ts.isFunctionExpression(expression)
      ) {
        return { kind: "dynamic", node: expression };
      }
    }
    return nodes.length > 0 ? { kind: "static", nodes } : { kind: "none" };
  }

  const opening = ts.isJsxElement(invocation)
    ? invocation.openingElement
    : invocation;
  const attribute = findJsxAttribute(opening.attributes, slotName);
  if (!attribute?.initializer) return { kind: "none" };
  if (ts.isJsxElement(attribute.initializer)) {
    return { kind: "static", nodes: [attribute.initializer] };
  }
  if (
    !ts.isJsxExpression(attribute.initializer) ||
    !attribute.initializer.expression
  ) {
    return { kind: "none" };
  }

  const expression = unwrapExpression(attribute.initializer.expression);
  const resolved = resolveStaticExpressionWithChecker(expression, checker);
  if (resolved && isStaticJsxProjection(resolved)) {
    return { kind: "static", nodes: [resolved] };
  }
  return { kind: "dynamic", node: expression };
}

function isStaticJsxProjection(
  node: ts.Node,
): node is ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment {
  return (
    ts.isJsxElement(node) ||
    ts.isJsxSelfClosingElement(node) ||
    ts.isJsxFragment(node)
  );
}

function containsSemanticJsx(node: ts.Node, imported: ImportedApi): boolean {
  let found = false;
  const visit = (candidate: ts.Node): void => {
    if (found) return;
    if (ts.isJsxElement(candidate) || ts.isJsxSelfClosingElement(candidate)) {
      const opening = ts.isJsxElement(candidate)
        ? candidate.openingElement
        : candidate;
      if (resolveExportedTag(jsxTagName(opening.tagName), imported)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(candidate, visit);
  };
  visit(node);
  return found;
}

function hasStaticExtensionOverride(attributes: ts.JsxAttributes): boolean {
  return attributes.properties.some(
    (property) =>
      ts.isJsxAttribute(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === "extension",
  );
}

function jsxAttributeExpression(
  attribute: ts.JsxAttribute,
): ts.Expression | null {
  if (
    !attribute.initializer ||
    !ts.isJsxExpression(attribute.initializer) ||
    !attribute.initializer.expression
  ) {
    return null;
  }
  return unwrapExpression(attribute.initializer.expression);
}

function isLikelyTranslationExpression(expression: ts.Expression): boolean {
  const value = unwrapExpression(expression);
  if (!ts.isCallExpression(value)) return false;
  const callee = unwrapExpression(value.expression as ts.Expression);
  if (ts.isIdentifier(callee)) {
    return (
      callee.text === "t" ||
      callee.text === "translate" ||
      callee.text === "formatMessage"
    );
  }
  if (ts.isPropertyAccessExpression(callee)) {
    return (
      callee.name.text === "t" ||
      callee.name.text === "translate" ||
      callee.name.text === "formatMessage"
    );
  }
  return false;
}

function findJsxAttribute(
  attributes: ts.JsxAttributes,
  name: string,
): ts.JsxAttribute | null {
  return (
    attributes.properties.find(
      (property): property is ts.JsxAttribute =>
        ts.isJsxAttribute(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === name,
    ) ?? null
  );
}

function readStaticJsxStringAttributeWithChecker(
  attribute: ts.JsxAttribute,
  checker: ts.TypeChecker,
): string | null {
  if (!attribute.initializer) return null;
  if (ts.isStringLiteral(attribute.initializer))
    return attribute.initializer.text;
  if (
    ts.isJsxExpression(attribute.initializer) &&
    attribute.initializer.expression
  ) {
    return readStaticStringExpressionWithChecker(
      attribute.initializer.expression,
      checker,
    );
  }
  return null;
}

function readStaticStringExpressionWithChecker(
  expression: ts.Expression,
  checker: ts.TypeChecker,
): string | null {
  const resolved = resolveStaticExpressionWithChecker(expression, checker);
  if (
    resolved &&
    (ts.isStringLiteral(resolved) ||
      ts.isNoSubstitutionTemplateLiteral(resolved))
  ) {
    return resolved.text;
  }
  return null;
}

function resolveStaticExpressionWithChecker(
  expression: ts.Expression,
  checker: ts.TypeChecker,
  seen: Set<ts.Symbol> = new Set(),
): ts.Expression | null {
  const current = unwrapExpression(expression);
  if (!ts.isIdentifier(current)) return current;

  let symbol = checker.getSymbolAtLocation(current);
  if (!symbol) return current;
  if (symbol.flags & ts.SymbolFlags.Alias) {
    symbol = checker.getAliasedSymbol(symbol);
  }
  if (seen.has(symbol)) return null;

  const nextSeen = new Set(seen);
  nextSeen.add(symbol);
  for (const declaration of symbol.declarations ?? []) {
    if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      return resolveStaticExpressionWithChecker(
        declaration.initializer,
        checker,
        nextSeen,
      );
    }
    if (ts.isBindingElement(declaration) && declaration.initializer) {
      return resolveStaticExpressionWithChecker(
        declaration.initializer,
        checker,
        nextSeen,
      );
    }
  }
  return current;
}

function findObjectProperty(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.PropertyAssignment | ts.ShorthandPropertyAssignment | null {
  for (const property of object.properties) {
    if (
      !ts.isPropertyAssignment(property) &&
      !ts.isShorthandPropertyAssignment(property)
    ) {
      continue;
    }
    const propertyName = property.name;
    const text =
      ts.isIdentifier(propertyName) ||
      ts.isStringLiteral(propertyName) ||
      ts.isNumericLiteral(propertyName)
        ? propertyName.text
        : null;
    if (text === name) return property;
  }
  return null;
}

function readStaticObjectPropertyString(
  property: ts.PropertyAssignment | ts.ShorthandPropertyAssignment,
  checker: ts.TypeChecker,
): string | null {
  if (ts.isPropertyAssignment(property)) {
    return readStaticStringExpressionWithChecker(property.initializer, checker);
  }
  return readStaticStringExpressionWithChecker(property.name, checker);
}

function readStaticJsxStringAttribute(
  attributes: ts.JsxAttributes,
  name: string,
): string | null {
  const attribute = attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name,
  );
  if (!attribute?.initializer) return null;
  if (ts.isStringLiteral(attribute.initializer))
    return attribute.initializer.text;
  if (
    ts.isJsxExpression(attribute.initializer) &&
    attribute.initializer.expression
  ) {
    const expression = unwrapExpression(attribute.initializer.expression);
    if (
      ts.isStringLiteral(expression) ||
      ts.isNoSubstitutionTemplateLiteral(expression)
    ) {
      return expression.text;
    }
  }
  return null;
}

function sourceMetadata(
  root: string,
  source: ts.SourceFile,
  node: ts.Node,
  component: string,
): CompiledExtensionNode["source"] {
  const start = node.getStart(source);
  const location = source.getLineAndCharacterOfPosition(start);
  const line = source.text.split(/\r?\n/)[location.line]?.trim();
  return {
    file: path.relative(root, source.fileName),
    component,
    range: {
      start,
      end: node.getEnd(),
      line: location.line + 1,
      column: location.character + 1,
    },
    ...(line
      ? { snippet: line.length > 180 ? `${line.slice(0, 177)}...` : line }
      : {}),
  };
}

function isPotentialComponentTag(tagName: ts.JsxTagNameExpression): boolean {
  return ts.isIdentifier(tagName) && /^[A-Z]/.test(tagName.text);
}

function locationKey(file: string, start: number): string {
  return `${path.resolve(file)}:${start}`;
}
