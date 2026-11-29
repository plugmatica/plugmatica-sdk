import ts from "typescript";

import type { ScanIssue } from "../types";
import { unwrapExpression } from "./astHelpers";

const browserGlobalNames = new Set([
  "window",
  "globalThis",
  "location",
  "history",
  "document",
]);
const locationMethods = new Set(["assign", "replace", "reload"]);
const historyMethods = new Set(["pushState", "replaceState"]);

export function analyzePluginNavigation(
  source: ts.SourceFile,
  file: string,
  checker: ts.TypeChecker,
): ScanIssue[] {
  const issues: ScanIssue[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      inspectCall(node, source, file, checker, issues);
    } else if (
      ts.isBinaryExpression(node) &&
      isAssignmentOperator(node.operatorToken.kind)
    ) {
      inspectAssignment(node, source, file, checker, issues);
    } else if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      inspectJsxNavigation(node, source, file, issues);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return issues;
}

function inspectCall(
  node: ts.CallExpression,
  source: ts.SourceFile,
  file: string,
  checker: ts.TypeChecker,
  issues: ScanIssue[],
): void {
  const path = propertyPath(node.expression);
  if (
    !path ||
    path.length < 2 ||
    !isBrowserGlobalPath(path, node.expression, checker)
  )
    return;

  const normalized = stripGlobalObject(path);

  if (isLocationMethodPath(normalized)) {
    issues.push(
      issueAt(
        source,
        file,
        node,
        "unsafe_plugin_navigation",
        `Plugin source must not perform browser document navigation with '${path.join(".")}()'.`,
        'Use the Plugmatica host navigation API instead, for example: const navigation = usePluginNavigation(); await navigation.navigate("/customers/123");',
      ),
    );
    return;
  }

  if (
    normalized.length === 2 &&
    normalized[0] === "history" &&
    historyMethods.has(normalized[1]!)
  ) {
    issues.push(
      issueAt(
        source,
        file,
        node,
        "unsafe_plugin_navigation",
        `Plugin source must not bypass the Plugmatica router with '${path.join(".")}()'.`,
        "Use usePluginNavigation().navigate(...) so the host router, route state, extensions and diagnostics remain consistent.",
      ),
    );
    return;
  }

  if (normalized.length === 1 && normalized[0] === "open") {
    const target = staticString(node.arguments[0]);
    if (target !== null && isInternalUrl(target)) {
      issues.push(
        issueAt(
          source,
          file,
          node,
          "unsafe_plugin_navigation",
          `Plugin source must not open an internal Plugmatica route with '${path.join(".")}()'.`,
          "Use usePluginNavigation().navigate(...) for internal routes. Use window.open only for intentional external/new-window destinations.",
        ),
      );
    }
  }
}

function inspectAssignment(
  node: ts.BinaryExpression,
  source: ts.SourceFile,
  file: string,
  checker: ts.TypeChecker,
  issues: ScanIssue[],
): void {
  const path = propertyPath(node.left);
  if (!path || !isBrowserGlobalPath(path, node.left, checker)) return;

  const normalized = stripGlobalObject(path);
  if (!isLocationMutation(normalized)) return;

  issues.push(
    issueAt(
      source,
      file,
      node,
      "unsafe_plugin_navigation",
      `Plugin source must not mutate browser location with '${path.join(".")}'.`,
      "Use usePluginNavigation().navigate(...) or the appropriate Plugmatica host API instead of mutating browser location directly.",
    ),
  );
}

function inspectJsxNavigation(
  node: ts.JsxElement | ts.JsxSelfClosingElement,
  source: ts.SourceFile,
  file: string,
  issues: ScanIssue[],
): void {
  const opening = ts.isJsxElement(node) ? node.openingElement : node;
  const tag = opening.tagName.getText(source);

  if (tag === "a") {
    if (hasJsxAttribute(opening.attributes, "download")) return;
    if (staticJsxAttribute(opening.attributes, "target") === "_blank") return;
    inspectNativeUrlAttribute(
      opening.attributes,
      "href",
      "anchor",
      source,
      file,
      issues,
    );
    return;
  }

  if (tag === "form") {
    inspectNativeUrlAttribute(
      opening.attributes,
      "action",
      "form",
      source,
      file,
      issues,
    );
  }
}

function inspectNativeUrlAttribute(
  attributes: ts.JsxAttributes,
  name: "href" | "action",
  label: "anchor" | "form",
  source: ts.SourceFile,
  file: string,
  issues: ScanIssue[],
): void {
  const attribute = jsxAttribute(attributes, name);
  if (!attribute) return;

  const value = staticJsxAttributeValue(attribute);
  if (value !== null) {
    if (!isInternalUrl(value)) return;
    issues.push(
      issueAt(
        source,
        file,
        attribute,
        "unsafe_native_navigation",
        `Native ${label} ${name} '${value}' performs browser navigation for an internal Plugmatica route.`,
        label === "anchor"
          ? "Use usePluginNavigation().navigate(...) or a Plugmatica navigation component for internal routes."
          : "Handle the form in React and use Plugmatica APIs/navigation instead of submitting to an internal application route.",
      ),
    );
    return;
  }

  issues.push(
    issueAt(
      source,
      file,
      attribute,
      "unresolved_native_navigation",
      `Dynamic native ${label} ${name} cannot be proven external and may bypass Plugmatica SPA navigation.`,
      label === "anchor"
        ? "For internal routes use usePluginNavigation().navigate(...). Keep native href only for destinations that are intentionally external, downloads, fragments or new windows."
        : "Avoid dynamic native form actions for Plugmatica application routes.",
      "warning",
    ),
  );
}

