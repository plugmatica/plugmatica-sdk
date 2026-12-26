import { walkPluginSource } from "../sourceFiles";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { jsxAttributeString, jsxAttributeRawText, sourceLocation } from "./ast";

import {
  analyzeRawTextExpression,
  containsLikelyNaturalLanguageText,
} from "./expression";
import { TRANSLATABLE_UI_PROPS } from "./raw";
import {
  materializeLocaleFragments,
  readLocaleFragments,
  writeLocaleFragments,
} from "./fragments";

/**
 * Options controlling automatic extraction/fixing of plugin-local i18n messages.
 */
export type I18nFixOptions = {
  /**
   * Plugin key.
   */
  pluginKey: string;
  /**
   * Plugin frontend source directory.
   */
  sourceDir: string;
  /**
   * Frontend workspace root.
   */
  frontendRoot: string;
  /**
   * Default locale for generated localization resources.
   */
  defaultLocale?: string;
  /**
   * Directory containing plugin locale dictionaries.
   */
  localesDir?: string;
  /** Analyze and report without modifying source/catalog files. */
  dryRun?: boolean;
};

/**
 * One source rewrite applied by the plugin i18n fixer.
 */
export type I18nFixApplied = {
  /**
   * Source file path.
   */
  file: string;
  /**
   * One-based source line when available.
   */
  line: number;
  /**
   * One-based source column when available.
   */
  column: number;
  /**
   * Plugin-local i18n key assigned to the rewritten message.
   */
  key: string;
  /**
   * Default message text.
   */
  defaultMessage: string;
};

/**
 * One raw message that the i18n fixer intentionally left unchanged.
 */
export type I18nFixSkipped = {
  /**
   * Source file path.
   */
  file: string;
  /**
   * One-based source line when available.
   */
  line: number;
  /**
   * One-based source column when available.
   */
  column: number;
  /**
   * Default message text.
   */
  defaultMessage: string;
  /**
   * Reason this raw message could not be rewritten safely.
   */
  reason: string;
};

/**
 * Conflicting default messages that prevent a safe automatic i18n rewrite.
 */
export type I18nFixConflict = {
  /**
   * Plugin-local i18n key assigned to the rewritten message.
   */
  key: string;
  /**
   * Existing catalogue value involved in a conflict.
   */
  existing: string;
  /**
   * Incoming default message involved in a conflict.
   */
  incoming: string;
  /**
   * Source file path.
   */
  file: string;
  /**
   * One-based source line when available.
   */
  line: number;
  /**
   * One-based source column when available.
   */
  column: number;
};

/**
 * Result of applying plugin i18n source and catalogue fixes.
 */
export type I18nFixResult = {
  /**
   * Plugin key.
   */
  pluginKey: string;
  /**
   * Path to the plugin default-locale catalogue.
   */
  catalogPath: string;
  /**
   * Source files changed by the fixer.
   */
  changedFiles: string[];
  /**
   * Safe rewrites applied.
   */
  applied: I18nFixApplied[];
  /**
   * Raw messages that were intentionally not rewritten.
   */
  skipped: I18nFixSkipped[];
  /**
   * Catalogue conflicts that require author resolution.
   */
  conflicts: I18nFixConflict[];
  /**
   * Whether the default catalogue was created.
   */
  catalogCreated: boolean;
  /**
   * Whether an existing catalogue changed.
   */
  catalogUpdated: boolean;
};

type CandidateKind =
  | "property"
  | "attribute"
  | "jsx-text"
  | "jsx-expression"
  | "definition-label"
  | "structured-label"
  | "contribute-property"
  | "plugin-message-property";

type ContributeTranslator =
  | { kind: "identifier"; name: string; addBinding: boolean }
  | { kind: "property"; object: string };

type Candidate = {
  kind: CandidateKind;
  node: ts.Node;
  key: string;
  value: string;
  translator?: string;
  component?: SafeComponent;
  definition?: ts.ObjectLiteralExpression;
  promoteDefinitionLabelKey?: boolean;
  contributeFunction?: ts.FunctionLikeDeclaration;
  contributeTranslator?: ContributeTranslator;
  location: { file: string; line: number; column: number };
};

type SafeComponent = {
  node: ts.FunctionLikeDeclaration;
  translator: string;
  addHook: boolean;
};

type MovedStatement = {
  statement: ts.VariableStatement;
  component: SafeComponent;
};

type FilePlan = {
  source: ts.SourceFile;
  absoluteFile: string;
  relativeFile: string;
  candidates: Candidate[];
  skipped: I18nFixSkipped[];
  components: Map<number, SafeComponent>;
  movedStatements: Map<number, MovedStatement>;
};

const COMPONENT_SUFFIXES = ["Page", "View", "Screen", "Panel", "Component"];
const SEMANTIC_ID_PROPERTIES = [
  "name",
  "id",
  "key",
  "accessorKey",
  "extension",
];

/**
 * Rewrites mechanically safe raw user-facing strings to Plugmatica i18n and
 * creates/merges the default locale catalog. Normal component copy uses
 * usePluginI18n().t(...); statically declared table headers use PluginMessage
 * so descriptor arrays can stay outside React hook scope.
 *
 * The fixer is deliberately conservative. It only rewrites copy when both a
 * stable semantic translation key and a safe render strategy can be determined.
 * Anything else remains untouched so the normal strict build can explain what
 * still needs a developer-provided key.
 *
 * @param options - Options controlling the operation.
 * @returns Applied/skipped/conflicting rewrites and catalogue update result.
 */
