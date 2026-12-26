import { walkPluginSource } from "../sourceFiles";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { jsxAttributeString, jsxAttributeRawText, sourceLocation } from "./ast";
import {
  resolveTranslationReference,
  validateLocalTranslationKey,
} from "@plugmatica/i18n/core";
import type {
  ExtractedMessage,
  I18nScanIssue,
  I18nScanResult,
  I18nSourceLocation,
} from "./types";
import { TRANSLATABLE_UI_PROPS } from "./raw";
import {
  analyzeRawTextExpression,
  containsLikelyNaturalLanguageText,
} from "./expression";

const RAW_TEXT_IGNORE_TAGS = new Set(["code", "pre", "script", "style"]);
const RAW_STRING_DIRECTIVE = "@pm-i18n-raw";
const TRANSLATOR_BINDINGS = new Set(["t", "translate", "translator"]);

/**
 * Scan plugin frontend source for declared messages, shared references, and raw-string diagnostics.
 *
 * @param sourceDir - Plugin frontend source directory to scan.
 * @param pluginKey - Plugin key used for local i18n namespacing.
 * @param failOnRawStrings - Whether raw user-facing strings are reported as errors rather than warnings.
 * @returns Extracted messages and scan issues.
 */
export function scanPluginI18nSource(
  sourceDir: string,
  pluginKey: string,
  failOnRawStrings = false,
): I18nScanResult {
  const root = path.resolve(sourceDir);
  const files = walkPluginSource(root, ["build"]).filter((file) =>
    /\.(ts|tsx|js|jsx)$/.test(file),
  );
  const issues: I18nScanIssue[] = [];
  const messages = new Map<string, ExtractedMessage>();

  for (const file of files) {
    const sourceText = fs.readFileSync(file, "utf8");
    const source = ts.createSourceFile(
      file,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    const shouldSuppressRawString = createRawStringSuppressionMatcher(
      sourceText,
      source,
    );
    const { functions: translatorNames, objects: translatorObjects } =
      findPluginTranslators(source);
    const pluginMessageNames = findPluginMessageComponents(source);
    const declaredMaps = findDeclaredMessageMaps(source);
    const relative = path.relative(root, file);

    const record = (reference: string, node: ts.Node) => {
      let resolved;
      try {
        resolved = resolveTranslationReference(reference, pluginKey);
        if (!resolved.explicit) validateLocalTranslationKey(resolved.key);
      } catch (error) {
        issues.push(
          issueFor(
            source,
            relative,
            node,
            "error",
            "invalid_i18n_reference",
            String(error),
          ),
        );
        return;
      }

      const identity = `${resolved.namespace}:${resolved.key}`;
      const location = sourceLocation(source, relative, node);
      const existing = messages.get(identity);
      if (existing) {
        existing.sources.push(location);
      } else {
        messages.set(identity, {
          reference,
          namespace: resolved.namespace,
          key: resolved.key,
          local: resolved.namespace === pluginKey,
          sources: [location],
        });
      }
    };

    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        if (isTranslationCall(node, translatorNames, translatorObjects)) {
          const argument = node.arguments[0];
          const staticValue = argument ? staticString(argument) : null;
          if (staticValue != null) {
            record(staticValue, node);
          } else if (argument && !isDeclaredMapAccess(argument, declaredMaps)) {
            issues.push(
              issueFor(
                source,
                relative,
                node,
                "error",
                "dynamic_i18n_key",
                "Translation keys must be build-time strings. Use declareMessages({...}) for dynamic lookup maps.",
              ),
            );
          }
        }

        if (isDeclareMessagesCall(node)) {
          const object = node.arguments[0];
          if (!object || !ts.isObjectLiteralExpression(object)) {
            issues.push(
              issueFor(
                source,
                relative,
                node,
                "error",
                "invalid_declared_messages",
                "declareMessages(...) requires an object literal containing static translation references.",
              ),
            );
          } else {
            for (const property of object.properties) {
              if (!ts.isPropertyAssignment(property)) {
                issues.push(
                  issueFor(
                    source,
                    relative,
                    property,
                    "error",
                    "invalid_declared_messages",
                    "declareMessages(...) only supports plain property assignments.",
                  ),
                );
                continue;
              }

              const value = staticString(property.initializer);
              if (value == null) {
                issues.push(
                  issueFor(
                    source,
                    relative,
                    property.initializer,
                    "error",
                    "dynamic_declared_message",
                    "declareMessages(...) values must be static string translation references.",
                  ),
                );
                continue;
              }

              record(value, property.initializer);
            }
          }
        }
      }

      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        isPluginMessageElement(node, pluginMessageNames)
      ) {
        const idAttribute = node.attributes.properties.find(
          (property): property is ts.JsxAttribute =>
            ts.isJsxAttribute(property) && jsxAttributeName(property) === "id",
        );

        if (!idAttribute || !idAttribute.initializer) {
          issues.push(
            issueFor(
              source,
              relative,
              node,
              "error",
              "invalid_plugin_message",
              "PluginMessage requires a static 'id' translation reference.",
            ),
          );
        } else {
          const reference = jsxAttributeString(idAttribute);
          if (reference != null) {
            record(reference, idAttribute);
          } else if (
            ts.isJsxExpression(idAttribute.initializer) &&
            idAttribute.initializer.expression &&
            isDeclaredMapAccess(
              idAttribute.initializer.expression,
              declaredMaps,
            )
          ) {
            // The declareMessages(...) call already records every possible key.
            // Accept map access here for parity with t(messages[state]).
          } else {
            issues.push(
              issueFor(
                source,
                relative,
                idAttribute,
                "error",
                "dynamic_i18n_key",
                "PluginMessage ids must be build-time strings. Use declareMessages({...}) for dynamic lookup maps.",
              ),
            );
          }
        }
      }

      if (ts.isJsxText(node)) {
        const text = node.text.replace(/\s+/g, " ").trim();
        const parentTag = jsxParentTag(node.parent);
        if (
          text &&
          /[A-Za-zÀ-ž]/.test(text) &&
          (!parentTag || !RAW_TEXT_IGNORE_TAGS.has(parentTag.toLowerCase())) &&
          !shouldSuppressRawString(node)
        ) {
          issues.push(
            issueFor(
              source,
              relative,
              node,
              failOnRawStrings ? "error" : "warning",
              "raw_ui_string",
              `User-facing JSX text must use Plugmatica i18n: '${truncate(text)}'.`,
              rawStringSuggestion("JSX text"),
            ),
          );
        }
      }

      if (
        ts.isJsxExpression(node) &&
        node.expression &&
        (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
      ) {
        const raw = analyzeRawTextExpression(node.expression);
        const parentTag = ts.isJsxElement(node.parent)
          ? jsxTag(node.parent.openingElement.tagName)
          : null;
        if (
          raw &&
          containsLikelyNaturalLanguageText(raw) &&
          (!parentTag || !RAW_TEXT_IGNORE_TAGS.has(parentTag.toLowerCase())) &&
          !shouldSuppressRawString(node.expression)
        ) {
          issues.push(
            issueFor(
              source,
              relative,
              node,
              failOnRawStrings ? "error" : "warning",
              "raw_ui_string",
              `User-facing JSX text must use Plugmatica i18n: '${truncate(raw.sample)}'.`,
              rawStringSuggestion("JSX text", raw.dynamic),
            ),
          );
        }
      }

      if (ts.isPropertyAssignment(node) && !isDeclareMessagesProperty(node)) {
        const propertyName = staticPropertyName(node.name);
        if (propertyName && TRANSLATABLE_UI_PROPS.has(propertyName)) {
          const raw = analyzeRawTextExpression(node.initializer);
          if (
            raw &&
            containsLikelyNaturalLanguageText(raw) &&
            !shouldSuppressRawString(node.initializer)
          ) {
            issues.push(
              issueFor(
                source,
                relative,
                node,
                failOnRawStrings ? "error" : "warning",
                "raw_ui_property",
                `User-facing '${propertyName}' text must use Plugmatica i18n: '${truncate(raw.sample)}'.`,
                rawStringSuggestion(`'${propertyName}' property`, raw.dynamic),
              ),
            );
          }
        }
      }

      if (ts.isJsxAttribute(node)) {
        const attributeName = jsxAttributeName(node);
        if (attributeName && TRANSLATABLE_UI_PROPS.has(attributeName)) {
          const raw = jsxAttributeRawText(node);
          const rawValueNode = jsxAttributeRawValueNode(node);
          if (
            raw &&
            rawValueNode &&
            containsLikelyNaturalLanguageText(raw) &&
            !shouldSuppressRawString(rawValueNode)
          ) {
            issues.push(
              issueFor(
                source,
                relative,
                node,
                failOnRawStrings ? "error" : "warning",
                "raw_ui_attribute",
                `User-facing '${attributeName}' text must use Plugmatica i18n: '${truncate(raw.sample)}'.`,
                rawStringSuggestion(`'${attributeName}'`, raw.dynamic),
              ),
            );
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(source);
  }

  return {
    messages: Array.from(messages.values()).sort((a, b) =>
      `${a.namespace}:${a.key}`.localeCompare(`${b.namespace}:${b.key}`),
    ),
    issues,
  };
}

function findPluginMessageComponents(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== "@plugmatica/plugin-sdk"
    ) {
      continue;
    }

    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const bindings = clause.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;

    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue;
      const imported = element.propertyName?.text ?? element.name.text;
      if (imported === "PluginMessage") names.add(element.name.text);
    }
  }

  return names;
}