function propertyPath(expression: ts.Expression): string[] | null {
  const node = unwrapExpression(expression);
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isPropertyAccessExpression(node)) {
    const parent = propertyPath(node.expression);
    return parent ? [...parent, node.name.text] : null;
  }
  if (ts.isElementAccessExpression(node)) {
    const parent = propertyPath(node.expression);
    const key = staticString(node.argumentExpression);
    return parent && key !== null ? [...parent, key] : null;
  }
  return null;
}

function stripGlobalObject(path: readonly string[]): string[] {
  return path[0] === "window" || path[0] === "globalThis"
    ? [...path.slice(1)]
    : [...path];
}

function isBrowserGlobalPath(
  path: readonly string[],
  expression: ts.Expression,
  checker: ts.TypeChecker,
): boolean {
  const root = path[0];
  if (!root || !browserGlobalNames.has(root)) return false;

  const rootIdentifier = leftMostIdentifier(expression);
  if (!rootIdentifier) return false;

  const symbol = checker.getSymbolAtLocation(rootIdentifier);
  if (!symbol) return true;

  const declarations = symbol.getDeclarations() ?? [];
  return (
    declarations.length === 0 ||
    declarations.every(
      (declaration) => declaration.getSourceFile().isDeclarationFile,
    )
  );
}

function leftMostIdentifier(expression: ts.Expression): ts.Identifier | null {
  let current = unwrapExpression(expression);
  while (
    ts.isPropertyAccessExpression(current) ||
    ts.isElementAccessExpression(current)
  ) {
    current = unwrapExpression(current.expression);
  }
  return ts.isIdentifier(current) ? current : null;
}

function isLocationMethodPath(path: readonly string[]): boolean {
  if (path.length === 2 && path[0] === "location") {
    return locationMethods.has(path[1]!);
  }
  return (
    path.length === 3 &&
    path[0] === "document" &&
    path[1] === "location" &&
    locationMethods.has(path[2]!)
  );
}

function isLocationMutation(path: readonly string[]): boolean {
  if (path[0] === "location") return true;
  return path.length >= 2 && path[0] === "document" && path[1] === "location";
}

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
  return (
    kind >= ts.SyntaxKind.FirstAssignment &&
    kind <= ts.SyntaxKind.LastAssignment
  );
}

function jsxAttribute(
  attributes: ts.JsxAttributes,
  name: string,
): ts.JsxAttribute | null {
  for (const property of attributes.properties) {
    if (ts.isJsxAttribute(property) && property.name.getText() === name)
      return property;
  }
  return null;
}

function hasJsxAttribute(attributes: ts.JsxAttributes, name: string): boolean {
  return jsxAttribute(attributes, name) !== null;
}

function staticJsxAttribute(
  attributes: ts.JsxAttributes,
  name: string,
): string | null {
  const attribute = jsxAttribute(attributes, name);
  return attribute ? staticJsxAttributeValue(attribute) : null;
}

function staticJsxAttributeValue(attribute: ts.JsxAttribute): string | null {
  if (!attribute.initializer) return "";
  if (ts.isStringLiteral(attribute.initializer))
    return attribute.initializer.text;
  if (
    !ts.isJsxExpression(attribute.initializer) ||
    !attribute.initializer.expression
  )
    return null;
  return staticString(attribute.initializer.expression);
}

function staticString(expression: ts.Expression | undefined): string | null {
  if (!expression) return null;
  const node = unwrapExpression(expression);
  if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;
  return null;
}

function isInternalUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//"))
    return false;
  if (/^[A-Za-z][A-Za-z\d+.-]*:/.test(trimmed)) return false;
  return true;
}

function issueAt(
  source: ts.SourceFile,
  file: string,
  node: ts.Node,
  code: string,
  message: string,
  suggestion: string,
  severity: ScanIssue["severity"] = "error",
): ScanIssue {
  const start = node.getStart(source);
  const position = source.getLineAndCharacterOfPosition(start);
  const lineStart = source.getPositionOfLineAndCharacter(position.line, 0);
  const lineEnd = source.getLineEndOfPosition(start);
  const snippet = source.text.slice(lineStart, lineEnd).trim();

  return {
    severity,
    code,
    message,
    file,
    line: position.line + 1,
    column: position.character + 1,
    snippet,
    suggestion,
  };
}
