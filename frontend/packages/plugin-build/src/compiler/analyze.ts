import { walkPluginSource } from "../sourceFiles";
import {
  createCurrentExtensionContract,
  derivePublicExtensionIdentity,
  ExtensionIdentityError,
  isExtensionTargetToken,
  resolveQualifiedExtensionPublicKey,
  standardSurfaceContract,
  standardSurfaceDefinition,
  staticExtensionIdentity,
  type ExtensionTargetToken,
  type PluginExtensionContribution,
  type StandardExtensionSurfaceName,
} from "@plugmatica/core-sdk";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

import type { ScanIssue } from "../types";
import {
  jsxTagName,
  readImportedApis,
  resolveExportedTag,
  unwrapExpression,
  type ImportedApi,
} from "./astHelpers";
import { materializeExtractedSemanticComponents } from "./extractedComponents";
import { analyzePluginNavigation } from "./navigation";
import type {
  CompiledExtensionNode,
  CompiledSdkDefinition,
  CompilerFileResult,
  CompilerSemanticKind,
  PluginCompilerResult,
} from "./types";

type SurfaceRule = {
  surface: StandardExtensionSurfaceName;
  semanticKind: Extract<CompilerSemanticKind, "surface" | "field" | "action">;
  providesNamespace: boolean;
  defaultSemantic?: string;
};

type VisitContext = {
  scope: string | null;
  ancestors: readonly StandardExtensionSurfaceName[];
  /** Route/page identity supplied by build metadata for the current source module. */
  routeIdentity: string | null;
};

/** Manifest page identity supplied to the compiler for one frontend expose/module. */
export type PluginCompilerPageRoute = {
  /** Stable page key from the source manifest. */
  key: string;
  /** Frontend expose/module name associated with the page. */
  module: string;
};

/** Optional manifest context used while compiling semantic plugin source. */
export type CompilePluginSourceOptions = {
  /** Page routes used as deterministic identity input for page modules. */
  pageRoutes?: readonly PluginCompilerPageRoute[];
};

type StaticEnvironment = {
  strings: Map<string, string>;
  initializers: Map<string, ts.Expression>;
  /** Identifier aliases whose semantic key originates from defineActions(). */
  actionSemantics: Map<string, string>;
};

type IdentityResolution = {
  key: string;
  source: CompiledExtensionNode["identitySource"];
  semanticSourceName?: string;
};

const formFieldNames = [
  "Input",
  "TextArea",
  "InputNumber",
  "Number",
  "Select",
  "Checkbox",
  "Switch",
  "Radio",
  "Slider",
  "Rate",
  "ColorPicker",
  "Mentions",
  "TreeSelect",
  "Cascader",
  "Transfer",
  "Upload",
  "DatePicker",
  "Date",
  "RangePicker",
  "DateTimePicker",
  "TimePicker",
  "TimeRangePicker",
  "NumberRange",
] as const;

const surfaceRules: Record<string, SurfaceRule> = {
  Page: containerRule("page", "page"),
  CollectionPage: containerRule("page", "page"),
  CollectionBlock: containerRule("table", "table"),
  FormBlock: containerRule("form", "form"),
  EditorSheet: containerRule("form", "form"),
  DetailsBlock: containerRule("card", "card"),
  SettingsBlock: containerRule("card", "card"),
  ConfirmDialog: {
    surface: "action",
    semanticKind: "action",
    providesNamespace: false,
  },
  DestructiveConfirmationDialog: containerRule("dialog", "dialog"),
  PageHeader: containerRule("page_header", "header"),
  Dialog: containerRule("dialog", "dialog"),
  Grid: containerRule("grid", "layout"),
  NavMenu: containerRule("nav_menu", "nav-menu"),
  Form: containerRule("form", "form"),
  "Form.Wizard": containerRule("wizard", "wizard"),
  Wizard: containerRule("wizard", "wizard"),
  Card: containerRule("card", "card"),
  DataTable: containerRule("table", "table"),
  Tabs: containerRule("tabs", "tabs"),
  Panel: containerRule("panel", "panel"),
  SettingsSection: containerRule("settings_section", "settings"),
  LineChart: containerRule("chart", "line-chart"),
  AreaChart: containerRule("chart", "area-chart"),
  ColumnChart: containerRule("chart", "column-chart"),
  BarChart: containerRule("chart", "bar-chart"),
  PieChart: containerRule("chart", "pie-chart"),
  DonutChart: containerRule("chart", "donut-chart"),
  ScatterChart: containerRule("chart", "scatter-chart"),
  ComboChart: containerRule("chart", "combo-chart"),
  Sparkline: containerRule("chart", "sparkline"),
  Stat: containerRule("metric", "metric"),
  SlotFrame: containerRule("slot_frame", "slot-frame"),
  ExtensionSlot: containerRule("slot", "slot"),
  ExtensionSlotContainer: containerRule("slot_container", "slot-container"),
  Button: {
    surface: "action",
    semanticKind: "action",
    providesNamespace: false,
  },
  ...Object.fromEntries(
    formFieldNames.map((name) => [
      `Form.${name}`,
      {
        surface: "field",
        semanticKind: "field",
        providesNamespace: false,
      } satisfies SurfaceRule,
    ]),
  ),
  ...Object.fromEntries(
    [
      "FormInput",
      "FormTextArea",
      "FormInputNumber",
      "FormSelect",
      "FormCheckbox",
      "FormSwitch",
      "FormRadio",
      "FormSlider",
      "FormRate",
      "FormColorPicker",
      "FormMentions",
      "FormTreeSelect",
      "FormCascader",
      "FormTransfer",
      "FormUpload",
      "FormDatePicker",
      "FormRangePicker",
      "FormDateTimePicker",
      "FormTimePicker",
      "FormTimeRangePicker",
      "FormNumberRange",
    ].map((name) => [
      name,
      {
        surface: "field",
        semanticKind: "field",
        providesNamespace: false,
      } satisfies SurfaceRule,
    ]),
  ),
};

const childTags = new Map<string, CompilerSemanticKind>([
  ["Form.Step", "wizard-step"],
  ["Wizard.Step", "wizard-step"],
  ["WizardStep", "wizard-step"],
  ["Tabs.Item", "tab-item"],
  ["TabsItem", "tab-item"],
]);

function containerRule(
  surface: StandardExtensionSurfaceName,
  defaultSemantic: string,
): SurfaceRule {
  return {
    surface,
    semanticKind: "surface",
    providesNamespace: true,
    defaultSemantic,
  };
}

/**
 * Compiles all semantic Plugmatica TSX/JSX in a source tree into one deterministic intermediate representation.
 * This function has no baseline/registry/installed-plugin inputs by design, so historical state cannot influence the Current Extension Contract.
 *
 * @param sourceDir - Root directory containing plugin frontend source files.
 * @param options - Optional manifest page-route context used for deterministic page identity.
 * @returns The complete semantic compiler result for the current source snapshot.
 */
export function compilePluginSource(
  sourceDir: string,
  options: CompilePluginSourceOptions = {},
): PluginCompilerResult {
  const root = path.resolve(sourceDir);
  const files = walkPluginSource(root)
    .filter(
      (file) =>
        /\.(?:[cm]?[jt]sx?)$/.test(file) && !/\.d\.[cm]?[jt]s$/.test(file),
    )
    .sort((left, right) => left.localeCompare(right));

  const program = ts.createProgram({
    rootNames: files,
    options: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.Preserve,
      allowJs: true,
      checkJs: false,
      skipLibCheck: true,
      noEmit: true,
    },
  });
  const checker = program.getTypeChecker();
  const fileResults = files.map((file) =>
    compileSourceFile(
      root,
      file,
      program.getSourceFile(file),
      checker,
      routeIdentityForFile(root, file, options.pageRoutes ?? []),
    ),
  );
  const extractedComponentNodes = materializeExtractedSemanticComponents({
    root,
    program,
    checker,
    files: fileResults,
  });
  const nodes = [
    ...fileResults.flatMap((file) =>
      file.nodes.filter((node) => !node.templateOnly),
    ),
    ...extractedComponentNodes,
  ];
  const sdkDefinitions = fileResults.flatMap((file) => file.sdkDefinitions);
  const issues = fileResults.flatMap((file) => file.issues);

  validateDuplicateIdentities(nodes, issues);
  validateAmbiguousContainers(nodes, issues);

  const surfaceMap = new Map<
    string,
    ReturnType<typeof standardSurfaceDefinition>
  >();
  for (const node of nodes) {
    if (!node.emitsSurface) continue;
    const identity = `${node.surface}:${node.key}`;
    if (surfaceMap.has(identity)) continue;

    const generatedSurface = standardSurfaceDefinition(node.surface, node.key, {
      generated: true,
      component: node.source.component,
      compiler: "semantic-jsx",
    });
    surfaceMap.set(identity, {
      ...generatedSurface,
      points: generatedSurface.points.map((point) => {
        const anchorMetadata = compiledOwnerAnchors(node, point.key, nodes);
        return {
          ...point,
          ...(anchorMetadata.anchors.length > 0
            ? { ownerAnchors: anchorMetadata.anchors }
            : {}),
          ...(anchorMetadata.complete ? { ownerAnchorsComplete: true } : {}),
        };
      }),
    });
  }

  const surfaces = [...surfaceMap.values()].sort(
    (left, right) =>
      left.surface.localeCompare(right.surface) ||
      left.key.localeCompare(right.key),
  );
  const contributions = materializeTypedContributions(sdkDefinitions, issues);

  return {
    root,
    files: fileResults,
    nodes: [...nodes].sort(compareNodes),
    sdkDefinitions: [...sdkDefinitions].sort(compareSdkDefinitions),
    surfaces,
    contributions,
    issues: sortIssues(issues),
    currentExtensionContract: createCurrentExtensionContract({ surfaces }),
  };
}