function isPluginMessageElement(
  node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  names: Set<string>,
): boolean {
  return ts.isIdentifier(node.tagName) && names.has(node.tagName.text);
}

function findPluginTranslators(source: ts.SourceFile): {
  functions: Set<string>;
  objects: Set<string>;
} {
  const functions = new Set<string>();
  const objects = new Set<string>();

  const visit = (node: ts.Node): void => {
    if (isFunctionLikeWithParameters(node)) {
      addTypedTranslatorParameters(node.parameters, functions);
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      isI18nHook(node.initializer.expression)
    ) {
      if (ts.isIdentifier(node.name)) {
        objects.add(node.name.text);
      } else if (ts.isObjectBindingPattern(node.name)) {
        addTranslatorBinding(node.name, functions);
      }
    }

    // Structured UI extensions receive the same scoped i18n API through the
    // contribution context. These calls are just as author-facing as
    // usePluginI18n(), so the build scanner must include them in catalog and
    // shared-reference generation. Without this, t() calls inside
    // `contribute: ({ t }) => ...` silently escaped the i18n contract.
    if (
      (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
      isExtensionContributeFunction(node)
    ) {
      for (const parameter of node.parameters) {
        if (ts.isObjectBindingPattern(parameter.name)) {
          addTranslatorBinding(parameter.name, functions);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return { functions, objects };
}

function isFunctionLikeWithParameters(
  node: ts.Node,
): node is ts.FunctionLikeDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  );
}

function addTypedTranslatorParameters(
  parameters: ts.NodeArray<ts.ParameterDeclaration>,
  functions: Set<string>,
): void {
  for (const parameter of parameters) {
    if (
      ts.isIdentifier(parameter.name) &&
      isTranslatorTypeNode(parameter.type, parameter.name.text)
    ) {
      functions.add(parameter.name.text);
      continue;
    }
    if (!ts.isObjectBindingPattern(parameter.name) || !parameter.type) continue;
    if (ts.isTypeLiteralNode(parameter.type)) {
      const tProperty = parameter.type.members.find(
        (member): member is ts.PropertySignature =>
          ts.isPropertySignature(member) &&
          member.name !== undefined &&
          staticPropertyName(member.name) === "t",
      );
      if (tProperty && isTranslatorTypeNode(tProperty.type, "t")) {
        addTranslatorBinding(parameter.name, functions);
      }
      continue;
    }

    // Refactored components commonly import a Props type from a sibling module,
    // e.g. `function Canvas({ t }: WorkflowCanvasProps)`. The scanner is
    // deliberately syntax-only (no project/type-checker setup), so it cannot
    // resolve that imported type here. A typed destructured `t` binding is the
    // stable public i18n convention and is safe to treat as a translator.
    if (
      ts.isTypeReferenceNode(parameter.type) &&
      hasTranslatorBinding(parameter.name)
    ) {
      addTranslatorBinding(parameter.name, functions);
    }
  }
}

function hasTranslatorBinding(pattern: ts.ObjectBindingPattern): boolean {
  return pattern.elements.some((element) => {
    const property = element.propertyName;
    const local = element.name;
    return (
      ts.isIdentifier(local) &&
      ((!property && local.text === "t") ||
        (property && ts.isIdentifier(property) && property.text === "t"))
    );
  });
}

function isTranslatorTypeNode(
  type: ts.TypeNode | undefined,
  bindingName: string,
): boolean {
  if (!type) return false;
  if (ts.isFunctionTypeNode(type)) {
    // A `(string) => string` callback is not necessarily a translator: date,
    // number, and display formatters have the same structural signature.
    // Recognise anonymous translator types only at an explicit translator
    // binding. Named translator types remain discoverable below.
    if (!TRANSLATOR_BINDINGS.has(bindingName)) return false;
    const first = type.parameters[0];
    return Boolean(
      first &&
      first.type &&
      first.type.kind === ts.SyntaxKind.StringKeyword &&
      type.type.kind === ts.SyntaxKind.StringKeyword,
    );
  }
  if (ts.isTypeReferenceNode(type)) {
    const name = type.typeName.getText();
    return /(?:Translate|Translator|ScopedI18nApi)$/.test(name);
  }
  return false;
}

function addTranslatorBinding(
  pattern: ts.ObjectBindingPattern,
  functions: Set<string>,
): void {
  for (const element of pattern.elements) {
    const property = element.propertyName;
    const local = element.name;
    if (
      ts.isIdentifier(local) &&
      ((!property && local.text === "t") ||
        (property && ts.isIdentifier(property) && property.text === "t"))
    ) {
      functions.add(local.text);
    }
  }
}

function isExtensionContributeFunction(
  node: ts.ArrowFunction | ts.FunctionExpression,
): boolean {
  const parent = node.parent;
  if (!ts.isPropertyAssignment(parent)) return false;
  if (staticPropertyName(parent.name) !== "contribute") return false;

  const object = parent.parent;
  if (!ts.isObjectLiteralExpression(object)) return false;
  const call = object.parent;
  return (
    ts.isCallExpression(call) &&
    ts.isIdentifier(call.expression) &&
    call.expression.text === "defineExtension"
  );
}

function isTranslationCall(
  node: ts.CallExpression,
  functions: Set<string>,
  objects: Set<string>,
): boolean {
  if (ts.isIdentifier(node.expression)) {
    return functions.has(node.expression.text);
  }

  if (ts.isPropertyAccessExpression(node.expression)) {
    const { expression, name } = node.expression;
    if (name.text !== "t") return false;

    if (ts.isIdentifier(expression)) {
      return objects.has(expression.text);
    }

    if (ts.isCallExpression(expression)) {
      return isI18nHook(expression.expression);
    }
  }

  return false;
}

function isI18nHook(expression: ts.LeftHandSideExpression): boolean {
  return (
    ts.isIdentifier(expression) &&
    ["usePluginI18n", "useI18n"].includes(expression.text)
  );
}

function findDeclaredMessageMaps(source: ts.SourceFile): Set<string> {
  const result = new Set<string>();

  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      isDeclareMessagesCall(node.initializer)
    ) {
      result.add(node.name.text);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return result;
}

function isDeclaredMapAccess(node: ts.Expression, maps: Set<string>): boolean {
  if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
    return maps.has(node.expression.text);
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    return maps.has(node.expression.text);
  }
  return false;
}

function isDeclareMessagesCall(node: ts.CallExpression): boolean {
  return (
    ts.isIdentifier(node.expression) &&
    node.expression.text === "declareMessages"
  );
}

function isDeclareMessagesProperty(node: ts.PropertyAssignment): boolean {
  const object = node.parent;
  const call = object.parent;
  return (
    ts.isObjectLiteralExpression(object) &&
    ts.isCallExpression(call) &&
    isDeclareMessagesCall(call)
  );
}

function staticString(node: ts.Expression): string | null {
  if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;
  return null;
}

function staticPropertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return null;
}

function jsxAttributeName(node: ts.JsxAttribute): string | null {
  return ts.isIdentifier(node.name) ? node.name.text : null;
}

function jsxAttributeRawValueNode(node: ts.JsxAttribute): ts.Expression | null {
  if (!node.initializer) return null;
  if (ts.isStringLiteral(node.initializer)) return node.initializer;
  if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
    return node.initializer.expression;
  }
  return null;
}