export function fixPluginI18n(options: I18nFixOptions): I18nFixResult {
  const sourceRoot = path.resolve(options.sourceDir);
  const frontendRoot = path.resolve(options.frontendRoot);
  const locale = options.defaultLocale ?? "en-GB";
  const localesDir = path.resolve(frontendRoot, options.localesDir ?? "i18n");
  const catalogPath = path.join(localesDir, `${locale}.json`);
  const splitAuthoring = Boolean(readLocaleFragments(frontendRoot, locale));
  materializeLocaleFragments({ frontendRoot, localesDir });
  const catalogExisted = fs.existsSync(catalogPath);
  const existingCatalog = readCatalog(catalogPath);

  const plans = (
    fs.existsSync(sourceRoot)
      ? walkPluginSource(sourceRoot, ["build", "generated"])
      : []
  )
    .filter((file) => /\.(ts|tsx|js|jsx)$/.test(file))
    .map((file) => buildFilePlan(file, sourceRoot));

  const conflicts: I18nFixConflict[] = [];
  const conflictedKeys = new Set<string>();
  const acceptedByKey = new Map<string, Candidate[]>();

  for (const plan of plans) {
    for (const originalCandidate of plan.candidates) {
      let candidate = originalCandidate;
      const existing = existingCatalog[candidate.key];
      if (existing !== undefined && existing !== candidate.value) {
        const fallbackKey = conflictFallbackKey(candidate.key, candidate.value);
        const fallbackExisting = existingCatalog[fallbackKey];
        if (
          fallbackExisting === undefined ||
          fallbackExisting === candidate.value
        ) {
          candidate = { ...candidate, key: fallbackKey };
          const index = plan.candidates.indexOf(originalCandidate);
          if (index >= 0) plan.candidates[index] = candidate;
        } else {
          conflicts.push({
            key: candidate.key,
            existing,
            incoming: candidate.value,
            ...candidate.location,
          });
          conflictedKeys.add(candidate.key);
          continue;
        }
      }

      const siblings = acceptedByKey.get(candidate.key) ?? [];
      const different = siblings.find((item) => item.value !== candidate.value);
      if (different) {
        const fallbackKey = conflictFallbackKey(candidate.key, candidate.value);
        const fallbackSiblings = acceptedByKey.get(fallbackKey) ?? [];
        const fallbackDifferent = fallbackSiblings.find(
          (item) => item.value !== candidate.value,
        );
        if (!fallbackDifferent) {
          candidate = { ...candidate, key: fallbackKey };
          const index = plan.candidates.indexOf(originalCandidate);
          if (index >= 0) plan.candidates[index] = candidate;
          fallbackSiblings.push(candidate);
          acceptedByKey.set(fallbackKey, fallbackSiblings);
          continue;
        }

        conflicts.push({
          key: candidate.key,
          existing: different.value,
          incoming: candidate.value,
          ...candidate.location,
        });
        conflictedKeys.add(candidate.key);
        continue;
      }
      siblings.push(candidate);
      acceptedByKey.set(candidate.key, siblings);
    }
  }

  const applied: I18nFixApplied[] = [];
  const changedFiles: string[] = [];
  const skipped = plans.flatMap((plan) => plan.skipped);

  for (const plan of plans) {
    const accepted = plan.candidates.filter(
      (candidate) => !conflictedKeys.has(candidate.key),
    );
    if (accepted.length === 0) continue;

    for (const candidate of accepted) {
      applied.push({
        ...candidate.location,
        key: candidate.key,
        defaultMessage: candidate.value,
      });
    }

    if (!options.dryRun) {
      const transformed = rewriteFile(plan, accepted);
      if (transformed !== plan.source.getFullText()) {
        fs.writeFileSync(plan.absoluteFile, transformed);
        changedFiles.push(plan.relativeFile);
      }
    }
  }

  const nextCatalog = { ...existingCatalog };
  for (const [key, candidates] of acceptedByKey) {
    const first = conflictedKeys.has(key) ? undefined : candidates[0];
    if (first && nextCatalog[key] === undefined) nextCatalog[key] = first.value;
  }

  const catalogChanged = !sameDictionary(existingCatalog, nextCatalog);
  if (
    !options.dryRun &&
    (catalogChanged || (!catalogExisted && applied.length > 0))
  ) {
    if (splitAuthoring) {
      writeLocaleFragments(frontendRoot, locale, nextCatalog);
      materializeLocaleFragments({ frontendRoot, localesDir });
    } else {
      fs.mkdirSync(localesDir, { recursive: true });
      fs.writeFileSync(
        catalogPath,
        `${JSON.stringify(sortDictionary(nextCatalog), null, 2)}\n`,
      );
    }
  }

  return {
    pluginKey: options.pluginKey,
    catalogPath,
    changedFiles,
    applied,
    skipped,
    conflicts,
    catalogCreated: !catalogExisted && applied.length > 0,
    catalogUpdated: catalogExisted && catalogChanged,
  };
}

/**
 * Format an i18n fix result for CLI output.
 *
 * @param result - i18n fix result to format.
 * @param dryRun - Whether output should describe changes without treating them as written.
 * @returns Formatted i18n fix summary.
 */
export function formatI18nFixResult(
  result: I18nFixResult,
  dryRun = false,
): string {
  const verb = dryRun ? "Would rewrite" : "Rewrote";
  const lines = [
    `${verb} ${result.applied.length} i18n reference(s) across ${new Set(result.applied.map((item) => item.file)).size} file(s).`,
  ];

  if (result.applied.length > 0) {
    lines.push(`${dryRun ? "Would update" : "Updated"} ${result.catalogPath}.`);
  }

  if (result.skipped.length > 0) {
    lines.push(
      `Skipped ${result.skipped.length} raw string(s) that need a developer-provided semantic key:`,
    );
    for (const item of result.skipped) {
      lines.push(
        `  - ${item.file}:${item.line}:${item.column} '${truncate(item.defaultMessage)}' — ${item.reason}`,
      );
    }
  }

  if (result.conflicts.length > 0) {
    lines.push(`Found ${result.conflicts.length} translation key conflict(s):`);
    for (const conflict of result.conflicts) {
      lines.push(
        `  - ${conflict.file}:${conflict.line}:${conflict.column} ${conflict.key}: ` +
          `existing '${truncate(conflict.existing)}', source '${truncate(conflict.incoming)}'`,
      );
    }
  }

  if (
    result.applied.length === 0 &&
    result.skipped.length === 0 &&
    result.conflicts.length === 0
  ) {
    lines.push("No fixable raw user-facing strings found.");
  }

  return lines.join("\n");
}

