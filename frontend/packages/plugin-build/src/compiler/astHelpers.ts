import ts from "typescript";

/** Bindings owned by a compiler-selected set of public imports. */
export type ImportedApi = {
  named: Map<string, string>;
  namespaces: Set<string>;
};

/** Module-prefix order, not source order, determines alias override precedence. */
export function readImportedApis(
  source: ts.SourceFile,
  modulePrefixes: readonly string[],
): ImportedApi {
  const named = new Map<string, string>();
  const namespaces = new Set<string>();
  for (const modulePrefix of modulePrefixes) {
    for (const statement of source.statements) {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        continue;
      }
      if (!statement.moduleSpecifier.text.startsWith(modulePrefix)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (!bindings) continue;
      if (ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          named.set(
            element.name.text,
            element.propertyName?.text ?? element.name.text,
          );
        }
      } else if (ts.isNamespaceImport(bindings)) {
        namespaces.add(bindings.name.text);
      }
    }
  }
  return { named, namespaces };
}

export function resolveExportedTag(
  localTag: string | null,
  imported: ImportedApi,
): string | null {
  if (!localTag) return null;
  const [root, ...members] = localTag.split(".");
  const exportedRoot = imported.named.get(root);
  if (exportedRoot) return [exportedRoot, ...members].join(".");
  if (imported.namespaces.has(root) && members.length > 0)
    return members.join(".");
  return null;
}

export function jsxTagName(name: ts.JsxTagNameExpression): string | null {
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isPropertyAccessExpression(name)) {
    const parent = jsxTagName(name.expression as ts.JsxTagNameExpression);
    return parent ? `${parent}.${name.name.text}` : null;
  }
  return null;
}

export function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}