function jsxParentTag(parent: ts.Node): string | null {
  if (ts.isJsxElement(parent)) return jsxTag(parent.openingElement.tagName);
  return null;
}

function jsxTag(name: ts.JsxTagNameExpression): string | null {
  if (ts.isIdentifier(name)) return name.text;
  return null;
}

function createRawStringSuppressionMatcher(
  sourceText: string,
  source: ts.SourceFile,
): (node: ts.Node) => boolean {
  const directiveEnds = findRawStringDirectiveEnds(sourceText, source);
  let directiveIndex = 0;
  let pendingDirective = false;

  return (node: ts.Node): boolean => {
    const candidateStart = node.getStart(source);

    // Directives target the next raw UI node the scanner would report, not the
    // next physical source line. This keeps the opt-out stable when formatters
    // move JSX text or comments without changing the AST meaning.
    while (
      directiveIndex < directiveEnds.length &&
      directiveEnds[directiveIndex]! <= candidateStart
    ) {
      pendingDirective = true;
      directiveIndex += 1;
    }

    if (!pendingDirective) return false;
    pendingDirective = false;
    return true;
  };
}

/**
 * Use the parsed TS/TSX tree to discover real comments rather than scanning
 * the entire file as one uninterrupted token stream. A standalone scanner has
 * no JSX/template-expression context: an earlier template literal can swallow
 * later `// @pm-i18n-raw` comments as part of a synthetic template token.
 *
 * The parsed tree also ensures directive-looking strings and template content
 * are never treated as comments. Both leading and trailing trivia matter:
 * JSX expression comments (JSX child comments and prop expressions) begin
 * just after the opening brace and are trailing trivia for that token.
 */