function buildFilePlan(absoluteFile: string, sourceRoot: string): FilePlan {
  const text = fs.readFileSync(absoluteFile, "utf8");
  const relativeFile = path
    .relative(sourceRoot, absoluteFile)
    .split(path.sep)
    .join("/");
  const source = ts.createSourceFile(
    absoluteFile,
    text,
    ts.ScriptTarget.Latest,
    true,
    absoluteFile.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const fileScope = scopeFromFile(absoluteFile);
  const candidates: Candidate[] = [];
  const skipped: I18nFixSkipped[] = [];
  const components = new Map<number, SafeComponent>();
  const movedStatements = new Map<number, MovedStatement>();

  const addCandidate = (
    node: ts.Node,
    kind: CandidateKind,
    value: string,
    key: string | null,
  ): void => {
    if (!looksLikeUserFacingText(value)) return;
    const location = sourceLocation(source, relativeFile, node);
    if (!key) {
      skipped.push({
        ...location,
        defaultMessage: value,
        reason:
          "Plugmatica cannot derive a stable semantic translation key for this location.",
      });
      return;
    }

    let componentNode = findSafeComponent(node);
    let movableStatement: ts.VariableStatement | null = null;

    if (!componentNode) {
      const movable = findSingleComponentModuleConstant(node, source);
      if (movable) {
        componentNode = movable.component;
        movableStatement = movable.statement;
      }
    }

    if (!componentNode) {
      skipped.push({
        ...location,
        defaultMessage: value,
        reason:
          "The string is outside a React component and its containing module-level constant cannot be safely moved into a single consuming component.",
      });
      return;
    }

    let component = components.get(componentNode.pos);
    if (!component) {
      const existingTranslator = findExistingTranslator(componentNode);
      const translator =
        existingTranslator ?? chooseTranslatorIdentifier(componentNode);
      component = {
        node: componentNode,
        translator,
        addHook: existingTranslator == null,
      };
      components.set(componentNode.pos, component);
    }

    if (movableStatement) {
      movedStatements.set(movableStatement.pos, {
        statement: movableStatement,
        component,
      });
    }

    candidates.push({
      kind,
      node,
      key,
      value,
      translator: component.translator,
      component,
      location,
    });
  };

  const addStaticCandidate = ({
    node,
    kind,
    value,
    key,
    definition,
    promoteDefinitionLabelKey = false,
  }: {
    node: ts.Node;
    kind: "definition-label" | "structured-label";
    value: string;
    key: string;
    definition: ts.ObjectLiteralExpression;
    promoteDefinitionLabelKey?: boolean;
    contributeFunction?: ts.FunctionLikeDeclaration;
    contributeTranslator?: ContributeTranslator;
  }): void => {
    if (!looksLikeUserFacingText(value)) return;
    candidates.push({
      kind,
      node,
      key,
      value,
      definition,
      promoteDefinitionLabelKey,
      location: sourceLocation(source, relativeFile, node),
    });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && !isDeclareMessagesProperty(node)) {
      const propertyName = staticPropertyName(node.name);
      if (propertyName && TRANSLATABLE_UI_PROPS.has(propertyName)) {
        const value = staticString(node.initializer);
        const raw = analyzeRawTextExpression(node.initializer);
        if (!value && raw && containsLikelyNaturalLanguageText(raw)) {
          skipped.push({
            ...sourceLocation(source, relativeFile, node),
            defaultMessage: raw.sample,
            reason:
              'Interpolated user-facing copy cannot be auto-rewritten safely. Translate it explicitly with a static key and parameters, for example t("key", { count }).',
          });
        }
        if (
          value &&
          propertyName === "header" &&
          isStaticColumnHeaderProperty(node)
        ) {
          const key = propertyTranslationKey(
            node,
            source,
            fileScope,
            propertyName,
          );
          if (key) {
            candidates.push({
              kind: "plugin-message-property",
              node,
              key,
              value,
              location: sourceLocation(source, relativeFile, node),
            });
            ts.forEachChild(node, visit);
            return;
          }
        }

        if (value && propertyName === "label") {
          const definition = enclosingDefineExtensionObject(node);
          if (definition && node.parent === definition) {
            const key = defineExtensionLabelKey(definition);
            if (key) {
              addStaticCandidate({
                node,
                kind: "definition-label",
                value,
                key,
                definition,
              });
              ts.forEachChild(node, visit);
              return;
            }
          }

          if (
            definition &&
            isInsideDefineExtensionContribute(node, definition)
          ) {
            const explicitLabelKey = staticSibling(definition, ["labelKey"]);
            const outerLabel = staticSibling(definition, ["label"]);
            const key = explicitLabelKey ?? defineExtensionLabelKey(definition);

            if (key && (!outerLabel || outerLabel === value)) {
              addStaticCandidate({
                node,
                kind: "structured-label",
                value,
                key,
                definition,
                promoteDefinitionLabelKey: !explicitLabelKey && !outerLabel,
              });
              ts.forEachChild(node, visit);
              return;
            }
          }
        }

        if (value) {
          const definition = enclosingDefineExtensionObject(node);
          if (
            definition &&
            isInsideDefineExtensionContribute(node, definition)
          ) {
            const contributeFunction =
              enclosingDefineExtensionContributeFunction(node, definition);
            const translator = contributeFunction
              ? resolveContributeTranslator(contributeFunction)
              : null;
            const key = contributePropertyTranslationKey(
              node,
              definition,
              propertyName,
            );

            if (contributeFunction && translator && key) {
              candidates.push({
                kind: "contribute-property",
                node,
                key,
                value,
                contributeFunction,
                contributeTranslator: translator,
                location: sourceLocation(source, relativeFile, node),
              });
            } else {
              skipped.push({
                ...sourceLocation(source, relativeFile, node),
                defaultMessage: value,
                reason:
                  "This user-facing contribution value is created at runtime, but Plugmatica cannot safely expose the contribution translator for this callback shape. Use contribute: ({ ..., t }) => ... and translate it explicitly.",
              });
            }
          } else {
            addCandidate(
              node,
              "property",
              value,
              propertyTranslationKey(node, source, fileScope, propertyName),
            );
          }
        }
      }
    }

    if (ts.isJsxAttribute(node)) {
      const propertyName = jsxAttributeName(node);
      if (propertyName && TRANSLATABLE_UI_PROPS.has(propertyName)) {
        const value = jsxAttributeString(node);
        const raw = jsxAttributeRawText(node);
        if (!value && raw && containsLikelyNaturalLanguageText(raw)) {
          skipped.push({
            ...sourceLocation(source, relativeFile, node),
            defaultMessage: raw.sample,
            reason:
              'Interpolated user-facing copy cannot be auto-rewritten safely. Translate it explicitly with a static key and parameters, for example t("key", { value }).',
          });
        }
        if (value)
          addCandidate(
            node,
            "attribute",
            value,
            attributeTranslationKey(node, source, fileScope, propertyName),
          );
      }
    }

    if (ts.isJsxText(node)) {
      const value = node.text.replace(/\s+/g, " ").trim();
      if (value)
        addCandidate(
          node,
          "jsx-text",
          value,
          jsxChildTranslationKey(node, source, fileScope, value),
        );
    }

    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      const value = staticString(node.expression);
      const raw = analyzeRawTextExpression(node.expression);
      if (!value && raw && containsLikelyNaturalLanguageText(raw)) {
        skipped.push({
          ...sourceLocation(source, relativeFile, node),
          defaultMessage: raw.sample,
          reason:
            'Interpolated JSX copy cannot be auto-rewritten safely. Translate it explicitly with a static key and parameters, for example t("key", { value }).',
        });
      }
      if (value)
        addCandidate(
          node,
          "jsx-expression",
          value,
          jsxChildTranslationKey(node, source, fileScope, value),
        );
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return {
    source,
    absoluteFile,
    relativeFile,
    candidates,
    skipped,
    components,
    movedStatements,
  };
}

function rewriteFile(plan: FilePlan, candidates: Candidate[]): string {
  const candidateByPos = new Map(
    candidates.map((candidate) => [candidate.node.pos, candidate]),
  );
  const requiredComponents = new Map<number, SafeComponent>();
  const requiredContributeTranslators = new Map<number, ContributeTranslator>();
  const promotedDefinitionKeys = new Map<number, string>();

  for (const candidate of candidates) {
    if (candidate.component) {
      requiredComponents.set(candidate.component.node.pos, candidate.component);
    }
    if (candidate.contributeFunction && candidate.contributeTranslator) {
      requiredContributeTranslators.set(
        candidate.contributeFunction.pos,
        candidate.contributeTranslator,
      );
    }
    if (
      candidate.definition &&
      candidate.promoteDefinitionLabelKey &&
      candidate.kind === "structured-label"
    ) {
      promotedDefinitionKeys.set(candidate.definition.pos, candidate.key);
    }
  }

  const movedByComponent = new Map<number, ts.VariableStatement[]>();
  for (const moved of plan.movedStatements.values()) {
    if (!requiredComponents.has(moved.component.node.pos)) continue;
    const list = movedByComponent.get(moved.component.node.pos) ?? [];
    list.push(moved.statement);
    movedByComponent.set(moved.component.node.pos, list);
  }
  for (const list of movedByComponent.values())
    list.sort((a, b) => a.pos - b.pos);

  const needsImport = Array.from(requiredComponents.values()).some(
    (component) => component.addHook,
  );
  const needsPluginMessageImport = candidates.some(
    (candidate) => candidate.kind === "plugin-message-property",
  );

  const transformer: ts.TransformerFactory<ts.SourceFile> = (context) => {
    const replaceCandidate = (
      node: ts.Node,
    ): ts.VisitResult<ts.Node> | null | undefined => {
      const candidate = candidateByPos.get(node.pos);
      if (!candidate) return null;

      if (
        candidate.kind === "definition-label" &&
        ts.isPropertyAssignment(node)
      ) {
        return ts.factory.updatePropertyAssignment(
          node,
          ts.factory.createIdentifier("labelKey"),
          ts.factory.createStringLiteral(candidate.key),
        );
      }

      if (
        candidate.kind === "structured-label" &&
        ts.isPropertyAssignment(node)
      ) {
        // This label duplicates the extension definition label/labelKey.
        // Returning undefined from a TypeScript transformer removes the
        // redundant property; null means "no replacement" and would leave
        // the raw user-facing string in the contribution.
        return undefined;
      }

      if (
        candidate.kind === "contribute-property" &&
        ts.isPropertyAssignment(node) &&
        candidate.contributeTranslator
      ) {
        const translator = candidate.contributeTranslator;
        const expression =
          translator.kind === "identifier"
            ? ts.factory.createIdentifier(translator.name)
            : ts.factory.createPropertyAccessExpression(
                ts.factory.createIdentifier(translator.object),
                "t",
              );
        const call = ts.factory.createCallExpression(expression, undefined, [
          ts.factory.createStringLiteral(candidate.key),
        ]);
        return ts.factory.updatePropertyAssignment(node, node.name, call);
      }

      if (
        candidate.kind === "plugin-message-property" &&
        ts.isPropertyAssignment(node)
      ) {
        const message = ts.factory.createJsxSelfClosingElement(
          ts.factory.createIdentifier("PluginMessage"),
          undefined,
          ts.factory.createJsxAttributes([
            ts.factory.createJsxAttribute(
              ts.factory.createIdentifier("id"),
              ts.factory.createStringLiteral(candidate.key),
            ),
          ]),
        );
        const renderMessage = ts.factory.createArrowFunction(
          undefined,
          undefined,
          [],
          undefined,
          ts.factory.createToken(ts.SyntaxKind.EqualsGreaterThanToken),
          message,
        );
        return ts.factory.updatePropertyAssignment(
          node,
          node.name,
          renderMessage,
        );
      }

      if (!candidate.translator) return null;

      const call = ts.factory.createCallExpression(
        ts.factory.createIdentifier(candidate.translator),
        undefined,
        [ts.factory.createStringLiteral(candidate.key)],
      );

      if (candidate.kind === "property" && ts.isPropertyAssignment(node)) {
        return ts.factory.updatePropertyAssignment(node, node.name, call);
      }
      if (candidate.kind === "attribute" && ts.isJsxAttribute(node)) {
        return ts.factory.updateJsxAttribute(
          node,
          node.name,
          ts.factory.createJsxExpression(undefined, call),
        );
      }
      if (candidate.kind === "jsx-text" && ts.isJsxText(node)) {
        return ts.factory.createJsxExpression(undefined, call);
      }
      if (candidate.kind === "jsx-expression" && ts.isJsxExpression(node)) {
        return ts.factory.updateJsxExpression(node, call);
      }
      return null;
    };

    const candidateOnlyVisit: ts.Visitor = (node) => {
      const replacement = replaceCandidate(node);
      if (replacement !== null) return replacement;
      return ts.visitEachChild(node, candidateOnlyVisit, context);
    };

    const visit: ts.Visitor = (node) => {
      if (
        ts.isVariableStatement(node) &&
        ts.isSourceFile(node.parent) &&
        plan.movedStatements.has(node.pos)
      ) {
        // The statement is re-inserted inside its sole consuming component.
        return undefined;
      }

      const replacement = replaceCandidate(node);
      if (replacement !== null) return replacement;

      let visited = ts.visitEachChild(node, visit, context);

      const contributeTranslator = requiredContributeTranslators.get(node.pos);
      if (
        contributeTranslator?.kind === "identifier" &&
        contributeTranslator.addBinding &&
        isSupportedFunctionLike(visited)
      ) {
        visited = addContributeTranslatorBinding(
          visited,
          contributeTranslator.name,
        );
      }

      const promotedLabelKey = promotedDefinitionKeys.get(node.pos);
      if (promotedLabelKey && ts.isObjectLiteralExpression(visited)) {
        const alreadyHasLabelKey = visited.properties.some(
          (property) =>
            ts.isPropertyAssignment(property) &&
            staticPropertyName(property.name) === "labelKey",
        );
        if (!alreadyHasLabelKey) {
          visited = ts.factory.updateObjectLiteralExpression(visited, [
            ...visited.properties,
            ts.factory.createPropertyAssignment(
              ts.factory.createIdentifier("labelKey"),
              ts.factory.createStringLiteral(promotedLabelKey),
            ),
          ]);
        }
      }

      const component = requiredComponents.get(node.pos);
      if (component && isFunctionLikeWithBody(visited)) {
        let componentNode: ts.FunctionLikeDeclaration = visited;
        const moved = (movedByComponent.get(node.pos) ?? []).map(
          (statement) =>
            ts.visitNode(statement, candidateOnlyVisit) as ts.VariableStatement,
        );
        if (moved.length > 0) {
          componentNode = prependComponentStatements(componentNode, moved);
        }
        if (component.addHook) {
          componentNode = addI18nHook(componentNode, component.translator);
        }
        visited = componentNode;
      }
      return visited;
    };

    return (sourceFile) => {
      let next = ts.visitEachChild(sourceFile, visit, context);
      if (needsImport) next = ensurePluginSdkImport(next, "usePluginI18n");
      if (needsPluginMessageImport)
        next = ensurePluginSdkImport(next, "PluginMessage");
      return next;
    };
  };

  const transformed = ts.transform(plan.source, [transformer]);
  try {
    const output = ts
      .createPrinter({ newLine: ts.NewLineKind.LineFeed })
      .printFile(transformed.transformed[0] as ts.SourceFile);
    return output.endsWith("\n") ? output : `${output}\n`;
  } finally {
    transformed.dispose();
  }
}

function addI18nHook<T extends ts.FunctionLikeDeclaration>(
  node: T,
  translator: string,
): T {
  const hook = ts.factory.createVariableStatement(
    undefined,
    ts.factory.createVariableDeclarationList(
      [
        ts.factory.createVariableDeclaration(
          ts.factory.createObjectBindingPattern([
            ts.factory.createBindingElement(
              undefined,
              translator === "t" ? undefined : ts.factory.createIdentifier("t"),
              ts.factory.createIdentifier(translator),
              undefined,
            ),
          ]),
          undefined,
          undefined,
          ts.factory.createCallExpression(
            ts.factory.createIdentifier("usePluginI18n"),
            undefined,
            [],
          ),
        ),
      ],
      ts.NodeFlags.Const,
    ),
  );

  return prependComponentStatements(node, [hook]);
}

function prependComponentStatements<T extends ts.FunctionLikeDeclaration>(
  node: T,
  statements: readonly ts.Statement[],
): T {
  const body = node.body;
  if (!body || statements.length === 0) return node;

  const nextBody = ts.isBlock(body)
    ? ts.factory.updateBlock(body, [...statements, ...body.statements])
    : ts.factory.createBlock(
        [
          ...statements,
          ts.factory.createReturnStatement(body as ts.Expression),
        ],
        true,
      );

  return updateComponentFunction(node, node.parameters, nextBody);
}

/** Preserve a component function's shape when updating its body or parameters. */
function updateComponentFunction<T extends ts.FunctionLikeDeclaration>(
  node: T,
  parameters: readonly ts.ParameterDeclaration[],
  body: ts.ConciseBody | undefined,
): T {
  if (ts.isFunctionDeclaration(node)) {
    return ts.factory.updateFunctionDeclaration(
      node,
      node.modifiers,
      node.asteriskToken,
      node.name,
      node.typeParameters,
      parameters,
      node.type,
      body as ts.Block | undefined,
    ) as T;
  }
  if (ts.isFunctionExpression(node)) {
    return ts.factory.updateFunctionExpression(
      node,
      node.modifiers,
      node.asteriskToken,
      node.name,
      node.typeParameters,
      parameters,
      node.type,
      body as ts.Block,
    ) as T;
  }
  if (ts.isArrowFunction(node) && body) {
    return ts.factory.updateArrowFunction(
      node,
      node.modifiers,
      node.typeParameters,
      parameters,
      node.type,
      node.equalsGreaterThanToken,
      body,
    ) as T;
  }
  return node;
}

function importModuleSpecifier(
  declaration: ts.ImportDeclaration,
): string | null {
  return ts.isStringLiteralLike(declaration.moduleSpecifier)
    ? declaration.moduleSpecifier.text
    : null;
}

function ensurePluginSdkImport(
  source: ts.SourceFile,
  name: "usePluginI18n" | "PluginMessage",
): ts.SourceFile {
  const imports = source.statements.filter(ts.isImportDeclaration);
  for (const declaration of imports) {
    if (importModuleSpecifier(declaration) !== "@plugmatica/plugin-sdk") {
      continue;
    }
    const clause = declaration.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const named = clause.namedBindings;
    if (named && ts.isNamedImports(named)) {
      if (named.elements.some((element) => element.name.text === name))
        return source;
      const updated = ts.factory.updateImportDeclaration(
        declaration,
        declaration.modifiers,
        ts.factory.updateImportClause(
          clause,
          clause.isTypeOnly,
          clause.name,
          ts.factory.updateNamedImports(named, [
            ...named.elements,
            ts.factory.createImportSpecifier(
              false,
              undefined,
              ts.factory.createIdentifier(name),
            ),
          ]),
        ),
        declaration.moduleSpecifier,
        declaration.attributes,
      );
      return ts.factory.updateSourceFile(
        source,
        source.statements.map((statement) =>
          statement === declaration ? updated : statement,
        ),
      );
    }
  }

  const added = ts.factory.createImportDeclaration(
    undefined,
    ts.factory.createImportClause(
      false,
      undefined,
      ts.factory.createNamedImports([
        ts.factory.createImportSpecifier(
          false,
          undefined,
          ts.factory.createIdentifier(name),
        ),
      ]),
    ),
    ts.factory.createStringLiteral("@plugmatica/plugin-sdk"),
    undefined,
  );

  let insertAt = 0;
  while (
    insertAt < source.statements.length &&
    ts.isImportDeclaration(source.statements[insertAt])
  ) {
    insertAt += 1;
  }
  return ts.factory.updateSourceFile(source, [
    ...source.statements.slice(0, insertAt),
    added,
    ...source.statements.slice(insertAt),
  ]);
}

function findSingleComponentModuleConstant(
  node: ts.Node,
  source: ts.SourceFile,
): {
  statement: ts.VariableStatement;
  component: ts.FunctionLikeDeclaration;
} | null {
  let statement: ts.VariableStatement | null = null;
  for (
    let current: ts.Node | undefined = node;
    current;
    current = current.parent
  ) {
    if (ts.isVariableStatement(current) && ts.isSourceFile(current.parent)) {
      statement = current;
      break;
    }
  }
  if (!statement) return null;
  if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) return null;
  if (statement.declarationList.declarations.length !== 1) return null;
  if (
    statement.modifiers?.some(
      (modifier) =>
        modifier.kind === ts.SyntaxKind.ExportKeyword ||
        modifier.kind === ts.SyntaxKind.DefaultKeyword,
    )
  )
    return null;

  const declaration = statement.declarationList.declarations[0]!;
  if (!ts.isIdentifier(declaration.name) || !declaration.initializer)
    return null;
  const identifier = declaration.name.text;

  const consumers = new Map<number, ts.FunctionLikeDeclaration>();
  let unsafeReference = false;

  const visit = (child: ts.Node): void => {
    if (child === statement) return;
    if (ts.isIdentifier(child) && child.text === identifier) {
      const component = findSafeComponent(child);
      if (!component) {
        unsafeReference = true;
        return;
      }
      consumers.set(component.pos, component);
    }
    ts.forEachChild(child, visit);
  };
  visit(source);

  if (unsafeReference || consumers.size !== 1) return null;
  return { statement, component: Array.from(consumers.values())[0]! };
}