function compileSourceFile(
  root: string,
  file: string,
  programSource: ts.SourceFile | undefined,
  checker: ts.TypeChecker,
  routeIdentity: string | null,
): CompilerFileResult {
  const sourceText = fs.readFileSync(file, "utf8");
  const source =
    programSource ??
    ts.createSourceFile(
      file,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      scriptKindFor(file),
    );
  const imported = readImportedApis(source, [
    "@plugmatica/ui-kit",
    "@plugmatica/data-viz",
    "@plugmatica/blocks",
  ]);
  const pluginSdk = readImportedApis(source, ["@plugmatica/plugin-sdk"]);
  const environment = readStaticEnvironment(source, pluginSdk);
  const relativeFile = path.relative(root, file);
  const nodes: CompiledExtensionNode[] = [];
  const issues: ScanIssue[] = [];
  issues.push(...analyzePluginNavigation(source, relativeFile, checker));
  const sdkDefinitions = discoverSdkDefinitions(
    source,
    relativeFile,
    pluginSdk,
    checker,
    issues,
  );

  const visit = (
    node: ts.Node,
    context: VisitContext,
    configuredTag?: string,
    configuredSource?: ts.ObjectLiteralExpression,
  ): void => {
    // Static semantic definitions (columns/items/render callbacks) are analysed
    // when referenced from a semantic JSX prop, so they inherit that public
    // scope. Scanning them eagerly from a declaration would manufacture an
    // incorrect root scope. React component declarations remain traversable.
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const initializer = unwrapExpression(node.initializer);
      if (
        ts.isArrayLiteralExpression(initializer) ||
        ts.isObjectLiteralExpression(initializer)
      ) {
        return;
      }
      if (
        (ts.isArrowFunction(initializer) ||
          ts.isFunctionExpression(initializer)) &&
        ts.isIdentifier(node.name) &&
        !/^[A-Z]/.test(node.name.text)
      ) {
        return;
      }
    }

    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const localTag = jsxTagName(opening.tagName);
      const exportedTag =
        configuredTag ??
        (localTag ? resolveExportedTag(localTag, imported) : null);
      const rule = exportedTag ? surfaceRules[exportedTag] : undefined;
      const childKind = exportedTag ? childTags.get(exportedTag) : undefined;
      const extensionsAttribute = findAttribute(
        opening.attributes,
        "extensions",
      );
      const location = sourceLocation(
        source,
        relativeFile,
        configuredSource ?? opening,
        configuredSource
          ? `Blocks.${exportedTag}`
          : (exportedTag ?? localTag ?? "<unknown>"),
      );
      let childContext = context;
      let resolvedRootIdentity: string | null = null;
      const delegatedAttributes = new Set<string>();
      const visitDefinition = (
        object: ts.ObjectLiteralExpression,
        tag: string,
        owner: VisitContext,
      ) => {
        const attributes = blockObjectAttributes(object);
        const synthetic = ts.factory.createJsxSelfClosingElement(
          ts.factory.createIdentifier(tag),
          undefined,
          attributes,
        );
        ts.setTextRange(synthetic, object);
        visit(synthetic, owner, tag, object);
      };
      const visitConfiguration = (name: string, tag: string) => {
        delegatedAttributes.add(name);
        const attribute = findAttribute(opening.attributes, name);
        const expression = attribute && jsxAttributeExpression(attribute);
        const object =
          expression &&
          resolveStaticExpression(expression, environment.initializers);
        if (!object || !ts.isObjectLiteralExpression(object)) {
          issues.push(
            issueAt(
              location,
              "dynamic_block_configuration",
              `${exportedTag}.${name} must be a static local object so nested extension contracts can be compiled.`,
              "Keep structure local; use dynamic values, predicates and callbacks inside it.",
            ),
          );
          return;
        }
        validateBlockObjectSpreads(object, source, location, issues);
        visitDefinition(object, tag, childContext);
      };
      const visitFields = () => {
        delegatedAttributes.add("fields");
        const attribute = findAttribute(opening.attributes, "fields");
        const expression = attribute && jsxAttributeExpression(attribute);
        const array =
          expression &&
          resolveStaticExpression(expression, environment.initializers);
        if (!array || !ts.isArrayLiteralExpression(array)) {
          issues.push(
            issueAt(
              location,
              "dynamic_block_fields",
              `${exportedTag}.fields must be a static local array.`,
              "Use stable name/kind values and hidden/disabled flags, not array filtering or a runtime factory.",
            ),
          );
          return;
        }
        const names = new Set<string>();
        for (const element of array.elements) {
          const object = resolveStaticExpression(
            element,
            environment.initializers,
          );
          if (!object || !ts.isObjectLiteralExpression(object)) {
            issues.push(
              issueAt(
                location,
                "dynamic_block_field",
                "Each field must be a static local object.",
                "Keep each descriptor local to its owning form.",
              ),
            );
            continue;
          }
          if (object.properties.some(ts.isSpreadAssignment)) {
            issues.push(
              issueAt(
                location,
                "spread_block_field",
                "Field descriptors cannot spread opaque identity-bearing properties.",
                "Declare name, kind and control props directly; share validation functions instead.",
              ),
            );
            continue;
          }
          const kind = readObjectStaticString(object, ["kind"], environment);
          const name = readObjectStaticString(object, ["name"], environment);
          const fieldTags: Record<string, string> = {
            text: "Form.Input",
            textarea: "Form.TextArea",
            number: "Form.InputNumber",
            select: "Form.Select",
            checkbox: "Form.Checkbox",
            switch: "Form.Switch",
            date: "Form.DatePicker",
            datetime: "Form.DateTimePicker",
            time: "Form.TimePicker",
            slider: "Form.Slider",
          };
          if (!kind || !fieldTags[kind]) {
            issues.push(
              issueAt(
                location,
                "unsupported_block_field",
                "Field kind must be a supported static literal.",
                "Use one of the FieldDefinition kinds; custom JSX belongs in extraFields.",
              ),
            );
            continue;
          }
          if (name && names.has(name)) {
            issues.push(
              issueAt(
                location,
                "duplicate_block_field",
                `Duplicate field name '${name}'.`,
                "Hidden fields still need unique stable names.",
              ),
            );
          }
          if (name) names.add(name);
          visitDefinition(object, fieldTags[kind]!, childContext);
        }
      };

      if ((rule || childKind) && extensionsAttribute) {
        issues.push(
          issueAt(
            location,
            "semantic_extensions_opt_out_removed",
            `${exportedTag ?? localTag ?? "This semantic component"} is extensible by construction; the extensions prop is not part of the platform contract.`,
            "Use the semantic component normally, or use an exported presentational primitive for implementation-only UI.",
          ),
        );
      }

      if (!rule && !childKind && hasExtensionSignal(opening.attributes)) {
        issues.push({
          severity: "error",
          code: "unresolved_extension_component",
          message: `Plugmatica found extension identity metadata on '${localTag ?? "<unknown>"}', but that component is not a recognised Plugmatica semantic component.`,
          file: location.file,
          line: location.range?.line ?? 1,
          column: location.range?.column ?? 1,
          snippet: location.snippet,
          suggestion:
            "Use a semantic Plugmatica UI component, remove the extension metadata, or expose a genuinely custom contract explicitly.",
        });
      }

      if (rule) {
        const identity = resolveSurfaceIdentity({
          rule,
          exportedTag: exportedTag!,
          attributes: opening.attributes,
          context,
          environment,
          source,
          location,
          issues,
        });

        resolvedRootIdentity = identity?.key ?? null;
        if (identity) {
          const compiled = makeSurfaceNode(
            rule,
            exportedTag!,
            identity,
            context,
            location,
          );
          nodes.push(compiled);

          if (rule.providesNamespace) {
            childContext = {
              scope: compiled.key,
              ancestors: [...context.ancestors, rule.surface],
              routeIdentity: context.routeIdentity,
            };
          }

          if (rule.surface === "table") {
            nodes.push(
              ...extractCollectionAnchors({
                semanticKind: "table-column",
                surface: "table",
                point: "columns",
                publicScope: compiled.key,
                attributeNames: ["columns"],
                childKeyProps: ["id", "accessorKey", "key"],
                opening,
                environment,
                source,
                location,
                issues,
              }),
            );
          }

          if (rule.surface === "tabs") {
            nodes.push(
              ...extractCollectionAnchors({
                semanticKind: "tab-item",
                surface: "tabs",
                point: "items",
                publicScope: compiled.key,
                attributeNames: ["items"],
                childKeyProps: ["value", "key", "tabKey"],
                opening,
                environment,
                source,
                location,
                issues,
              }),
            );
          }
        }
        // Explicit legacy actions remain independently addressable even when a
        // surrounding table cannot yet be assigned a namespace. This matches
        // explicit Button identities in renderRowActions during incremental migration.
        if (rule.surface === "table") {
          nodes.push(
            ...extractRowActionSurfaces({
              publicScope: identity?.key ?? context.scope,
              opening,
              environment,
              source,
              location,
              issues,
            }),
          );
        }
      } else if (childKind) {
        const child = resolveChildIdentity(
          childKind,
          exportedTag!,
          opening.attributes,
          context,
          environment,
          source,
          location,
          issues,
        );
        if (child) nodes.push(child);
      }

      const ownsBlockConfiguration = [
        "CollectionPage",
        "CollectionBlock",
        "FormBlock",
        "EditorSheet",
        "SettingsBlock",
      ].includes(exportedTag ?? "");
      if (ownsBlockConfiguration && !resolvedRootIdentity) {
        // Opaque wrappers cannot safely materialize nested object definitions
        // as relative JSX templates. Fail closed instead of publishing orphan fields.
        issues.push(
          issueAt(
            location,
            "unscoped_block_owner",
            "A configured block needs a statically resolved owning namespace.",
            "Give an extracted block root an explicit static extension key, or declare it directly inside its semantic parent.",
          ),
        );
        for (const name of [
          "header",
          "table",
          "form",
          "fields",
          "fieldLayout",
          "actions",
          "empty",
          "rowActions",
          "columns",
        ])
          delegatedAttributes.add(name);
      } else {
        if (exportedTag === "CollectionPage") {
          visitConfiguration("header", "PageHeader");
          visitConfiguration("table", "CollectionBlock");
        }
        if (exportedTag === "SettingsBlock")
          visitConfiguration("form", "FormBlock");
        if (
          exportedTag === "CollectionBlock" &&
          findAttribute(opening.attributes, "empty")
        ) {
          visitConfiguration("empty", "BlockEmptyState");
        }
        if (exportedTag === "BlockEmptyState") {
          nodes.push(
            ...extractStructuredActionSurfaces({
              publicScope: childContext.scope,
              opening,
              environment,
              source,
              location,
              issues,
              singularAttributes: ["primaryAction", "secondaryAction"],
            }),
          );
        }
        if (
          !configuredSource &&
          [
            "CollectionPage",
            "CollectionBlock",
            "FormBlock",
            "EditorSheet",
            "DetailsBlock",
            "SettingsBlock",
            "ConfirmDialog",
            "DestructiveConfirmationDialog",
          ].includes(exportedTag ?? "")
        ) {
          let semanticSeen = false;
          for (const attribute of opening.attributes.properties) {
            if (
              ts.isJsxAttribute(attribute) &&
              [
                "extension",
                "columns",
                "rowActions",
                "actions",
                "fields",
                "fieldLayout",
                "header",
                "table",
                "form",
                "empty",
              ].includes(attribute.name.getText(source))
            )
              semanticSeen = true;
            if (semanticSeen && ts.isJsxSpreadAttribute(attribute)) {
              issues.push(
                issueAt(
                  location,
                  "block_spread_overrides_contract",
                  "A spread after semantic properties can replace the compiled block contract at runtime.",
                  "Put lifecycle spreads first, then declare semantic properties explicitly.",
                ),
              );
            }
          }
        }
        if (exportedTag === "FormBlock" || exportedTag === "EditorSheet") {
          if (findAttribute(opening.attributes, "fieldLayout"))
            visitConfiguration("fieldLayout", "Grid");
          visitFields();
        }
        // Existing standalone PageHeader configurations retain their old compiler
        // behaviour. Only block-owned headers opt into strict descriptor analysis.
        if (
          exportedTag === "Dialog" ||
          exportedTag === "DestructiveConfirmationDialog" ||
          (exportedTag === "PageHeader" && configuredSource) ||
          exportedTag === "FormBlock" ||
          exportedTag === "EditorSheet" ||
          exportedTag === "SettingsSection"
        ) {
          nodes.push(
            ...extractStructuredActionSurfaces({
              publicScope: childContext.scope,
              opening,
              environment,
              source,
              location,
              issues,
              allowLegacyJsx: exportedTag === "SettingsSection",
            }),
          );
        }
      }

      visitJsxAttributeExpressions(
        opening.attributes,
        childContext,
        visit,
        environment,
        delegatedAttributes,
      );

      if (ts.isJsxElement(node)) {
        for (const child of node.children) visit(child, childContext);
      }
      // Attribute expressions have already been visited for both JSX forms.
      // Falling through on a self-closing element scans its props a second time.
      return;
    }

    ts.forEachChild(node, (child) => visit(child, context));
  };

  visit(source, { scope: routeIdentity, ancestors: [], routeIdentity });
  const actionOrigins = new Map<number, CompiledExtensionNode>();
  for (const node of nodes) {
    if (
      (!node.source.component.startsWith("Blocks.") &&
        node.source.component !== "PageHeader.actions" &&
        node.source.component !== "Dialog.actions" &&
        node.source.component !== "SettingsSection.actions" &&
        node.source.component !== "DataTable.rowActions") ||
      !node.runtime ||
      !node.source.range
    )
      continue;
    const previous = actionOrigins.get(node.source.range.start);
    if (previous && previous.key !== node.key) {
      issues.push(
        issueAt(
          node.source,
          node.source.component === "DataTable.rowActions"
            ? "row_actions_shared_between_tables"
            : "block_definition_shared_between_owners",
          "One descriptor object is used in different namespaces; a single object cannot carry two compiled identities.",
          "Keep each definition local to one owner. Share handlers and validation, not identity-bearing objects.",
        ),
      );
    }
    actionOrigins.set(node.source.range.start, node);
  }
  issues.push(
    ...analyzeStaticSemanticInstanceCollections(
      source,
      relativeFile,
      pluginSdk,
      environment,
      nodes,
    ),
  );

  return {
    file: relativeFile,
    absoluteFile: file,
    sourceText,
    nodes,
    sdkDefinitions,
    issues,
  };
}

type StaticMappedCollection = {
  array: ts.ArrayLiteralExpression;
  intentionalRepeatedInstances: boolean;
};

type StaticInstanceAccessor =
  { kind: "item" } | { kind: "property"; name: string };

/**
 * A single JSX declaration inside `.map()` only emits one compiler node, even
 * when a statically-known collection creates several mounted instances. Catch
 * the dangerous case where those known instances resolve to one public surface
 * identity and rely on `instanceKey` to distinguish semantically
 * different items.
 *
 * Runtime/data-driven collections remain valid. Authors can also explicitly
 * mark a compile-time collection with defineRepeatedInstances([...]) when the
 * items genuinely are repeated instances of the same semantic surface.
 */