function findRawStringDirectiveEnds(
  sourceText: string,
  source: ts.SourceFile,
): number[] {
  const result = new Map<number, ts.CommentRange>();
  const literalRanges: Array<{ start: number; end: number }> = [];

  const collect = (comments: readonly ts.CommentRange[] | undefined) => {
    for (const comment of comments ?? []) {
      if (
        isRawStringDirectiveComment(sourceText.slice(comment.pos, comment.end))
      ) {
        result.set(comment.end, comment);
      }
    }
  };

  const visit = (node: ts.Node): void => {
    // JSX text and template fragments can contain comment-shaped *data*.
    // Probing nearby TS trivia positions must never turn that content into a
    // suppression directive.
    if (
      ts.isJsxText(node) ||
      ts.isStringLiteralLike(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      literalRanges.push({ start: node.getStart(source), end: node.end });
    }

    collect(ts.getLeadingCommentRanges(sourceText, node.pos));
    // When a comment follows a comma or JSX brace on the same line, TypeScript
    // classifies it as trailing trivia at the *next* node's `pos`.
    collect(ts.getTrailingCommentRanges(sourceText, node.pos));
    collect(ts.getTrailingCommentRanges(sourceText, node.end));

    if (ts.isJsxExpression(node)) {
      const afterOpenBrace = node.getStart(source) + 1;
      collect(ts.getLeadingCommentRanges(sourceText, afterOpenBrace));
      collect(ts.getTrailingCommentRanges(sourceText, afterOpenBrace));
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return [...result.values()]
    .filter(
      (comment) =>
        !literalRanges.some(
          (literal) =>
            comment.pos >= literal.start && comment.end <= literal.end,
        ),
    )
    .map((comment) => comment.end)
    .sort((a, b) => a - b);
}

function isRawStringDirectiveComment(comment: string): boolean {
  let body = comment;
  if (body.startsWith("//")) {
    body = body.slice(2);
  } else if (body.startsWith("/*") && body.endsWith("*/")) {
    body = body.slice(2, -2);
  }

  const normalized = body.trim();
  return (
    normalized === RAW_STRING_DIRECTIVE ||
    normalized.startsWith(`${RAW_STRING_DIRECTIVE} --`)
  );
}

function issueFor(
  source: ts.SourceFile,
  file: string,
  node: ts.Node,
  severity: "error" | "warning",
  code: string,
  message: string,
  suggestion?: string,
): I18nScanIssue {
  const location = sourceLocation(source, file, node);
  const snippet = source.text.split(/\r?\n/)[location.line - 1]?.trim();
  return {
    severity,
    code,
    message,
    ...location,
    ...(snippet ? { snippet } : {}),
    ...(suggestion ? { suggestion } : {}),
  };
}

function rawStringSuggestion(kind: string, interpolated = false): string {
  const example = interpolated
    ? `t(\"customer.title\", { value })`
    : `t(\"customer.title\")`;
  return (
    `Replace the raw ${kind} with a static translation reference, for example ${example}, ` +
    `and add that key to frontend/i18n/en-GB.json. ` +
    `For exceptional intentionally non-translatable UI, place // ${RAW_STRING_DIRECTIVE} ` +
    `immediately before the value (or {/* ${RAW_STRING_DIRECTIVE} */} in JSX). ` +
    `The directive suppresses only the next raw UI node.`
  );
}

function truncate(value: string): string {
  return value.length > 80 ? `${value.slice(0, 77)}...` : value;
}