function findSafeComponent(node: ts.Node): ts.FunctionLikeDeclaration | null {
  const functions: ts.FunctionLikeDeclaration[] = [];
  for (
    let current: ts.Node | undefined = node.parent;
    current;
    current = current.parent
  ) {
    if (isSupportedFunctionLike(current)) functions.push(current);
  }

  for (let index = functions.length - 1; index >= 0; index -= 1) {
    const fn = functions[index]!;
    if (!isTopLevelFunction(fn)) continue;
    const name = functionName(fn);
    if (name && /^[A-Z]/.test(name)) return fn;
  }
  return null;
}

function isTopLevelFunction(node: ts.FunctionLikeDeclaration): boolean {
  if (ts.isFunctionDeclaration(node)) return ts.isSourceFile(node.parent);
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const declaration = node.parent;
    return (
      ts.isVariableDeclaration(declaration) &&
      ts.isVariableDeclarationList(declaration.parent) &&
      ts.isVariableStatement(declaration.parent.parent) &&
      ts.isSourceFile(declaration.parent.parent.parent)
    );
  }
  return false;
}

function functionName(node: ts.FunctionLikeDeclaration): string | null {
  if (
    (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) &&
    node.name
  ) {
    return node.name.text;
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name))
      return parent.name.text;
  }
  return null;
}