function analyzeStaticSemanticInstanceCollections(
  source: ts.SourceFile,
  file: string,
  pluginSdk: ImportedApi,
  environment: StaticEnvironment,
  compiledNodes: readonly CompiledExtensionNode[],
): ScanIssue[] {
  const issues: ScanIssue[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "map" &&
        node.arguments.length > 0
      ) {
        const collection = resolveStaticMappedCollection(
          callee.expression,
          environment,
          pluginSdk,
        );
        const callback = unwrapExpression(node.arguments[0] as ts.Expression);
        if (
          collection &&
          !collection.intentionalRepeatedInstances &&
          (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
          callback.parameters.length > 0 &&
          ts.isIdentifier(callback.parameters[0]!.name)
        ) {
          const itemParameter = callback.parameters[0]!.name.text;
          const callbackVisit = (candidate: ts.Node): void => {
            if (
              ts.isJsxElement(candidate) ||
              ts.isJsxSelfClosingElement(candidate)
            ) {
              const opening = ts.isJsxElement(candidate)
                ? candidate.openingElement
                : candidate;
              const openingStart = opening.getStart(source);
              const compiled = compiledNodes.find(
                (entry) =>
                  entry.emitsSurface &&
                  entry.source.range?.start === openingStart,
              );

              if (compiled) {
                const instanceAttribute = findAttribute(
                  opening.attributes,
                  "instanceKey",
                );
                const instanceExpression = instanceAttribute
                  ? jsxAttributeExpression(instanceAttribute)
                  : null;
                const accessor = instanceExpression
                  ? readStaticInstanceAccessor(
                      instanceExpression,
                      itemParameter,
                    )
                  : null;

                if (accessor) {
                  const instances = readStaticCollectionInstanceValues(
                    collection.array,
                    accessor,
                    environment,
                  );
                  const uniqueInstances = [...new Set(instances)];
                  if (uniqueInstances.length > 1) {
                    const location = sourceLocation(
                      source,
                      file,
                      opening,
                      compiled.source.component,
                    );
                    const rendered = uniqueInstances
                      .slice(0, 6)
                      .map((value) => `'${value}'`)
                      .join(", ");
                    const suffix =
                      uniqueInstances.length > 6
                        ? `, +${uniqueInstances.length - 6} more`
                        : "";
                    issues.push(
                      issueAt(
                        location,
                        "static_semantic_instances_share_public_identity",
                        `${uniqueInstances.length} statically-known ${compiled.source.component} instances resolve to public extension identity '${compiled.key}' via instanceKey values ${rendered}${suffix}. These instances are independently enumerable at build time, so sharing one target can unintentionally extend every instance.`,
                        "Give semantically distinct items separate static extension identities. If the items intentionally represent repeated instances of one semantic surface, wrap the compile-time collection in defineRepeatedInstances([...]).",
                      ),
                    );
                  }
                }
              }
            }
            ts.forEachChild(candidate, callbackVisit);
          };
          callbackVisit(callback.body);
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return issues;
}

function resolveStaticMappedCollection(
  expression: ts.Expression,
  environment: StaticEnvironment,
  pluginSdk: ImportedApi,
  seen = new Set<string>(),
  intentionalRepeatedInstances = false,
): StaticMappedCollection | null {
  const current = unwrapExpression(expression);
  if (ts.isIdentifier(current)) {
    if (seen.has(current.text)) return null;
    const initializer = environment.initializers.get(current.text);
    if (!initializer) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(current.text);
    return resolveStaticMappedCollection(
      initializer,
      environment,
      pluginSdk,
      nextSeen,
      intentionalRepeatedInstances,
    );
  }
  if (ts.isArrayLiteralExpression(current)) {
    return { array: current, intentionalRepeatedInstances };
  }
  if (isDefineRepeatedInstancesCall(current, pluginSdk)) {
    const first = current.arguments[0];
    if (!first) return null;
    return resolveStaticMappedCollection(
      first,
      environment,
      pluginSdk,
      seen,
      true,
    );
  }
  return null;
}

function isDefineRepeatedInstancesCall(
  expression: ts.Expression,
  imported: ImportedApi,
): expression is ts.CallExpression {
  const current = unwrapExpression(expression);
  if (!ts.isCallExpression(current)) return false;
  const callee = unwrapExpression(current.expression);
  if (ts.isIdentifier(callee)) {
    return imported.named.get(callee.text) === "defineRepeatedInstances";
  }
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression)
  ) {
    return (
      imported.namespaces.has(callee.expression.text) &&
      callee.name.text === "defineRepeatedInstances"
    );
  }
  return false;
}

function readStaticInstanceAccessor(
  expression: ts.Expression,
  itemParameter: string,
): StaticInstanceAccessor | null {
  const current = unwrapExpression(expression);
  if (ts.isIdentifier(current) && current.text === itemParameter) {
    return { kind: "item" };
  }
  if (
    ts.isPropertyAccessExpression(current) &&
    ts.isIdentifier(unwrapExpression(current.expression)) &&
    (unwrapExpression(current.expression) as ts.Identifier).text ===
      itemParameter
  ) {
    return { kind: "property", name: current.name.text };
  }
  if (
    ts.isElementAccessExpression(current) &&
    ts.isIdentifier(unwrapExpression(current.expression)) &&
    (unwrapExpression(current.expression) as ts.Identifier).text ===
      itemParameter &&
    current.argumentExpression
  ) {
    const argument = unwrapExpression(current.argumentExpression);
    if (
      ts.isStringLiteral(argument) ||
      ts.isNoSubstitutionTemplateLiteral(argument)
    ) {
      return { kind: "property", name: argument.text };
    }
  }
  return null;
}

function readStaticCollectionInstanceValues(
  array: ts.ArrayLiteralExpression,
  accessor: StaticInstanceAccessor,
  environment: StaticEnvironment,
): string[] {
  const values: string[] = [];
  for (const element of array.elements) {
    const resolved = resolveStaticExpression(
      element as ts.Expression,
      environment.initializers,
    );
    if (!resolved) continue;
    if (accessor.kind === "item") {
      const value = evaluateStaticString(resolved, environment.strings);
      if (value) values.push(value);
      continue;
    }
    if (!ts.isObjectLiteralExpression(resolved)) continue;
    const value = readObjectStaticString(
      resolved,
      [accessor.name],
      environment,
    );
    if (value) values.push(value);
  }
  return values;
}

function discoverSdkDefinitions(
  source: ts.SourceFile,
  file: string,
  imported: ImportedApi,
  checker: ts.TypeChecker,
  issues: ScanIssue[],
): CompiledSdkDefinition[] {
  const result: CompiledSdkDefinition[] = [];
  const helpers = new Set<CompiledSdkDefinition["helper"]>([
    "defineActions",
    "defineExtension",
    "defineWorkflowNode",
    "defineProvider",
    "defineEventHandler",
    "defineOperationHook",
  ]);

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const helper = resolveImportedCallName(node.expression, imported);
      if (helper && helpers.has(helper as CompiledSdkDefinition["helper"])) {
        const definition: CompiledSdkDefinition = {
          helper: helper as CompiledSdkDefinition["helper"],
          source: sourceLocation(source, file, node, helper),
        };

        const argument = node.arguments[0]
          ? unwrapExpression(node.arguments[0])
          : null;
        if (
          helper === "defineActions" &&
          argument &&
          ts.isObjectLiteralExpression(argument)
        ) {
          const keys = argument.properties.flatMap((property) => {
            if (
              ts.isPropertyAssignment(property) ||
              ts.isMethodDeclaration(property) ||
              ts.isShorthandPropertyAssignment(property)
            ) {
              const key = propertyNameText(property.name);
              return key ? [semanticIdentifier(key)] : [];
            }
            return [];
          });
          definition.semanticKeys = [...new Set(keys)].sort((a, b) =>
            a.localeCompare(b),
          );
        } else if (helper === "defineWorkflowNode") {
          if (!argument || !ts.isObjectLiteralExpression(argument)) {
            issues.push(
              issueAt(
                definition.source,
                "dynamic_workflow_node_definition",
                "defineWorkflowNode() requires one statically inspectable object; computed/spread node identities cannot be packaged.",
                "Declare nodeType, module, catalog/renderer facets and editableFields in a local object literal.",
              ),
            );
          } else {
            const parsed = readWorkflowNodeDefinition(
              argument,
              definition.source,
              issues,
            );
            if (parsed) {
              definition.workflowNode = parsed.workflowNode;
              definition.contribution = parsed.contribution;
            }
          }
        } else if (argument && ts.isObjectLiteralExpression(argument)) {
          const target = objectProperty(argument, "target");
          if (target) {
            definition.targetExpression = target.initializer.getText(source);
            const resolvedTarget = readTypedTargetToken(
              checker,
              target.initializer,
            );
            if (resolvedTarget) definition.target = resolvedTarget;
          }

          const moduleProperty = objectProperty(argument, "module");
          if (
            moduleProperty &&
            !staticStringExpression(moduleProperty.initializer)
          ) {
            issues.push({
              severity: "error",
              code: "dynamic_extension_module",
              message: `${helper}() needs a stable module expose name; runtime-computed module names cannot be packaged.`,
              file,
              line: definition.source.range?.line ?? 1,
              column: definition.source.range?.column ?? 1,
              snippet: definition.source.snippet,
              suggestion:
                'Use a literal such as module: "./CustomerDocuments" and declare the same expose in manifest.frontend.exposes.',
            });
          }
          const contributionProperty = objectProperty(argument, "contribution");
          if (
            contributionProperty &&
            !staticStringExpression(contributionProperty.initializer)
          ) {
            issues.push({
              severity: "error",
              code: "dynamic_contribution_identity",
              message: `${helper}() cannot use a runtime value as a contribution identity.`,
              file,
              line: definition.source.range?.line ?? 1,
              column: definition.source.range?.column ?? 1,
              snippet: definition.source.snippet,
              suggestion:
                "Use a short static semantic name, or omit contribution and let Plugmatica derive it from the stable module expose.",
            });
          }

          const contribution = readContributionMetadata(argument, source);
          if (contribution) {
            definition.contribution = contribution;
            if (!definition.target) {
              issues.push({
                severity: "error",
                code: "unresolved_typed_extension_target",
                message:
                  `${helper}() declares module '${contribution.module}' but its target is not a statically resolvable ` +
                  "Plugmatica extension target token. Use extensionTarget.*() for capability targeting or a generated direct target when provider identity is intentional.",
                file,
                line: definition.source.range?.line ?? 1,
                column: definition.source.range?.column ?? 1,
                snippet: definition.source.snippet,
                suggestion:
                  "Use extensionTarget.ui/operation/event/provider with a public contract selector, or pass a generated direct target token when the concrete provider is intentionally coupled.",
              });
            }
          }
        }
        result.push(definition);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

/** Parse UI declarations from syntax, never from executable plugin code. */
function readWorkflowNodeDefinition(
  object: ts.ObjectLiteralExpression,
  location: CompiledSdkDefinition["source"],
  issues: ScanIssue[],
): Pick<CompiledSdkDefinition, "workflowNode" | "contribution"> | null {
  const fail = (code: string, message: string, suggestion?: string) =>
    issues.push(issueAt(location, code, message, suggestion));
  if (object.properties.some((property) => ts.isSpreadAssignment(property))) {
    fail(
      "workflow_node_dynamic_spread",
      "defineWorkflowNode() cannot spread opaque identity or facet declarations.",
      "Declare nodeType, module, facets and editableFields directly in one static object.",
    );
    return null;
  }
  const nodeType = optionalStaticString(
    objectProperty(object, "nodeType")?.initializer,
  );
  const module = optionalStaticString(
    objectProperty(object, "module")?.initializer,
  );
  if (
    !nodeType ||
    !/^[a-z0-9][a-z0-9._-]*:action:[a-z0-9][a-z0-9._-]*$/.test(nodeType)
  ) {
    fail(
      "invalid_workflow_node_type",
      "defineWorkflowNode() requires a literal lowercase '<plugin>:action:<operation>' nodeType.",
      "Use the stable nodeType from your plugin's compiled Rust WorkflowAction descriptor.",
    );
  }
  if (!module || !/^\.\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(module)) {
    fail(
      "invalid_workflow_node_module",
      `Workflow node '${nodeType ?? "<unknown>"}' needs a literal './...' exposed module.`,
      "Use module: './nodes/MyAction' and add it to manifest.frontend.exposes.",
    );
  }
  const catalog = objectProperty(object, "catalog")?.initializer;
  const catalogObject = catalog ? unwrapExpression(catalog) : undefined;
  if (
    catalog &&
    (!catalogObject ||
      !ts.isObjectLiteralExpression(catalogObject) ||
      catalogObject.properties.some(ts.isSpreadAssignment))
  ) {
    fail(
      "dynamic_workflow_node_catalog",
      `Workflow node '${nodeType ?? "<unknown>"}' catalog must be an object literal without spreads.`,
    );
  }
  const catalogKeys: string[] = [];
  if (catalogObject && ts.isObjectLiteralExpression(catalogObject)) {
    for (const property of [
      "titleKey",
      "descriptionKey",
      "categoryKey",
    ] as const) {
      const entry = objectProperty(catalogObject, property);
      if (entry) {
        const key = staticStringExpression(entry.initializer);
        if (!key || key.includes(":") || !/^[A-Za-z0-9._-]{1,160}$/.test(key)) {
          fail(
            "invalid_workflow_catalog_key",
            `Workflow node '${nodeType ?? "<unknown>"}' has invalid or dynamic catalog.${property}.`,
            "Declare an owner-local i18n message key as a literal string.",
          );
        } else {
          catalogKeys.push(key);
        }
      } else if (property === "titleKey") {
        fail(
          "missing_workflow_catalog_title",
          `Workflow node '${nodeType ?? "<unknown>"}' catalog requires titleKey.`,
        );
      }
    }
    const icon = objectProperty(catalogObject, "icon");
    if (icon && !staticStringExpression(icon.initializer)) {
      fail(
        "dynamic_workflow_catalog_icon",
        `Workflow node '${nodeType ?? "<unknown>"}' catalog.icon must be a static string.`,
      );
    }
    const keywords = objectProperty(catalogObject, "keywords");
    if (keywords && !readStaticStringArray(keywords.initializer)) {
      fail(
        "dynamic_workflow_catalog_keywords",
        `Workflow node '${nodeType ?? "<unknown>"}' catalog.keywords must be an array of literal strings.`,
      );
    }
  }
  const facets = [
    ...(catalog ? ["catalog" as const] : []),
    ...(objectProperty(object, "editor") || objectProperty(object, "loadEditor")
      ? ["editor" as const]
      : []),
    ...(objectProperty(object, "presentation") ||
    objectProperty(object, "loadPresentation")
      ? ["presentation" as const]
      : []),
  ];
  if (facets.length === 0)
    fail(
      "empty_workflow_node",
      `Workflow node '${nodeType ?? "<unknown>"}' needs at least one catalog/editor/presentation facet.`,
    );
  if (
    objectProperty(object, "editor") &&
    objectProperty(object, "loadEditor")
  ) {
    fail(
      "ambiguous_workflow_editor",
      `Workflow node '${nodeType ?? "<unknown>"}' cannot declare both editor and loadEditor.`,
    );
  }
  if (
    objectProperty(object, "presentation") &&
    objectProperty(object, "loadPresentation")
  ) {
    fail(
      "ambiguous_workflow_presentation",
      `Workflow node '${nodeType ?? "<unknown>"}' cannot declare both presentation and loadPresentation.`,
    );
  }
  const fieldsProperty = objectProperty(object, "editableFields");
  const editableFields = fieldsProperty
    ? readStaticStringArray(fieldsProperty.initializer)
    : [];
  if (
    !editableFields ||
    new Set(editableFields).size !== editableFields.length ||
    editableFields.some(
      (field) =>
        !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(field) ||
        field
          .split(".")
          .some((part) =>
            ["__proto__", "prototype", "constructor"].includes(part),
          ),
    )
  ) {
    fail(
      "invalid_workflow_node_fields",
      `Workflow node '${nodeType ?? "<unknown>"}' editableFields must be unique static safe dot paths.`,
    );
  }
  const versionProperty = objectProperty(object, "contractVersion");
  const contractVersion = optionalStaticNumber(versionProperty?.initializer);
  if (
    versionProperty &&
    (!Number.isInteger(contractVersion) || (contractVersion ?? 0) < 1)
  ) {
    fail(
      "invalid_workflow_contract_version",
      `Workflow node '${nodeType ?? "<unknown>"}' contractVersion must be an integer literal >= 1.`,
    );
  }
  const orderProperty = objectProperty(object, "order");
  const order = optionalStaticNumber(orderProperty?.initializer);
  if (orderProperty && (order === undefined || !Number.isFinite(order))) {
    fail(
      "invalid_workflow_node_order",
      `Workflow node '${nodeType ?? "<unknown>"}' order must be a finite numeric literal.`,
    );
  }
  if (!nodeType || !module || !editableFields || facets.length === 0)
    return null;
  return {
    workflowNode: {
      nodeType,
      points: facets,
      editableFields,
      catalogKeys,
      ...(contractVersion !== undefined ? { contractVersion } : {}),
    },
    contribution: { module, ...(order !== undefined ? { order } : {}) },
  };
}

function objectProperty(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.PropertyAssignment | undefined {
  return object.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) &&
      propertyNameText(property.name) === name,
  );
}

function readTypedTargetToken(
  checker: ts.TypeChecker,
  expression: ts.Expression,
): ExtensionTargetToken | null {
  const type = checker.getTypeAtLocation(expression);
  const kind = literalStringProperty(checker, type, expression, "__pmTarget");
  const resolution = literalStringProperty(
    checker,
    type,
    expression,
    "resolution",
  );
  const capabilityResolved = resolution === "capability";
  const plugin = capabilityResolved
    ? null
    : literalStringProperty(checker, type, expression, "plugin");
  const pluginVersion = capabilityResolved
    ? null
    : literalStringProperty(checker, type, expression, "pluginVersion");
  const required = capabilityResolved
    ? literalBooleanProperty(checker, type, expression, "required")
    : null;
  const contractType = propertyType(checker, type, expression, "contract");
  const contractId = contractType
    ? literalStringProperty(checker, contractType, expression, "id")
    : null;
  const contractVersion = contractType
    ? literalStringProperty(checker, contractType, expression, "version")
    : null;
  if (
    !kind ||
    !contractId ||
    !contractVersion ||
    (capabilityResolved ? required === null : !plugin || !pluginVersion)
  )
    return null;

  const owner = capabilityResolved
    ? { resolution: "capability" as const, required: required! }
    : { plugin: plugin!, pluginVersion: pluginVersion! };

  let candidate: unknown;
  if (kind === "ui") {
    candidate = {
      __pmTarget: kind,
      ...owner,
      surface: literalStringProperty(checker, type, expression, "surface"),
      key: literalStringProperty(checker, type, expression, "key"),
      point: literalStringProperty(checker, type, expression, "point"),
      ownerAnchors: literalStringArrayProperty(
        checker,
        type,
        expression,
        "ownerAnchors",
      ),
      ownerAnchorsComplete: literalBooleanProperty(
        checker,
        type,
        expression,
        "ownerAnchorsComplete",
      ),
      contract: { id: contractId, version: contractVersion },
    };
  } else if (kind === "operation") {
    candidate = {
      __pmTarget: kind,
      ...owner,
      surface: literalStringProperty(checker, type, expression, "surface"),
      key: literalStringProperty(checker, type, expression, "key"),
      operation: literalStringProperty(checker, type, expression, "operation"),
      contract: { id: contractId, version: contractVersion },
    };
  } else if (kind === "event") {
    candidate = {
      __pmTarget: kind,
      ...owner,
      event: literalStringProperty(checker, type, expression, "event"),
      contract: { id: contractId, version: contractVersion },
    };
  } else if (kind === "provider") {
    candidate = {
      __pmTarget: kind,
      ...owner,
      provider: literalStringProperty(checker, type, expression, "provider"),
      contract: { id: contractId, version: contractVersion },
    };
  } else {
    return null;
  }
  return isExtensionTargetToken(candidate) ? candidate : null;
}

function propertyType(
  checker: ts.TypeChecker,
  type: ts.Type,
  location: ts.Node,
  name: string,
): ts.Type | null {
  const symbol = type.getProperty(name);
  return symbol ? checker.getTypeOfSymbolAtLocation(symbol, location) : null;
}

function literalStringProperty(
  checker: ts.TypeChecker,
  type: ts.Type,
  location: ts.Node,
  name: string,
): string | null {
  const valueType = propertyType(checker, type, location, name);
  if (!valueType) return null;
  if (valueType.isStringLiteral()) return valueType.value;
  if (valueType.isUnion()) {
    const literals = valueType.types.filter((candidate) =>
      candidate.isStringLiteral(),
    );
    if (literals.length === 1) return literals[0]!.value;
  }
  return null;
}

function literalStringArrayProperty(
  checker: ts.TypeChecker,
  type: ts.Type,
  location: ts.Node,
  name: string,
): string[] | undefined {
  const valueType = propertyType(checker, type, location, name);
  if (!valueType || !checker.isTupleType(valueType)) return undefined;
  const tupleArguments = checker.getTypeArguments(
    valueType as ts.TypeReference,
  );
  if (tupleArguments.length > 0) {
    const values = tupleArguments.flatMap((candidate) =>
      candidate.isStringLiteral() ? [candidate.value] : [],
    );
    return values.length === tupleArguments.length ? values : undefined;
  }
  return undefined;
}

function literalBooleanProperty(
  checker: ts.TypeChecker,
  type: ts.Type,
  location: ts.Node,
  name: string,
): boolean | undefined {
  const valueType = propertyType(checker, type, location, name);
  if (!valueType) return undefined;
  if (valueType.flags & ts.TypeFlags.BooleanLiteral) {
    return (
      (valueType as unknown as { intrinsicName?: string }).intrinsicName ===
      "true"
    );
  }
  return undefined;
}

function readContributionMetadata(
  object: ts.ObjectLiteralExpression,
  source: ts.SourceFile,
): CompiledSdkDefinition["contribution"] | undefined {
  const moduleProperty = objectProperty(object, "module");
  if (!moduleProperty) return undefined;
  const module = staticStringExpression(moduleProperty.initializer);
  if (!module) return undefined;

  const contribution = optionalStaticString(
    objectProperty(object, "contribution")?.initializer,
  );
  const order = optionalStaticNumber(
    objectProperty(object, "order")?.initializer,
  );
  const label = optionalStaticNullableString(
    objectProperty(object, "label")?.initializer,
  );
  const labelKey = optionalStaticNullableString(
    objectProperty(object, "labelKey")?.initializer,
  );
  const requiredScope = optionalStaticNullableString(
    objectProperty(object, "requiredScope")?.initializer,
  );
  const metadata = optionalStaticRecord(
    objectProperty(object, "metadata")?.initializer,
    source,
  );
  const declaredPhases = readStaticStringArray(
    objectProperty(object, "phases")?.initializer,
  )?.filter(
    (phase): phase is "before" | "after" | "error" | "finally" =>
      phase === "before" ||
      phase === "after" ||
      phase === "error" ||
      phase === "finally",
  );
  const inferredPhases = (
    ["before", "after", "error", "finally"] as const
  ).filter((phase) =>
    object.properties.some((property) =>
      "name" in property && property.name
        ? propertyNameText(property.name) === phase
        : false,
    ),
  );
  const phases = declaredPhases ?? inferredPhases;

  return {
    module,
    ...(contribution !== undefined ? { contribution } : {}),
    ...(order !== undefined ? { order } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(labelKey !== undefined ? { labelKey } : {}),
    ...(requiredScope !== undefined ? { requiredScope } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
    ...(phases && phases.length > 0 ? { phases } : {}),
  };
}

function staticStringExpression(expression: ts.Expression): string | null {
  const value = unwrapExpression(expression);
  if (
    ts.isStringLiteralLike(value) ||
    ts.isNoSubstitutionTemplateLiteral(value)
  ) {
    return value.text.trim() || null;
  }
  return null;
}

function optionalStaticString(
  expression: ts.Expression | undefined,
): string | undefined {
  if (!expression) return undefined;
  return staticStringExpression(expression) ?? undefined;
}

function optionalStaticNumber(
  expression: ts.Expression | undefined,
): number | undefined {
  if (!expression) return undefined;
  const value = unwrapExpression(expression);
  return ts.isNumericLiteral(value) ? Number(value.text) : undefined;
}

function optionalStaticNullableString(
  expression: ts.Expression | undefined,
): string | null | undefined {
  if (!expression) return undefined;
  const value = unwrapExpression(expression);
  if (value.kind === ts.SyntaxKind.NullKeyword) return null;
  return staticStringExpression(value) ?? undefined;
}

function readStaticStringArray(
  expression: ts.Expression | undefined,
): string[] | undefined {
  if (!expression) return undefined;
  const value = unwrapExpression(expression);
  if (!ts.isArrayLiteralExpression(value)) return undefined;
  const result: string[] = [];
  for (const element of value.elements) {
    if (ts.isSpreadElement(element)) return undefined;
    const item = staticStringExpression(element as ts.Expression);
    if (!item) return undefined;
    result.push(item);
  }
  return result;
}

function optionalStaticRecord(
  expression: ts.Expression | undefined,
  source: ts.SourceFile,
): Record<string, unknown> | null | undefined {
  if (!expression) return undefined;
  const value = unwrapExpression(expression);
  if (value.kind === ts.SyntaxKind.NullKeyword) return null;
  if (!ts.isObjectLiteralExpression(value)) return undefined;
  const parsed = staticJsonValue(value, source);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : undefined;
}

function staticJsonValue(node: ts.Expression, source: ts.SourceFile): unknown {
  const value = unwrapExpression(node);
  if (
    ts.isStringLiteralLike(value) ||
    ts.isNoSubstitutionTemplateLiteral(value)
  )
    return value.text;
  if (ts.isNumericLiteral(value)) return Number(value.text);
  if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (value.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (value.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(value)) {
    const values: unknown[] = [];
    for (const element of value.elements) {
      if (ts.isSpreadElement(element)) return undefined;
      const parsed = staticJsonValue(element as ts.Expression, source);
      if (parsed === undefined) return undefined;
      values.push(parsed);
    }
    return values;
  }
  if (ts.isObjectLiteralExpression(value)) {
    const record: Record<string, unknown> = {};
    for (const property of value.properties) {
      if (!ts.isPropertyAssignment(property)) return undefined;
      const key = propertyNameText(property.name);
      if (!key) return undefined;
      const parsed = staticJsonValue(property.initializer, source);
      if (parsed === undefined) return undefined;
      record[key] = parsed;
    }
    return record;
  }
  return undefined;
}

function materializeTypedContributions(
  definitions: readonly CompiledSdkDefinition[],
  issues: ScanIssue[],
): PluginExtensionContribution[] {
  const result: PluginExtensionContribution[] = [];
  const keys = new Map<string, CompiledSdkDefinition>();

  const workflowNodeTypes = new Map<string, CompiledSdkDefinition>();
  const workflowModules = new Map<string, CompiledSdkDefinition>();
  for (const definition of definitions) {
    if (definition.helper === "defineActions" || !definition.contribution)
      continue;
    if (definition.helper === "defineWorkflowNode") {
      const node = definition.workflowNode;
      if (!node) continue;
      const previous =
        workflowNodeTypes.get(node.nodeType) ??
        workflowModules.get(definition.contribution.module);
      if (previous) {
        issues.push(
          issueAt(
            definition.source,
            "duplicate_workflow_node_definition",
            `Workflow node '${node.nodeType}' / expose '${definition.contribution.module}' conflicts with ${formatDefinitionLocation(previous)}.`,
            "Declare each backend action exactly once, with one unique Module Federation expose.",
          ),
        );
        continue;
      }
      workflowNodeTypes.set(node.nodeType, definition);
      workflowModules.set(definition.contribution.module, definition);
      const rootKey = contributionKeyFromModule(definition.contribution.module);
      for (const point of node.points) {
        const key = `${rootKey}-${point}`;
        const keyCollision = keys.get(key);
        if (keyCollision) {
          issues.push(
            issueAt(
              definition.source,
              "duplicate_contribution_identity",
              `Workflow node contribution '${key}' conflicts with ${formatDefinitionLocation(keyCollision)}.`,
            ),
          );
          continue;
        }
        keys.set(key, definition);
        result.push({
          kind: "ui",
          key,
          module: definition.contribution.module,
          order: definition.contribution.order ?? 1000,
          contract: { id: "plugmatica.workflow.node.host", version: "^1.1.0" },
          // Compiler-owned, portable association between a generated UI facet
          // and the owning Rust Workflow action. The runtime already carries
          // contribution metadata; no new manifest shape or host code needed.
          metadata: { workflowNode: { nodeType: node.nodeType } },
          target: {
            capability: { required: false },
            surface: "custom",
            key: "workflow.node",
            point,
          },
        });
      }
      continue;
    }
    if (!definition.target) continue;

    const expectedKind =
      definition.helper === "defineExtension"
        ? "ui"
        : definition.helper === "defineOperationHook"
          ? "operation"
          : definition.helper === "defineEventHandler"
            ? "event"
            : "provider";
    if (definition.target.__pmTarget !== expectedKind) {
      issues.push(
        issueAt(
          definition.source,
          "typed_target_kind_mismatch",
          `${definition.helper}() requires a ${expectedKind} target token, received ${definition.target.__pmTarget}.`,
        ),
      );
      continue;
    }

    const module = definition.contribution.module;
    if (!/^\.\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(module)) {
      issues.push(
        issueAt(
          definition.source,
          "invalid_extension_module",
          `${definition.helper}() module '${module}' must be a stable federation expose beginning with './'.`,
        ),
      );
      continue;
    }
    const key = definition.contribution.contribution
      ? semanticIdentifier(definition.contribution.contribution)
      : contributionKeyFromModule(module);
    const previous = keys.get(key);
    if (previous) {
      issues.push(
        issueAt(
          definition.source,
          "duplicate_contribution_identity",
          `Generated contribution key '${key}' conflicts with ${formatDefinitionLocation(previous)}. ` +
            "Provide distinct static contribution names; Plugmatica will not add numeric/hash suffixes.",
        ),
      );
      issues.push(
        issueAt(
          previous.source,
          "duplicate_contribution_identity",
          `Generated contribution key '${key}' conflicts with ${formatDefinitionLocation(definition)}.`,
        ),
      );
      continue;
    }
    keys.set(key, definition);

    const common = {
      key,
      module,
      order: definition.contribution.order ?? 1000,
      contract: { ...definition.target.contract },
      ...(definition.contribution.label !== undefined
        ? { label: definition.contribution.label }
        : {}),
      ...(definition.contribution.labelKey !== undefined
        ? { labelKey: definition.contribution.labelKey }
        : {}),
      ...(definition.contribution.requiredScope !== undefined
        ? { requiredScope: definition.contribution.requiredScope }
        : {}),
      ...(definition.contribution.metadata !== undefined
        ? { metadata: definition.contribution.metadata }
        : {}),
    };

    const targetOwner =
      definition.target.resolution === "capability"
        ? { capability: { required: definition.target.required } }
        : { plugin: definition.target.plugin };

    if (definition.target.__pmTarget === "ui") {
      result.push({
        ...common,
        kind: "ui",
        target: {
          ...targetOwner,
          surface: definition.target.surface,
          key: definition.target.key,
          point: definition.target.point,
        },
      });
    } else if (definition.target.__pmTarget === "operation") {
      const phases = [...new Set(definition.contribution.phases ?? [])];
      if (phases.length === 0) {
        issues.push(
          issueAt(
            definition.source,
            "missing_operation_hook_phases",
            "A materialised defineOperationHook() must expose at least one before/after/error/finally handler or declare phases explicitly.",
          ),
        );
        continue;
      }
      result.push({
        ...common,
        kind: "operation_hook",
        target: {
          ...targetOwner,
          surface: definition.target.surface,
          key: definition.target.key,
          operation: definition.target.operation,
        },
        phases: [...phases],
      });
    } else if (definition.target.__pmTarget === "event") {
      result.push({
        ...common,
        kind: "event_handler",
        target: {
          ...targetOwner,
          event: definition.target.event,
        },
      });
    } else {
      result.push({
        ...common,
        kind: "provider",
        target: {
          ...targetOwner,
          provider: definition.target.provider,
        },
      });
    }
  }

  return result.sort((left, right) => left.key.localeCompare(right.key));
}

function contributionKeyFromModule(module: string): string {
  const semantic = module
    .replace(/^\.\//, "")
    .replace(/\.[A-Za-z0-9]+$/, "")
    .replace(/\//g, "-");
  const key = semanticIdentifier(semantic);
  if (!key)
    throw new Error(
      `Cannot derive contribution identity from federation module '${module}'.`,
    );
  return key;
}

function formatDefinitionLocation(definition: CompiledSdkDefinition): string {
  return `${definition.source.file}:${definition.source.range?.line ?? 1}:${definition.source.range?.column ?? 1}`;
}

function resolveImportedCallName(
  expression: ts.LeftHandSideExpression,
  imported: ImportedApi,
): string | null {
  const current = unwrapExpression(expression as ts.Expression);
  if (ts.isIdentifier(current)) return imported.named.get(current.text) ?? null;
  if (
    ts.isPropertyAccessExpression(current) &&
    ts.isIdentifier(current.expression)
  ) {
    return imported.namespaces.has(current.expression.text)
      ? current.name.text
      : null;
  }
  return null;
}

function routeIdentityForFile(
  root: string,
  file: string,
  routes: readonly PluginCompilerPageRoute[],
): string | null {
  if (routes.length === 0) return null;
  const relative = path.relative(root, file).split(path.sep).join("/");
  const fileStem = relative.replace(/\.[^.]+$/, "");
  const fileBase = path.posix.basename(fileStem);
  const matches = routes.filter((route) => {
    const moduleStem = route.module
      .replace(/^\.\//, "")
      .replace(/\.[^.]+$/, "");
    return (
      moduleStem === fileStem || path.posix.basename(moduleStem) === fileBase
    );
  });
  if (matches.length !== 1) return null;
  return matches[0]!.key.trim() || null;
}

function scriptKindFor(file: string): ts.ScriptKind {
  if (/\.tsx$/i.test(file)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(file)) return ts.ScriptKind.JSX;
  if (/\.[cm]?ts$/i.test(file)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

function inferSurfaceIdentityWithoutExplicitOverride(args: {
  rule: SurfaceRule;
  attributes: ts.JsxAttributes;
  context: VisitContext;
  environment: StaticEnvironment;
  source: ts.SourceFile;
}): IdentityResolution | null {
  const { rule, attributes, context, environment, source } = args;

  if (
    rule.surface === "page" &&
    context.routeIdentity &&
    context.scope === context.routeIdentity
  ) {
    return {
      key: context.routeIdentity,
      source: "route",
      semanticSourceName: "route-metadata",
    };
  }

  let semantic: string | null = null;
  let semanticSourceName: string | undefined;

  if (rule.semanticKind === "field") {
    const semanticAttribute = findAttribute(attributes, "name");
    if (!semanticAttribute) return null;
    const semanticExpression = jsxAttributeExpression(semanticAttribute);
    if (
      semanticExpression &&
      isLikelyTranslationExpression(semanticExpression)
    ) {
      return null;
    }
    semantic = readStaticStringAttribute(
      semanticAttribute,
      environment.strings,
    );
    if (!semantic) return null;
    semanticSourceName = semantic;
  } else if (rule.semanticKind === "action") {
    const action = readActionSemantic(attributes, environment, source);
    if (action) {
      semantic = action.key;
      semanticSourceName = action.source;
    } else {
      const type = readStaticAttributeByName(
        attributes,
        "type",
        environment.strings,
      );
      if (
        (type === "submit" || type === "reset") &&
        context.ancestors.includes("form")
      ) {
        semantic = type;
        semanticSourceName = `type=${type}`;
      }
    }
  } else if (rule.defaultSemantic && context.scope) {
    semantic = rule.defaultSemantic;
    semanticSourceName = rule.defaultSemantic;
  }

  if (!semantic) return null;

  try {
    const derived = derivePublicExtensionIdentity({
      scope: context.scope,
      semantic: staticExtensionIdentity(semantic),
    });
    return {
      key: derived.key,
      source: rule.semanticKind === "surface" ? "container-kind" : "semantic",
      semanticSourceName,
    };
  } catch {
    return null;
  }
}

function resolveSurfaceIdentity(args: {
  rule: SurfaceRule;
  exportedTag: string;
  attributes: ts.JsxAttributes;
  context: VisitContext;
  environment: StaticEnvironment;
  source: ts.SourceFile;
  location: CompiledExtensionNode["source"];
  issues: ScanIssue[];
}): IdentityResolution | null {
  const {
    rule,
    exportedTag,
    attributes,
    context,
    environment,
    source,
    location,
    issues,
  } = args;

  const explicitAttribute = findAttribute(attributes, "extension");
  if (explicitAttribute) {
    const explicitExpression = jsxAttributeExpression(explicitAttribute);
    if (
      explicitExpression &&
      isLikelyTranslationExpression(explicitExpression)
    ) {
      issues.push(
        issueAt(
          location,
          "translated_label_identity",
          `Plugmatica cannot use a translated value as the public identity for ${exportedTag}. Labels may change by locale; extension identity must not.`,
          `Use a stable semantic name such as extension="customer.detail.${rule.defaultSemantic ?? "section"}" and keep translated text in label/title props.`,
        ),
      );
      return null;
    }
    const explicit = readStaticStringAttribute(
      explicitAttribute,
      environment.strings,
    );
    if (!explicit) {
      reportIdentityError(
        new ExtensionIdentityError(
          "dynamic_explicit_identity",
          `Plugmatica cannot use a runtime value as the public identity for ${exportedTag}. Random values, timestamps, translated labels and other runtime expressions are unstable across builds.`,
        ),
        location,
        issues,
      );
      return null;
    }

    try {
      const key = resolveQualifiedExtensionPublicKey(context.scope, explicit);
      const inferred = inferSurfaceIdentityWithoutExplicitOverride({
        rule,
        attributes,
        context,
        environment,
        source,
      });
      if (inferred?.key === key && !location.component.startsWith("Blocks.")) {
        const range = sourceRange(source, explicitAttribute);
        issues.push({
          ...issueAt(
            location,
            "redundant_extension_override",
            `The explicit extension override on ${exportedTag} is redundant. Plugmatica already derives '${key}' from stable semantic source metadata.`,
            "Remove the extension prop. Keep it only when you intentionally want a public identity different from the compiler-derived semantic identity.",
            "warning",
          ),
          fix: { kind: "remove-range", start: range.start, end: range.end },
        });
      }
      return { key, source: "extension", semanticSourceName: explicit };
    } catch (error) {
      reportIdentityError(error, location, issues);
      return null;
    }
  }

  if (
    rule.surface === "page" &&
    context.routeIdentity &&
    context.scope === context.routeIdentity
  ) {
    return {
      key: context.routeIdentity,
      source: "route",
      semanticSourceName: "route-metadata",
    };
  }

  let semantic: string | null = null;
  let semanticSourceName: string | undefined;

  if (rule.semanticKind === "field") {
    const semanticAttribute = findAttribute(attributes, "name");
    if (!semanticAttribute) {
      issues.push(
        issueAt(
          location,
          "missing_field_identity",
          `Plugmatica cannot determine a stable identity for this ${exportedTag}. Field names are part of the public extension API.`,
          'Give the field a stable name, for example name="email". Use extension="..." only when the semantic field name is not the desired public identity.',
        ),
      );
      return null;
    }
    const semanticExpression = jsxAttributeExpression(semanticAttribute);
    if (
      semanticExpression &&
      isLikelyTranslationExpression(semanticExpression)
    ) {
      issues.push(
        issueAt(
          location,
          "translated_label_identity",
          `Plugmatica cannot use translated text as the field identity for ${exportedTag}.`,
          'Use a stable field name such as name="email" and put translated text in the label prop.',
        ),
      );
      return null;
    }
    semantic = readStaticStringAttribute(
      semanticAttribute,
      environment.strings,
    );
    if (!semantic) {
      issues.push(
        issueAt(
          location,
          "dynamic_field_identity",
          `Plugmatica cannot use a runtime-computed ${exportedTag}.name as public extension identity.`,
          "Use a build-time string field name. Do not use Math.random(), Date/crypto values, props, translated labels, or request data for identity.",
        ),
      );
      return null;
    }
    semanticSourceName = semantic;
  } else if (rule.semanticKind === "action") {
    const action = readActionSemantic(attributes, environment, source);
    if (action) {
      semantic = action.key;
      semanticSourceName = action.source;
    } else {
      const type = readStaticAttributeByName(
        attributes,
        "type",
        environment.strings,
      );
      if (
        (type === "submit" || type === "reset") &&
        context.ancestors.includes("form")
      ) {
        semantic = type;
        semanticSourceName = `type=${type}`;
      } else {
        issues.push(
          issueAt(
            location,
            "ambiguous_action_identity",
            `Plugmatica cannot determine a stable identity for this ${exportedTag} action.`,
            'Use action={actions.save}, action={saveCustomer}, type="submit"/"reset" inside Form, or a static extension="..." override.',
          ),
        );
        return null;
      }
    }
  } else if (rule.defaultSemantic) {
    if (!context.scope) {
      issues.push(
        issueAt(
          location,
          "ambiguous_semantic_container",
          `Plugmatica cannot determine a stable public identity for this top-level ${exportedTag}.`,
          `Give it a semantic extension name, for example extension="customer.detail.${rule.defaultSemantic}".`,
        ),
      );
      return null;
    }
    semantic = rule.defaultSemantic;
    semanticSourceName = rule.defaultSemantic;
  }

  if (!semantic) return null;

  try {
    const derived = derivePublicExtensionIdentity({
      scope: context.scope,
      semantic: staticExtensionIdentity(semantic),
    });
    return {
      key: derived.key,
      source: rule.semanticKind === "surface" ? "container-kind" : "semantic",
      semanticSourceName,
    };
  } catch (error) {
    reportIdentityError(error, location, issues);
    return null;
  }
}

function makeSurfaceNode(
  rule: SurfaceRule,
  component: string,
  identity: IdentityResolution,
  context: VisitContext,
  source: CompiledExtensionNode["source"],
): CompiledExtensionNode {
  return {
    semanticKind: rule.semanticKind,
    key: identity.key,
    surface: rule.surface,
    contract: { ...standardSurfaceContract(rule.surface) },
    scope: context.scope,
    emitsSurface: true,
    identitySource: identity.source,
    operation: rule.surface === "action" ? "click" : undefined,
    source: {
      ...source,
      semanticSourceName: identity.semanticSourceName,
    },
    runtime: {
      key: identity.key,
      surface: rule.surface,
      contract: { ...standardSurfaceContract(rule.surface) },
      scope: context.scope,
      operation: rule.surface === "action" ? "click" : undefined,
    },
  };
}

function resolveChildIdentity(
  semanticKind: CompilerSemanticKind,
  component: string,
  attributes: ts.JsxAttributes,
  context: VisitContext,
  environment: StaticEnvironment,
  sourceFile: ts.SourceFile,
  source: CompiledExtensionNode["source"],
  issues: ScanIssue[],
): CompiledExtensionNode | null {
  if (!context.scope) {
    issues.push(
      issueAt(
        source,
        "orphan_semantic_child",
        `Plugmatica cannot scope this ${component} because it is outside its semantic parent.`,
        "Nest it inside the matching Tabs/Wizard/Form container so its stable key is scoped by the parent.",
      ),
    );
    return null;
  }

  const names =
    semanticKind === "wizard-step"
      ? ["stepKey", "key"]
      : ["tabKey", "key", "value"];
  let value: string | null = null;
  let dynamic = false;
  for (const name of names) {
    const attr = findAttribute(attributes, name);
    if (!attr) continue;
    const expression = jsxAttributeExpression(attr);
    if (expression && isLikelyTranslationExpression(expression)) {
      issues.push(
        issueAt(
          source,
          "translated_label_identity",
          `Plugmatica cannot use translated text as the public identity for ${component}.`,
          `Use a stable ${name} value and keep translated text in the visible label/title.`,
        ),
      );
      return null;
    }
    value = readStaticStringAttribute(attr, environment.strings);
    dynamic = !value;
    break;
  }

  if (!value) {
    issues.push(
      issueAt(
        source,
        dynamic
          ? "dynamic_semantic_child_identity"
          : "missing_semantic_child_identity",
        `Plugmatica cannot determine a stable identity for ${component}. Visible labels and source position are not identity.`,
        `Give ${component} a static ${names.join("/")} value that is safe to keep as public API.`,
      ),
    );
    return null;
  }

  try {
    const derived = derivePublicExtensionIdentity({
      scope: context.scope,
      semantic: staticExtensionIdentity(value),
    });
    const surface = semanticKind === "wizard-step" ? "wizard" : "tabs";
    return {
      semanticKind,
      key: derived.key,
      surface,
      contract: { ...standardSurfaceContract(surface) },
      scope: context.scope,
      emitsSurface: false,
      identitySource: "semantic",
      point: semanticKind === "wizard-step" ? "steps" : "items",
      source: { ...source, semanticSourceName: value },
    };
  } catch (error) {
    reportIdentityError(error, source, issues);
    return null;
  }
}

/** Analysis-only view: retain real ranges so runtime metadata targets source objects. */
function blockObjectAttributes(
  object: ts.ObjectLiteralExpression,
): ts.JsxAttributes {
  const attributes: ts.JsxAttributeLike[] = [];
  for (const property of object.properties) {
    let attribute: ts.JsxAttributeLike | undefined;
    if (ts.isPropertyAssignment(property)) {
      const name = propertyNameText(property.name);
      if (name)
        attribute = ts.factory.createJsxAttribute(
          ts.factory.createIdentifier(name),
          ts.setTextRange(
            ts.factory.createJsxExpression(undefined, property.initializer),
            property.initializer,
          ),
        );
    } else if (ts.isShorthandPropertyAssignment(property)) {
      attribute = ts.factory.createJsxAttribute(
        ts.factory.createIdentifier(property.name.text),
        ts.setTextRange(
          ts.factory.createJsxExpression(undefined, property.name),
          property.name,
        ),
      );
    } else if (ts.isSpreadAssignment(property)) {
      attribute = ts.factory.createJsxSpreadAttribute(property.expression);
    }
    if (attribute) attributes.push(ts.setTextRange(attribute, property));
  }
  return ts.factory.createJsxAttributes(attributes);
}

function validateBlockObjectSpreads(
  object: ts.ObjectLiteralExpression,
  source: ts.SourceFile,
  location: CompiledExtensionNode["source"],
  issues: ScanIssue[],
) {
  const semantic = new Set([
    "extension",
    "columns",
    "rowActions",
    "actions",
    "fields",
    "fieldLayout",
    "header",
    "table",
    "form",
    "empty",
    "primaryAction",
    "secondaryAction",
  ]);
  let identitySeen = false;
  for (const property of object.properties) {
    if (
      (ts.isPropertyAssignment(property) ||
        ts.isShorthandPropertyAssignment(property)) &&
      semantic.has(propertyNameText(property.name) ?? "")
    )
      identitySeen = true;
    if (ts.isSpreadAssignment(property) && identitySeen) {
      issues.push(
        issueAt(
          { ...location, range: sourceRange(source, property) },
          "block_spread_overrides_contract",
          "A spread after semantic properties can replace the compiled block contract at runtime.",
          "Put lifecycle spreads first; declare extension/columns/actions/fields explicitly afterwards.",
        ),
      );
    }
  }
}

/** Page and form descriptor actions use the same standard action.click contract. */
function extractStructuredActionSurfaces(args: {
  publicScope: string | null;
  opening: ts.JsxOpeningLikeElement;
  environment: StaticEnvironment;
  source: ts.SourceFile;
  location: CompiledExtensionNode["source"];
  issues: ScanIssue[];
  singularAttributes?: readonly string[];
  /** SettingsSection's historical actions prop also accepts JSX controls. */
  allowLegacyJsx?: boolean;
}): CompiledExtensionNode[] {
  const { publicScope, opening, environment, source, location, issues } = args;
  let entries: readonly ts.Expression[];
  if (args.singularAttributes) {
    entries = args.singularAttributes.flatMap((name) => {
      const attribute = findAttribute(opening.attributes, name);
      const expression = attribute && jsxAttributeExpression(attribute);
      return expression ? [expression] : [];
    });
  } else {
    const attribute = findAttribute(opening.attributes, "actions");
    if (!attribute) return [];
    const expression = jsxAttributeExpression(attribute);
    const array =
      expression &&
      resolveStaticExpression(expression, environment.initializers);
    if (
      args.allowLegacyJsx &&
      (!array ||
        !ts.isArrayLiteralExpression(array) ||
        array.elements.every((item) => {
          const resolved = resolveStaticExpression(
            item,
            environment.initializers,
          );
          return !resolved || !ts.isObjectLiteralExpression(resolved);
        }))
    ) {
      // Legacy SettingsSection.actions JSX is a supported public input. Real
      // ActionDefinition arrays still use the strict compiler path below.
      return [];
    }
    if (!array || !ts.isArrayLiteralExpression(array)) {
      issues.push(
        issueAt(
          location,
          "dynamic_structured_actions",
          "Structured actions must be a static local array.",
          "Use hidden/disabled state inside definitions, not a runtime factory.",
        ),
      );
      return [];
    }
    entries = array.elements;
  }
  const result: CompiledExtensionNode[] = [];
  const keys = new Set<string>();
  for (const entry of entries) {
    const object = resolveStaticExpression(entry, environment.initializers);
    if (
      !object ||
      !ts.isObjectLiteralExpression(object) ||
      object.properties.some(ts.isSpreadAssignment)
    ) {
      issues.push(
        issueAt(
          location,
          "dynamic_structured_action",
          "Each action must be a static object without identity-bearing spreads.",
          "Declare a stable key and optional extension override directly.",
        ),
      );
      continue;
    }
    const key = readObjectStaticString(object, ["key"], environment);
    const extension = readObjectStaticString(
      object,
      ["extension"],
      environment,
    );
    const hasExtension = object.properties.some(
      (p) =>
        (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
        propertyNameText(p.name) === "extension",
    );
    const itemLocation = {
      ...location,
      component: location.component.startsWith("Blocks.")
        ? "Blocks.actions"
        : `${location.component}.actions`,
      range: sourceRange(source, object),
      snippet: sourceSnippet(source, object),
    };
    if (!key || (hasExtension && !extension) || keys.has(key)) {
      issues.push(
        issueAt(
          itemLocation,
          "invalid_structured_action_identity",
          "Action keys must be unique static strings; extension overrides must also be static.",
          "Do not use labels, translations or positions as identities.",
        ),
      );
      continue;
    }
    keys.add(key);
    if (!publicScope && !extension) {
      issues.push(
        issueAt(
          itemLocation,
          "unscoped_structured_action",
          "An action needs an owning namespace or explicit extension identity.",
          "Give the owning block a static extension identity.",
        ),
      );
      continue;
    }
    try {
      const publicKey = extension
        ? resolveQualifiedExtensionPublicKey(publicScope, extension)
        : derivePublicExtensionIdentity({
            scope: publicScope,
            semantic: staticExtensionIdentity(key),
          }).key;
      result.push(
        makeSurfaceNode(
          surfaceRules.Button!,
          itemLocation.component,
          {
            key: publicKey,
            source: extension ? "extension" : "semantic",
            semanticSourceName: extension ?? key,
          },
          { scope: publicScope, ancestors: [], routeIdentity: null },
          itemLocation,
        ),
      );
    } catch (error) {
      reportIdentityError(error, itemLocation, issues);
    }
  }
  return result;
}

/** Static executable descriptors are action surfaces, not just table chrome. */
function extractRowActionSurfaces(args: {
  publicScope: string | null;
  opening: ts.JsxOpeningLikeElement;
  environment: StaticEnvironment;
  source: ts.SourceFile;
  location: CompiledExtensionNode["source"];
  issues: ScanIssue[];
}): CompiledExtensionNode[] {
  const { publicScope, opening, environment, source, location, issues } = args;
  const attribute = findAttribute(opening.attributes, "rowActions");
  if (!attribute) return [];
  const expression = jsxAttributeExpression(attribute);
  const array = expression
    ? resolveStaticExpression(expression, environment.initializers)
    : null;
  if (!array || !ts.isArrayLiteralExpression(array)) {
    issues.push(
      issueAt(
        location,
        "dynamic_row_actions",
        "DataTable.rowActions must be a statically inspectable local array so action extension identities survive compilation.",
        "Use static key/extension values and hidden/disabled predicates for row-dependent state; retain renderRowActions for custom renderers.",
      ),
    );
    return [];
  }
  const result: CompiledExtensionNode[] = [];
  const keys = new Set<string>();
  for (const entry of array.elements) {
    const item = resolveStaticExpression(
      entry as ts.Expression,
      environment.initializers,
    );
    if (!item || !ts.isObjectLiteralExpression(item)) {
      issues.push(
        issueAt(
          location,
          "dynamic_row_action_identity",
          "Each declarative row action must be a statically inspectable object.",
          "Keep the descriptor object local; put dynamic behavior in its callbacks.",
        ),
      );
      continue;
    }
    const itemLocation = {
      ...location,
      component: "DataTable.rowActions",
      range: sourceRange(source, item),
      snippet: sourceSnippet(source, item),
    };
    const key = readObjectStaticString(item, ["key"], environment);
    const extensionProperty = objectProperty(item, "extension");
    const extension = readObjectStaticString(item, ["extension"], environment);
    if (!key || (extensionProperty && !extension)) {
      issues.push(
        issueAt(
          itemLocation,
          "dynamic_row_action_identity",
          "Row action key and extension must be non-empty static identities, never translated labels or row values.",
          'Use key="edit" (as an object property) and an optional static extension override.',
        ),
      );
      continue;
    }
    if (keys.has(key)) {
      issues.push(
        issueAt(
          itemLocation,
          "duplicate_row_action_key",
          `DataTable.rowActions declares duplicate key '${key}'.`,
          "Give each command a unique key, even when their hidden predicates are mutually exclusive.",
        ),
      );
      continue;
    }
    keys.add(key);
    if (!publicScope && !extension) {
      issues.push(
        issueAt(
          itemLocation,
          "unscoped_row_action",
          "A default row action identity requires a resolved table namespace.",
          "Give the DataTable a static extension key, or retain a fully qualified legacy action extension override.",
        ),
      );
      continue;
    }
    try {
      const publicKey = extension
        ? resolveQualifiedExtensionPublicKey(publicScope, extension)
        : derivePublicExtensionIdentity({
            scope: publicScope,
            semantic: staticExtensionIdentity(`row.${key}`),
          }).key;
      result.push(
        makeSurfaceNode(
          surfaceRules.Button!,
          "DataTable.rowActions",
          {
            key: publicKey,
            source: extension ? "extension" : "semantic",
            semanticSourceName: extension ?? key,
          },
          { scope: publicScope, ancestors: ["table"], routeIdentity: null },
          itemLocation,
        ),
      );
    } catch (error) {
      reportIdentityError(error, itemLocation, issues);
    }
  }
  return result;
}

function extractCollectionAnchors(args: {
  semanticKind: "table-column" | "tab-item";
  surface: "table" | "tabs";
  point: string;
  publicScope: string;
  attributeNames: readonly string[];
  childKeyProps: readonly string[];
  opening: ts.JsxOpeningLikeElement;
  environment: StaticEnvironment;
  source: ts.SourceFile;
  location: CompiledExtensionNode["source"];
  issues: ScanIssue[];
}): CompiledExtensionNode[] {
  const {
    semanticKind,
    surface,
    point,
    publicScope,
    attributeNames,
    childKeyProps,
    opening,
    environment,
    source,
    location,
    issues,
  } = args;

  const attr =
    attributeNames
      .map((name) => findAttribute(opening.attributes, name))
      .find(Boolean) ?? null;
  if (
    !attr ||
    !attr.initializer ||
    !ts.isJsxExpression(attr.initializer) ||
    !attr.initializer.expression
  ) {
    return [];
  }

  const resolved = resolveStaticExpression(
    attr.initializer.expression,
    environment.initializers,
  );
  if (!resolved || !ts.isArrayLiteralExpression(resolved)) {
    issues.push(
      issueAt(
        location,
        semanticKind === "table-column"
          ? "dynamic_table_columns"
          : "dynamic_tab_items",
        `Plugmatica cannot inspect ${opening.tagName.getText(source)}.${attributeNames[0]} at build time, so stable ${semanticKind} identities cannot be guaranteed.`,
        `Keep ${attributeNames[0]} in a statically inspectable local const array, or explicitly name the extensible elements.`,
      ),
    );
    return [];
  }

  const result: CompiledExtensionNode[] = [];
  for (const element of resolved.elements) {
    const unwrapped = resolveStaticExpression(
      element as ts.Expression,
      environment.initializers,
    );
    if (!unwrapped || !ts.isObjectLiteralExpression(unwrapped)) {
      issues.push(
        issueAt(
          location,
          "dynamic_collection_item_identity",
          `Plugmatica cannot inspect one ${semanticKind} entry at build time.`,
          "Use a literal/static object with a stable semantic key instead of constructing the item at runtime.",
        ),
      );
      continue;
    }

    const itemLocation: CompiledExtensionNode["source"] = {
      ...location,
      range: sourceRange(source, unwrapped),
      snippet: sourceSnippet(source, unwrapped),
    };
    const translatedIdentityProperty = childKeyProps
      .map((name) => objectProperty(unwrapped, name))
      .find(
        (property) =>
          property && isLikelyTranslationExpression(property.initializer),
      );
    if (translatedIdentityProperty) {
      issues.push(
        issueAt(
          itemLocation,
          "translated_label_identity",
          `Plugmatica cannot use translated text as the public identity for this ${semanticKind}.`,
          `Use a stable ${childKeyProps.join("/")} value and keep translated text in visible label/header content.`,
        ),
      );
      continue;
    }

    const value = readObjectStaticString(unwrapped, childKeyProps, environment);
    if (!value) {
      issues.push(
        issueAt(
          itemLocation,
          "missing_collection_item_identity",
          `Plugmatica cannot determine a stable identity for one ${semanticKind}. Labels, order and array position are not identity.`,
          `Add one stable ${childKeyProps.join("/")} value to every item.`,
        ),
      );
      continue;
    }

    try {
      const derived = derivePublicExtensionIdentity({
        scope: publicScope,
        semantic: staticExtensionIdentity(value),
      });
      result.push({
        semanticKind,
        key: derived.key,
        surface,
        contract: { ...standardSurfaceContract(surface) },
        scope: publicScope,
        emitsSurface: false,
        identitySource: "semantic",
        point,
        source: {
          ...itemLocation,
          semanticSourceName: value,
        },
      });
    } catch (error) {
      reportIdentityError(error, location, issues);
    }
  }

  return result;
}

function readActionSemantic(
  attributes: ts.JsxAttributes,
  environment: StaticEnvironment,
  source: ts.SourceFile,
): { key: string; source: string } | null {
  const attr = findAttribute(attributes, "action");
  if (
    !attr?.initializer ||
    !ts.isJsxExpression(attr.initializer) ||
    !attr.initializer.expression
  ) {
    return null;
  }

  const expression = unwrapExpression(attr.initializer.expression);
  if (ts.isIdentifier(expression)) {
    return {
      key:
        environment.actionSemantics.get(expression.text) ??
        semanticIdentifier(expression.text),
      source: expression.text,
    };
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return {
      key: semanticIdentifier(expression.name.text),
      source: expression.getText(source),
    };
  }
  if (
    ts.isElementAccessExpression(expression) &&
    expression.argumentExpression &&
    (ts.isStringLiteral(expression.argumentExpression) ||
      ts.isNoSubstitutionTemplateLiteral(expression.argumentExpression))
  ) {
    return {
      key: semanticIdentifier(expression.argumentExpression.text),
      source: expression.getText(source),
    };
  }

  return null;
}

function semanticIdentifier(value: string): string {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}

function compiledOwnerAnchors(
  owner: CompiledExtensionNode,
  point: string,
  nodes: readonly CompiledExtensionNode[],
): { anchors: string[]; complete: boolean } {
  const direct = nodes.filter((candidate) => candidate.scope === owner.key);
  let candidates: CompiledExtensionNode[] = [];
  let localKeys = false;

  if (owner.surface === "table" && point === "columns") {
    candidates = direct.filter(
      (candidate) => candidate.semanticKind === "table-column",
    );
    localKeys = true;
  } else if (owner.surface === "tabs" && point === "items") {
    candidates = direct.filter(
      (candidate) => candidate.semanticKind === "tab-item",
    );
    localKeys = true;
  } else if (owner.surface === "wizard" && point === "steps") {
    candidates = direct.filter(
      (candidate) => candidate.semanticKind === "wizard-step",
    );
    localKeys = true;
  } else if (owner.surface === "page" && point === "items") {
    candidates = direct.filter((candidate) => candidate.emitsSurface);
  } else if (owner.surface === "grid" && point === "items") {
    candidates = direct.filter((candidate) => candidate.emitsSurface);
  } else if (
    (owner.surface === "page_header" ||
      owner.surface === "dialog" ||
      owner.surface === "settings_section") &&
    point === "actions"
  ) {
    candidates = direct.filter((candidate) => candidate.surface === "action");
    // Dialog / SettingsSection placements refer to local action keys, not
    // qualified public Button targets. Custom overrides remain explicit targets.
    localKeys =
      owner.surface === "dialog" || owner.surface === "settings_section";
  }

  const anchors = [
    ...new Set(
      candidates.map((candidate) => {
        if (!localKeys) return candidate.key;
        const prefix = `${owner.key}.`;
        return candidate.key.startsWith(prefix)
          ? candidate.key.slice(prefix.length)
          : candidate.key;
      }),
    ),
  ].sort((left, right) => left.localeCompare(right));

  // Literal/static collection children are exhaustive because dynamic forms
  // already fail semantic compilation. Structural JSX collections may contain
  // conditional/runtime children, so their anchor list is intentionally partial.
  const complete =
    anchors.length > 0 &&
    ((owner.surface === "table" && point === "columns") ||
      (owner.surface === "tabs" && point === "items") ||
      ((owner.surface === "dialog" || owner.surface === "settings_section") &&
        point === "actions" &&
        candidates.every((candidate) =>
          candidate.key.startsWith(`${owner.key}.`),
        )) ||
      (owner.surface === "wizard" && point === "steps"));

  return { anchors, complete };
}

function validateDuplicateIdentities(
  nodes: readonly CompiledExtensionNode[],
  issues: ScanIssue[],
): void {
  const groups = new Map<string, CompiledExtensionNode[]>();
  for (const node of nodes) {
    const category = node.emitsSurface
      ? `surface:${node.surface}`
      : node.semanticKind;
    const identity = `${category}:${node.key}`;
    const group = groups.get(identity) ?? [];
    group.push(node);
    groups.set(identity, group);
  }

  for (const [identity, group] of groups) {
    // A semantic JSX declaration can be discovered through more than one static
    // traversal path (for example a JSX value assigned to a local constant and
    // then supplied to a semantic slot). Those discoveries represent one public
    // declaration, not multiple actions/surfaces. Only distinct source ranges
    // are eligible for duplicate-identity diagnostics.
    const uniqueGroup: CompiledExtensionNode[] = [];
    const seenSourceRanges = new Set<string>();
    for (const node of group) {
      const range = node.source.range;
      if (!range) {
        uniqueGroup.push(node);
        continue;
      }
      const sourceIdentity = `${node.source.file}:${range.start}:${range.end}:${node.source.component ?? ""}`;
      if (seenSourceRanges.has(sourceIdentity)) continue;
      seenSourceRanges.add(sourceIdentity);
      uniqueGroup.push(node);
    }

    if (uniqueGroup.length < 2) continue;
    if (
      uniqueGroup.every(
        (node) =>
          node.emitsSurface &&
          node.identitySource === "container-kind" &&
          (node.surface === "card" ||
            node.surface === "panel" ||
            node.surface === "settings_section"),
      )
    ) {
      continue;
    }
    const locations = uniqueGroup.map(formatNodeLocation).join(", ");
    const duplicateActions = uniqueGroup.every(
      (node) => node.semanticKind === "action",
    );
    const duplicateMetrics = uniqueGroup.every(
      (node) => node.emitsSurface && node.surface === "metric",
    );
    const duplicateCharts = uniqueGroup.every(
      (node) => node.emitsSurface && node.surface === "chart",
    );
    for (const node of uniqueGroup) {
      issues.push(
        issueAt(
          node.source,
          duplicateActions
            ? "duplicate_action_identity"
            : "duplicate_extension_identity",
          duplicateActions
            ? `Two or more actions resolve to the same public identity '${node.key}' in this scope (${locations}).`
            : `Two or more semantic extension surfaces resolve to the same public identity '${identity}' (${locations}).`,
          duplicateActions
            ? "Give each action a distinct defineActions() key / semantic action, or use a static extension override when two controls intentionally invoke different public actions."
            : duplicateMetrics
              ? 'Give each metric a distinct static extension, for example extension="healthy" and extension="critical". Relative extension names are scoped by the owning semantic surface. Plugmatica will not number or hash metrics automatically.'
              : duplicateCharts
                ? 'Give each chart a distinct static extension, for example extension="trend" or extension="distribution". Relative extension names are scoped by the owning semantic surface. Plugmatica will not number or hash charts automatically.'
                : "Give the conflicting components distinct stable semantic names or static extension overrides. Plugmatica will not number or hash them automatically.",
        ),
      );
    }
  }
}

function validateAmbiguousContainers(
  nodes: readonly CompiledExtensionNode[],
  issues: ScanIssue[],
): void {
  const candidates = nodes.filter(
    (node) =>
      node.emitsSurface &&
      node.identitySource === "container-kind" &&
      (node.surface === "card" ||
        node.surface === "panel" ||
        node.surface === "settings_section"),
  );
  const groups = new Map<string, CompiledExtensionNode[]>();
  for (const node of candidates) {
    const identity = `${node.surface}:${node.key}`;
    const group = groups.get(identity) ?? [];
    group.push(node);
    groups.set(identity, group);
  }

  for (const [identity, group] of groups) {
    if (group.length < 2) continue;
    const locations = group.map(formatNodeLocation).join(", ");
    for (const node of group) {
      issues.push(
        issueAt(
          node.source,
          "ambiguous_semantic_container",
          `Plugmatica cannot determine distinct stable identities for these ${node.source.component} components (${locations}). They all resolve to '${identity}'.`,
          `Give each ${node.source.component} a distinct static extension name. Plugmatica will not use JSX position, numbering or hashes as identity.`,
        ),
      );
    }
  }
}

function readStaticEnvironment(
  source: ts.SourceFile,
  pluginSdk: ImportedApi,
): StaticEnvironment {
  // Gather statically inspectable const bindings across component bodies as well as
  // module scope. Normal React source commonly declares columns/items next to the
  // component that renders them. If a name is shadowed anywhere in the file we
  // deliberately refuse to guess which declaration applies and leave it unresolved.
  const candidates = new Map<string, ts.Expression[]>();
  const declarations: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const declarationList = node.parent;
      if (
        ts.isVariableDeclarationList(declarationList) &&
        declarationList.flags & ts.NodeFlags.Const
      ) {
        declarations.push(node);
        if (ts.isIdentifier(node.name)) {
          const values = candidates.get(node.name.text) ?? [];
          values.push(node.initializer);
          candidates.set(node.name.text, values);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  const initializers = new Map<string, ts.Expression>();
  for (const [name, values] of candidates) {
    if (values.length === 1) initializers.set(name, values[0]);
  }

  const strings = new Map<string, string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, initializer] of initializers) {
      if (strings.has(name)) continue;
      const value = evaluateStaticString(initializer, strings);
      if (value !== null) {
        strings.set(name, value);
        changed = true;
      }
    }
  }

  // defineActions() is deliberately a runtime identity helper. The compiler
  // recognises the imported helper so aliases/destructuring retain the original
  // declaration key instead of accidentally publishing a local variable name.
  const actionCollections = new Set<string>();
  const actionSemantics = new Map<string, string>();
  let actionsChanged = true;
  while (actionsChanged) {
    actionsChanged = false;
    for (const declaration of declarations) {
      const initializer = declaration.initializer!;
      const directCollection = isDefineActionsCall(initializer, pluginSdk);
      const aliasedCollection =
        ts.isIdentifier(unwrapExpression(initializer)) &&
        actionCollections.has(
          (unwrapExpression(initializer) as ts.Identifier).text,
        );

      if (ts.isIdentifier(declaration.name)) {
        const name = declaration.name.text;
        if (
          (directCollection || aliasedCollection) &&
          !actionCollections.has(name)
        ) {
          actionCollections.add(name);
          actionsChanged = true;
        }

        const semantic = actionSemanticFromExpression(
          initializer,
          actionCollections,
          pluginSdk,
        );
        if (semantic && actionSemantics.get(name) !== semantic) {
          actionSemantics.set(name, semantic);
          actionsChanged = true;
        }
        continue;
      }

      if (
        ts.isObjectBindingPattern(declaration.name) &&
        (directCollection || aliasedCollection)
      ) {
        for (const element of declaration.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          const sourceName = element.propertyName
            ? propertyNameText(element.propertyName)
            : element.name.text;
          if (!sourceName) continue;
          const semantic = semanticIdentifier(sourceName);
          if (actionSemantics.get(element.name.text) !== semantic) {
            actionSemantics.set(element.name.text, semantic);
            actionsChanged = true;
          }
        }
      }
    }
  }

  return { strings, initializers, actionSemantics };
}

function actionSemanticFromExpression(
  expression: ts.Expression,
  collections: ReadonlySet<string>,
  pluginSdk: ImportedApi,
): string | null {
  const current = unwrapExpression(expression);
  if (ts.isPropertyAccessExpression(current)) {
    const owner = unwrapExpression(current.expression);
    if (
      (ts.isIdentifier(owner) && collections.has(owner.text)) ||
      isDefineActionsCall(owner, pluginSdk)
    ) {
      return semanticIdentifier(current.name.text);
    }
  }
  if (
    ts.isElementAccessExpression(current) &&
    current.argumentExpression &&
    (ts.isStringLiteral(current.argumentExpression) ||
      ts.isNoSubstitutionTemplateLiteral(current.argumentExpression))
  ) {
    const owner = unwrapExpression(current.expression);
    if (
      (ts.isIdentifier(owner) && collections.has(owner.text)) ||
      isDefineActionsCall(owner, pluginSdk)
    ) {
      return semanticIdentifier(current.argumentExpression.text);
    }
  }
  return null;
}

function isDefineActionsCall(
  expression: ts.Expression,
  imported: ImportedApi,
): boolean {
  const current = unwrapExpression(expression);
  if (!ts.isCallExpression(current)) return false;
  const callee = unwrapExpression(current.expression);
  if (ts.isIdentifier(callee)) {
    return imported.named.get(callee.text) === "defineActions";
  }
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression)
  ) {
    return (
      imported.namespaces.has(callee.expression.text) &&
      callee.name.text === "defineActions"
    );
  }
  return false;
}

function resolveStaticExpression(
  expression: ts.Expression,
  initializers: ReadonlyMap<string, ts.Expression>,
  seen = new Set<string>(),
): ts.Expression | null {
  const current = unwrapExpression(expression);
  if (!ts.isIdentifier(current)) return current;
  if (seen.has(current.text)) return null;
  const initializer = initializers.get(current.text);
  if (!initializer) return null;
  seen.add(current.text);
  return resolveStaticExpression(initializer, initializers, seen);
}

function readObjectStaticString(
  object: ts.ObjectLiteralExpression,
  names: readonly string[],
  environment: StaticEnvironment,
): string | null {
  for (const wanted of names) {
    for (const property of object.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        propertyNameText(property.name) === wanted
      ) {
        return evaluateStaticString(property.initializer, environment.strings);
      }
      if (
        ts.isShorthandPropertyAssignment(property) &&
        property.name.text === wanted
      ) {
        return environment.strings.get(property.name.text) ?? null;
      }
    }
  }
  return null;
}

function propertyNameText(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
  )
    return name.text;
  return null;
}

function visitJsxAttributeExpressions(
  attributes: ts.JsxAttributes,
  context: VisitContext,
  visit: (node: ts.Node, context: VisitContext) => void,
  environment: StaticEnvironment,
  skip: ReadonlySet<string> = new Set(),
): void {
  for (const property of attributes.properties) {
    if (
      ts.isJsxAttribute(property) &&
      ts.isIdentifier(property.name) &&
      skip.has(property.name.text)
    )
      continue;
    if (
      !ts.isJsxAttribute(property) ||
      !property.initializer ||
      !ts.isJsxExpression(property.initializer) ||
      !property.initializer.expression
    )
      continue;
    const expression = property.initializer.expression;
    visit(expression, context);
    if (ts.isIdentifier(unwrapExpression(expression))) {
      const resolved = resolveStaticExpression(
        expression,
        environment.initializers,
      );
      if (resolved && resolved !== expression) visit(resolved, context);
    }
  }
}

function hasExtensionSignal(attributes: ts.JsxAttributes): boolean {
  return Boolean(findAttribute(attributes, "extension"));
}

function findAttribute(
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

function jsxAttributeExpression(
  attribute: ts.JsxAttribute,
): ts.Expression | null {
  if (!attribute.initializer || !ts.isJsxExpression(attribute.initializer))
    return null;
  return attribute.initializer.expression
    ? unwrapExpression(attribute.initializer.expression)
    : null;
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

function readStaticStringAttribute(
  attribute: ts.JsxAttribute,
  constants: ReadonlyMap<string, string>,
): string | null {
  const initializer = attribute.initializer;
  if (!initializer) return null;
  if (ts.isStringLiteral(initializer)) return initializer.text.trim() || null;
  if (ts.isJsxExpression(initializer) && initializer.expression) {
    return evaluateStaticString(initializer.expression, constants);
  }
  return null;
}

function readStaticAttributeByName(
  attributes: ts.JsxAttributes,
  name: string,
  constants: ReadonlyMap<string, string>,
): string | null {
  const attribute = findAttribute(attributes, name);
  return attribute ? readStaticStringAttribute(attribute, constants) : null;
}

function evaluateStaticString(
  expression: ts.Expression,
  constants: ReadonlyMap<string, string>,
): string | null {
  const current = unwrapExpression(expression);
  if (
    ts.isStringLiteral(current) ||
    ts.isNoSubstitutionTemplateLiteral(current)
  ) {
    return current.text.trim() || null;
  }
  if (ts.isIdentifier(current)) return constants.get(current.text) ?? null;
  if (
    ts.isBinaryExpression(current) &&
    current.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = evaluateStaticString(current.left, constants);
    const right = evaluateStaticString(current.right, constants);
    return left !== null && right !== null ? `${left}${right}` : null;
  }
  if (ts.isTemplateExpression(current)) {
    let value = current.head.text;
    for (const span of current.templateSpans) {
      const part = evaluateStaticString(span.expression, constants);
      if (part === null) return null;
      value += part + span.literal.text;
    }
    return value.trim() || null;
  }
  return null;
}

function readBooleanAttribute(
  attributes: ts.JsxAttributes,
  name: string,
): boolean | null {
  const attribute = findAttribute(attributes, name);
  if (!attribute) return null;
  if (!attribute.initializer) return true;
  if (
    ts.isJsxExpression(attribute.initializer) &&
    attribute.initializer.expression
  ) {
    if (attribute.initializer.expression.kind === ts.SyntaxKind.TrueKeyword)
      return true;
    if (attribute.initializer.expression.kind === ts.SyntaxKind.FalseKeyword)
      return false;
  }
  return null;
}

function sourceLocation(
  source: ts.SourceFile,
  file: string,
  node: ts.Node,
  component: string,
): CompiledExtensionNode["source"] {
  return {
    file,
    component,
    range: sourceRange(source, node),
    snippet: sourceSnippet(source, node),
  };
}

function sourceSnippet(
  source: ts.SourceFile,
  node: ts.Node,
): string | undefined {
  const start = source.getLineAndCharacterOfPosition(node.getStart(source));
  const line = source.text.split(/\r?\n/)[start.line]?.trim();
  if (!line) return undefined;
  return line.length > 180 ? `${line.slice(0, 177)}...` : line;
}

function sourceRange(source: ts.SourceFile, node: ts.Node) {
  const start = node.getStart(source);
  const location = source.getLineAndCharacterOfPosition(start);
  return {
    start,
    end: node.getEnd(),
    line: location.line + 1,
    column: location.character + 1,
  };
}

function issueAt(
  source: CompiledExtensionNode["source"],
  code: string,
  message: string,
  suggestion?: string,
  severity: ScanIssue["severity"] = "error",
): ScanIssue {
  return {
    severity,
    code,
    message,
    file: source.file,
    line: source.range?.line ?? 1,
    column: source.range?.column ?? 1,
    ...(source.snippet ? { snippet: source.snippet } : {}),
    ...(suggestion ? { suggestion } : {}),
  };
}

function reportIdentityError(
  error: unknown,
  source: CompiledExtensionNode["source"],
  issues: ScanIssue[],
): void {
  if (error instanceof ExtensionIdentityError) {
    const suggestion =
      error.code === "dynamic_explicit_identity"
        ? "Use a static semantic extension name. Do not derive identity from props, request data, translations, Math.random(), Date, crypto or runtime state."
        : error.code === "duplicate_identity"
          ? "Give each semantic surface a distinct stable name."
          : undefined;
    issues.push(issueAt(source, error.code, error.message, suggestion));
    return;
  }
  throw error;
}

function formatNodeLocation(node: CompiledExtensionNode): string {
  const range = node.source.range;
  return `${node.source.file}:${range?.line ?? 1}:${range?.column ?? 1}`;
}

function compareNodes(
  left: CompiledExtensionNode,
  right: CompiledExtensionNode,
): number {
  return (
    left.key.localeCompare(right.key) ||
    left.semanticKind.localeCompare(right.semanticKind) ||
    left.source.file.localeCompare(right.source.file) ||
    (left.source.range?.start ?? 0) - (right.source.range?.start ?? 0)
  );
}

function compareSdkDefinitions(
  left: CompiledSdkDefinition,
  right: CompiledSdkDefinition,
): number {
  return (
    left.source.file.localeCompare(right.source.file) ||
    (left.source.range?.start ?? 0) - (right.source.range?.start ?? 0) ||
    left.helper.localeCompare(right.helper)
  );
}

function sortIssues(issues: readonly ScanIssue[]): ScanIssue[] {
  return [...issues].sort(
    (left, right) =>
      left.file.localeCompare(right.file) ||
      left.line - right.line ||
      left.column - right.column ||
      left.code.localeCompare(right.code),
  );
}
