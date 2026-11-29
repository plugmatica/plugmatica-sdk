import ts from "typescript";

export type RawTextExpressionAnalysis = {
  /** Literal fragments found in source order. */
  fragments: readonly string[];
  /** Human-readable approximation; unknown runtime values are rendered as an ellipsis. */
  sample: string;
  /** True when at least one runtime value participates in the expression. */
  dynamic: boolean;
};

type RawPart = string | null;

type CollectedRawText = {
  parts: RawPart[];
  fragments: string[];
  dynamic: boolean;
};

/**
 * Conservatively inspects common string-expression shapes used for UI copy.
 *
 * This is intentionally not a JavaScript evaluator. It only preserves literal
 * text fragments and marks all unknown/runtime values as dynamic placeholders.
 */
export function analyzeRawTextExpression(
  expression: ts.Expression,
): RawTextExpressionAnalysis | null {
  const collected = collectRawText(unwrapExpression(expression));
  const fragments = collected.fragments
    .map(normalizeFragment)
    .filter((value) => value.length > 0);

  if (fragments.length === 0) return null;

  return {
    fragments,
    sample: renderSample(collected.parts),
    dynamic: collected.dynamic,
  };
}

export function containsLikelyNaturalLanguageText(
  analysis: Pick<RawTextExpressionAnalysis, "fragments">,
): boolean {
  return analysis.fragments.some((fragment) => /[A-Za-zÀ-ž]/.test(fragment));
}

function collectRawText(expression: ts.Expression): CollectedRawText {
  const node = unwrapExpression(expression);

  if (
    ts.isStringLiteralLike(node) ||
    ts.isNoSubstitutionTemplateLiteral(node)
  ) {
    return {
      parts: [node.text],
      fragments: [node.text],
      dynamic: false,
    };
  }

  if (ts.isTemplateExpression(node)) {
    const parts: RawPart[] = [node.head.text];
    const fragments = [node.head.text];

    for (const span of node.templateSpans) {
      parts.push(null, span.literal.text);
      fragments.push(span.literal.text);
    }

    return { parts, fragments, dynamic: true };
  }

  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = collectRawText(node.left);
    const right = collectRawText(node.right);
    return {
      parts: [...left.parts, ...right.parts],
      fragments: [...left.fragments, ...right.fragments],
      dynamic: left.dynamic || right.dynamic,
    };
  }

  return { parts: [null], fragments: [], dynamic: true };
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (true) {
    if (ts.isParenthesizedExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isSatisfiesExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isNonNullExpression(current)) {
      current = current.expression;
      continue;
    }
    return current;
  }
}

function normalizeFragment(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function renderSample(parts: readonly RawPart[]): string {
  const rendered: string[] = [];
  for (const part of parts) {
    if (part === null) {
      if (rendered[rendered.length - 1] !== "…") rendered.push("…");
      continue;
    }
    rendered.push(part);
  }

  return rendered.join("").replace(/\s+/g, " ").trim();
}