function findExistingTranslator(
  node: ts.FunctionLikeDeclaration,
): string | null {
  if (!node.body || !ts.isBlock(node.body)) return null;
  for (const statement of node.body.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        !declaration.initializer ||
        !isUsePluginI18nCall(declaration.initializer)
      )
        continue;
      if (ts.isObjectBindingPattern(declaration.name)) {
        for (const element of declaration.name.elements) {
          const sourceName =
            element.propertyName && ts.isIdentifier(element.propertyName)
              ? element.propertyName.text
              : ts.isIdentifier(element.name)
                ? element.name.text
                : null;
          if (sourceName === "t" && ts.isIdentifier(element.name))
            return element.name.text;
        }
      }
    }
  }
  return null;
}

function chooseTranslatorIdentifier(node: ts.FunctionLikeDeclaration): string {
  const identifiers = new Set<string>();
  const visit = (child: ts.Node): void => {
    if (ts.isIdentifier(child)) identifiers.add(child.text);
    ts.forEachChild(child, visit);
  };
  visit(node);
  return identifiers.has("t") ? "translate" : "t";
}

function isUsePluginI18nCall(node: ts.Expression): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "usePluginI18n"
  );
}

function enclosingDefineExtensionObject(
  node: ts.Node,
): ts.ObjectLiteralExpression | null {
  for (
    let current: ts.Node | undefined = node.parent;
    current;
    current = current.parent
  ) {
    if (
      ts.isObjectLiteralExpression(current) &&
      ts.isCallExpression(current.parent) &&
      current.parent.arguments[0] === current &&
      ts.isIdentifier(current.parent.expression) &&
      current.parent.expression.text === "defineExtension"
    ) {
      return current;
    }
  }
  return null;
}

