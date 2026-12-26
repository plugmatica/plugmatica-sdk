import ts from "typescript";
import { analyzeRawTextExpression } from "./expression";

/** JSX strings are normalized the same way in i18n scans and fixes. */
export function jsxAttributeString(node: ts.JsxAttribute): string | null {
  const value = node.initializer;
  if (value && ts.isStringLiteral(value)) return value.text.trim();
  if (
    value &&
    ts.isJsxExpression(value) &&
    value.expression &&
    ts.isStringLiteralLike(value.expression)
  )
    return value.expression.text.trim();
  return null;
}

export function jsxAttributeRawText(node: ts.JsxAttribute) {
  const value = node.initializer;
  if (value && ts.isStringLiteral(value))
    return analyzeRawTextExpression(value);
  if (value && ts.isJsxExpression(value) && value.expression)
    return analyzeRawTextExpression(value.expression);
  return null;
}

export function sourceLocation(
  source: ts.SourceFile,
  file: string,
  node: ts.Node,
) {
  const position = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { file, line: position.line + 1, column: position.character + 1 };
}