function enclosingDefineExtensionContributeFunction(
  node: ts.Node,
  definition: ts.ObjectLiteralExpression,
): ts.FunctionLikeDeclaration | null {
  for (
    let current: ts.Node | undefined = node.parent;
    current && current !== definition;
    current = current.parent
  ) {
    if (
      (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) &&
      ts.isPropertyAssignment(current.parent) &&
      current.parent.parent === definition &&
      staticPropertyName(current.parent.name) === "contribute"
    ) {
      return current;
    }
  }
  return null;
}

function isInsideDefineExtensionContribute(
  node: ts.Node,
  definition: ts.ObjectLiteralExpression,
): boolean {
  return enclosingDefineExtensionContributeFunction(node, definition) !== null;
}

function resolveContributeTranslator(
  contribute: ts.FunctionLikeDeclaration,
): ContributeTranslator | null {
  const first = contribute.parameters[0];
  if (!first) {
    return {
      kind: "identifier",
      name: chooseTranslatorIdentifier(contribute),
      addBinding: true,
    };
  }

  if (ts.isIdentifier(first.name)) {
    return { kind: "property", object: first.name.text };
  }

  if (!ts.isObjectBindingPattern(first.name)) return null;

  for (const element of first.name.elements) {
    const sourceName =
      element.propertyName && ts.isIdentifier(element.propertyName)
        ? element.propertyName.text
        : ts.isIdentifier(element.name)
          ? element.name.text
          : null;
    if (sourceName === "t" && ts.isIdentifier(element.name)) {
      return { kind: "identifier", name: element.name.text, addBinding: false };
    }
  }

  return {
    kind: "identifier",
    name: chooseTranslatorIdentifier(contribute),
    addBinding: true,
  };
}

function addContributeTranslatorBinding<T extends ts.FunctionLikeDeclaration>(
  node: T,
  translator: string,
): T {
  const binding = ts.factory.createBindingElement(
    undefined,
    translator === "t" ? undefined : ts.factory.createIdentifier("t"),
    ts.factory.createIdentifier(translator),
    undefined,
  );

  let parameters = [...node.parameters];
  const first = parameters[0];
  if (!first) {
    parameters = [
      ts.factory.createParameterDeclaration(
        undefined,
        undefined,
        ts.factory.createObjectBindingPattern([binding]),
        undefined,
        undefined,
        undefined,
      ),
    ];
  } else if (ts.isObjectBindingPattern(first.name)) {
    parameters[0] = ts.factory.updateParameterDeclaration(
      first,
      first.modifiers,
      first.dotDotDotToken,
      ts.factory.updateObjectBindingPattern(first.name, [
        ...first.name.elements,
        binding,
      ]),
      first.questionToken,
      first.type,
      first.initializer,
    );
  } else {
    return node;
  }

  return updateComponentFunction(node, parameters, node.body);
}

function defineExtensionTranslationRoot(
  definition: ts.ObjectLiteralExpression,
): string | null {
  const contribution = staticSibling(definition, ["contribution"]);
  if (contribution) return `extensions.${semanticPath(contribution)}`;

  const moduleName = staticSibling(definition, ["module"]);
  if (!moduleName) return null;

  const moduleSegment =
    moduleName.replace(/^\.\//, "").split("/").filter(Boolean).pop() ??
    moduleName;

  return `extensions.${semanticPath(moduleSegment)}`;
}

function defineExtensionLabelKey(
  definition: ts.ObjectLiteralExpression,
): string | null {
  const explicit = staticSibling(definition, ["labelKey"]);
  if (explicit) return explicit;
  const root = defineExtensionTranslationRoot(definition);
  return root ? `${root}.label` : null;
}

function contributePropertyTranslationKey(
  node: ts.PropertyAssignment,
  definition: ts.ObjectLiteralExpression,
  propertyName: string,
): string | null {
  const root = defineExtensionTranslationRoot(definition);
  if (!root) return null;

  if (propertyName === "label") {
    const value = staticString(node.initializer);
    const outerLabel = staticSibling(definition, ["label"]);
    const explicitLabelKey = staticSibling(definition, ["labelKey"]);

    // An identical public/contribution label is handled earlier as one source
    // of truth. A different runtime label is a distinct piece of copy.
    if (
      (outerLabel && value && outerLabel !== value) ||
      (explicitLabelKey && outerLabel && value && outerLabel !== value)
    ) {
      return `${root}.contribution.label`;
    }

    return explicitLabelKey ?? `${root}.label`;
  }

  if (ts.isObjectLiteralExpression(node.parent)) {
    const semantic = staticSibling(node.parent, [
      "key",
      "id",
      "name",
      "accessorKey",
    ]);
    const contribution = staticSibling(definition, ["contribution"]);
    if (
      semantic &&
      (!contribution || semanticPath(semantic) !== semanticPath(contribution))
    ) {
      return `${root}.${semanticPath(semantic)}.${keyProperty(propertyName)}`;
    }
  }

  return `${root}.${keyProperty(propertyName)}`;
}

function isStaticColumnHeaderProperty(node: ts.PropertyAssignment): boolean {
  if (!ts.isObjectLiteralExpression(node.parent)) return false;
  if (staticSibling(node.parent, ["accessorKey"])) return true;
  if (!staticSibling(node.parent, ["id"])) return false;

  for (
    let current: ts.Node | undefined = node.parent;
    current;
    current = current.parent
  ) {
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) {
      return /columns$/i.test(current.name.text);
    }
    if (ts.isFunctionLike(current)) break;
  }

  return false;
}

function propertyTranslationKey(
  node: ts.PropertyAssignment,
  source: ts.SourceFile,
  fileScope: string,
  propertyName: string,
): string | null {
  if (!ts.isObjectLiteralExpression(node.parent)) return null;
  const object = node.parent;
  const scope = translationScope(node, source, fileScope);

  if (propertyName === "header") {
    const column = staticSibling(object, ["accessorKey", "id"]);
    if (!column) return null;
    const collection = enclosingCollectionSemantic(node);
    return collection
      ? `${scope}.tables.${collection}.columns.${semanticPath(column)}.header`
      : `${scope}.columns.${semanticPath(column)}.header`;
  }

  const field = staticSibling(object, ["name"]);
  if (
    field &&
    [
      "label",
      "placeholder",
      "helperText",
      "description",
      "aria-label",
    ].includes(propertyName)
  ) {
    return `${scope}.fields.${semanticPath(field)}.${keyProperty(propertyName)}`;
  }

  const semantic = staticSibling(object, SEMANTIC_ID_PROPERTIES);
  if (semantic)
    return `${scope}.${relativeSemantic(scope, semantic)}.${keyProperty(propertyName)}`;

  // `i18n fix` is an explicit source migration command, so for UI properties
  // that have no stronger semantic identifier we may use the copy as the
  // one-time seed for a stable key. The generated t("...") reference becomes
  // the durable identity afterwards; public extension identity is never based
  // on this value.
  return `${scope}.${keyProperty(propertyName)}.${messageSemantic(staticString(node.initializer) ?? propertyName)}`;
}

function attributeTranslationKey(
  node: ts.JsxAttribute,
  source: ts.SourceFile,
  fileScope: string,
  propertyName: string,
): string | null {
  const attributes = node.parent;
  if (!ts.isJsxAttributes(attributes)) return null;
  const scope = translationScope(node, source, fileScope);
  const field = staticJsxAttribute(attributes, "name");
  if (
    field &&
    [
      "label",
      "placeholder",
      "helperText",
      "description",
      "aria-label",
    ].includes(propertyName)
  ) {
    return `${scope}.fields.${semanticPath(field)}.${keyProperty(propertyName)}`;
  }

  const semantic = staticJsxAttributeAny(attributes, [
    "extension",
    "id",
    "name",
    "key",
    "accessorKey",
  ]);
  if (semantic)
    return `${scope}.${relativeSemantic(scope, semantic)}.${keyProperty(propertyName)}`;

  const tag = jsxAttributesTag(attributes);
  if (
    tag &&
    /DataTable$/.test(tag) &&
    ["emptyText", "loadingText"].includes(propertyName)
  ) {
    return `${scope}.table.${keyProperty(propertyName)}`;
  }

  const value = jsxAttributeString(node);
  return value
    ? `${scope}.${keyProperty(propertyName)}.${messageSemantic(value)}`
    : null;
}

function jsxChildTranslationKey(
  node: ts.Node,
  source: ts.SourceFile,
  fileScope: string,
  value: string,
): string | null {
  const parent = node.parent;
  if (!ts.isJsxElement(parent)) return null;
  const tag = jsxTag(parent.openingElement.tagName);
  const attributes = parent.openingElement.attributes;
  const scope = translationScope(node, source, fileScope);
  const semantic = staticJsxAttributeAny(attributes, [
    "extension",
    "actionKey",
    "id",
    "name",
    "value",
  ]);

  if (semantic) {
    const relative = relativeSemantic(scope, semantic);
    if (/Button$/.test(tag)) return `${scope}.actions.${relative}.label`;
    if (/Tab$/.test(tag)) return `${scope}.tabs.${relative}.label`;
    return `${scope}.${relative}.label`;
  }

  const message = messageSemantic(value);
  if (/Button$/.test(tag) || /Link$/.test(tag))
    return `${scope}.actions.${message}.label`;
  if (/Tab$/.test(tag)) return `${scope}.tabs.${message}.label`;
  if (isHeadingTag(tag)) return `${scope}.headings.${message}`;
  if (/^(strong|b|label|dt)$/i.test(tag) || /:$/.test(value.trim())) {
    return `${scope}.labels.${message}`;
  }
  if (/^loading\b/i.test(value.trim())) return `${scope}.states.loading`;
  return `${scope}.messages.${message}`;
}

function translationScope(
  node: ts.Node,
  source: ts.SourceFile,
  fileScope: string,
): string {
  let component = findSafeComponent(node);
  if (!component)
    component =
      findSingleComponentModuleConstant(node, source)?.component ?? null;
  if (!component) return fileScope;

  const name = functionName(component);
  if (!name) return fileScope;
  const componentSemantic = semanticComponentName(name);
  if (!componentSemantic || componentSemantic === fileScope) return fileScope;

  if (
    componentSemantic.startsWith(fileScope) &&
    componentSemantic.length > fileScope.length
  ) {
    const suffix = componentSemantic.slice(fileScope.length);
    return `${fileScope}.${suffix[0]!.toLowerCase()}${suffix.slice(1)}`;
  }
  return `${fileScope}.${componentSemantic}`;
}

function semanticComponentName(name: string): string {
  let result = name;
  for (const suffix of COMPONENT_SUFFIXES) {
    if (result.endsWith(suffix) && result.length > suffix.length) {
      result = result.slice(0, -suffix.length);
      break;
    }
  }
  return semanticSegment(result);
}

function enclosingCollectionSemantic(node: ts.Node): string | null {
  for (
    let current: ts.Node | undefined = node;
    current;
    current = current.parent
  ) {
    if (!ts.isVariableDeclaration(current) || !ts.isIdentifier(current.name))
      continue;
    let name = current.name.text;
    if (/columns$/i.test(name)) name = name.replace(/columns$/i, "");
    const semantic = semanticSegment(name);
    if (!semantic || semantic === "columns" || semantic === "item") return null;
    return semantic;
  }
  return null;
}

function messageSemantic(value: string): string {
  return semanticSegment(value.replace(/[.…:!?]+$/g, ""));
}

function isHeadingTag(tag: string): boolean {
  return /^(h[1-6])$/i.test(tag) || /(Title|Heading)$/.test(tag);
}

function conflictFallbackKey(key: string, value: string): string {
  return `${key}.${messageSemantic(value)}`;
}

function staticSibling(
  object: ts.ObjectLiteralExpression,
  names: readonly string[],
): string | null {
  for (const name of names) {
    for (const property of object.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      if (staticPropertyName(property.name) !== name) continue;
      const value = staticString(property.initializer);
      if (value) return value;
    }
  }
  return null;
}

function staticJsxAttribute(
  attributes: ts.JsxAttributes,
  name: string,
): string | null {
  for (const property of attributes.properties) {
    if (!ts.isJsxAttribute(property) || jsxAttributeName(property) !== name)
      continue;
    return jsxAttributeString(property);
  }
  return null;
}

function staticJsxAttributeAny(
  attributes: ts.JsxAttributes,
  names: readonly string[],
): string | null {
  for (const name of names) {
    const value = staticJsxAttribute(attributes, name);
    if (value) return value;
  }
  return null;
}

function staticPropertyName(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
  )
    return name.text;
  return null;
}

function staticString(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text.trim();
  return null;
}

function jsxAttributeName(node: ts.JsxAttribute): string | null {
  return ts.isIdentifier(node.name) ? node.name.text : node.name.getText();
}

function jsxAttributesTag(attributes: ts.JsxAttributes): string | null {
  const parent = attributes.parent;
  if (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent))
    return jsxTag(parent.tagName);
  return null;
}

function jsxTag(tagName: ts.JsxTagNameExpression): string {
  return tagName.getText();
}

function isDeclareMessagesProperty(node: ts.PropertyAssignment): boolean {
  const object = node.parent;
  return (
    ts.isObjectLiteralExpression(object) &&
    ts.isCallExpression(object.parent) &&
    ts.isIdentifier(object.parent.expression) &&
    object.parent.expression.text === "declareMessages"
  );
}

function isSupportedFunctionLike(
  node: ts.Node,
): node is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node)
  );
}

function isFunctionLikeWithBody(
  node: ts.Node,
): node is ts.FunctionLikeDeclaration {
  return isSupportedFunctionLike(node) && Boolean(node.body);
}

function scopeFromFile(file: string): string {
  let name = path.basename(file).replace(/\.[^.]+$/, "");
  for (const suffix of COMPONENT_SUFFIXES) {
    if (name.endsWith(suffix) && name.length > suffix.length) {
      name = name.slice(0, -suffix.length);
      break;
    }
  }
  return semanticSegment(name || "page");
}

function semanticPath(value: string): string {
  return value.split(".").map(semanticSegment).filter(Boolean).join(".");
}

function relativeSemantic(scope: string, value: string): string {
  const semantic = semanticPath(value);
  return semantic.startsWith(`${scope}.`)
    ? semantic.slice(scope.length + 1)
    : semantic;
}

function semanticSegment(value: string): string {
  const words = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "item";
  const [first, ...rest] = words;
  return (
    first!.toLowerCase() +
    rest
      .map((word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase())
      .join("")
  );
}

function keyProperty(value: string): string {
  return semanticSegment(value.replace(/^aria-/, "aria "));
}

function looksLikeUserFacingText(value: string): boolean {
  return Boolean(value && /[A-Za-zÀ-ž]/.test(value));
}

function readCatalog(file: string): Record<string, string> {
  if (!fs.existsSync(file)) return {};
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `Expected ${file} to contain a JSON object of translation strings.`,
    );
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (typeof value !== "string") {
      throw new Error(
        `Expected translation '${key}' in ${file} to be a string.`,
      );
    }
    result[key] = value;
  }
  return result;
}

function sameDictionary(
  left: Record<string, string>,
  right: Record<string, string>,
): boolean {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key, index) => key === rightKeys[index] && left[key] === right[key],
    )
  );
}

function sortDictionary(value: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function truncate(value: string, length = 72): string {
  return value.length <= length ? value : `${value.slice(0, length - 1)}…`;
}
