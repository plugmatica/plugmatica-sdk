import ts from "typescript";

import type { CompilerFileResult, CompilerRuntimeMetadata } from "./types";

/** Compiler-private JSX carrier. It is intentionally absent from UI-kit public props. */
const COMPILED_EXTENSION_PROP = "__pmExtension";

/**
 * Applies runtime identities already resolved in compiler IR to one source file.
 * The transform never derives a key: it only serialises compile results.
 *
 * `extension` is the public author escape hatch. Generated bundles instead
 * carry the complete resolved compiler metadata through `__pmExtension`, so
 * runtime and manifest identities are sourced from the same compile result.
 *
 * @param sourceText - Exact source text corresponding to the compiler file result.
 * @param file - Compiler result containing resolved runtime metadata for that source file.
 * @returns Transformed source with compiler-owned runtime metadata injected into semantic JSX nodes.
 */
export function transformCompiledSource(
  sourceText: string,
  file: CompilerFileResult,
): string {
  const runtimeNodes = new Map(
    file.nodes
      .filter((node) => node.runtime && node.source.range)
      .map((node) => [node.source.range!.start, node.runtime!] as const),
  );

  if (runtimeNodes.size === 0) return sourceText;

  const source = ts.createSourceFile(
    file.absoluteFile,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    file.absoluteFile.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JSX,
  );
  const factory = ts.factory;

  const result = ts.transform(source, [
    (context) => {
      const visit: ts.Visitor = (node) => {
        if (ts.isObjectLiteralExpression(node) && node.pos >= 0) {
          const runtime = runtimeNodes.get(node.getStart(source));
          if (runtime) {
            const properties = node.properties.filter(
              (property) =>
                !(
                  ts.isPropertyAssignment(property) &&
                  (ts.isIdentifier(property.name) ||
                    ts.isStringLiteral(property.name)) &&
                  property.name.text === COMPILED_EXTENSION_PROP
                ),
            );
            return ts.visitEachChild(
              factory.updateObjectLiteralExpression(node, [
                ...properties,
                factory.createPropertyAssignment(
                  COMPILED_EXTENSION_PROP,
                  createRuntimeMetadataLiteral(runtime),
                ),
              ]),
              visit,
              context,
            );
          }
        }
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const runtime = runtimeNodes.get(node.getStart(source));
          if (runtime) {
            const properties = node.attributes.properties.filter((property) => {
              if (
                !ts.isJsxAttribute(property) ||
                !ts.isIdentifier(property.name)
              ) {
                return true;
              }
              return ![
                "extension",
                "extensionKey",
                "actionKey",
                COMPILED_EXTENSION_PROP,
              ].includes(property.name.text);
            });
            const runtimeAttribute = factory.createJsxAttribute(
              factory.createIdentifier(COMPILED_EXTENSION_PROP),
              factory.createJsxExpression(
                undefined,
                createRuntimeMetadataLiteral(runtime),
              ),
            );
            const attributes = factory.updateJsxAttributes(node.attributes, [
              ...properties,
              runtimeAttribute,
            ]);

            if (ts.isJsxOpeningElement(node)) {
              return ts.visitEachChild(
                factory.updateJsxOpeningElement(
                  node,
                  node.tagName,
                  node.typeArguments,
                  attributes,
                ),
                visit,
                context,
              );
            }
            // Descriptor actions and semantic JSX can live inside attributes.
            // Visit them after updating the table's own metadata carrier.
            return ts.visitEachChild(
              factory.updateJsxSelfClosingElement(
                node,
                node.tagName,
                node.typeArguments,
                attributes,
              ),
              visit,
              context,
            );
          }
        }
        return ts.visitEachChild(node, visit, context);
      };
      return (root) => ts.visitNode(root, visit) as ts.SourceFile;
    },
  ]);

  try {
    return ts
      .createPrinter({ newLine: ts.NewLineKind.LineFeed })
      .printFile(result.transformed[0] as ts.SourceFile);
  } finally {
    result.dispose();
  }
}

function createRuntimeMetadataLiteral(
  runtime: CompilerRuntimeMetadata,
): ts.ObjectLiteralExpression {
  const factory = ts.factory;
  const properties: ts.ObjectLiteralElementLike[] = [
    factory.createPropertyAssignment(
      "key",
      factory.createStringLiteral(runtime.key),
    ),
    factory.createPropertyAssignment(
      "surface",
      factory.createStringLiteral(runtime.surface),
    ),
    factory.createPropertyAssignment(
      "contract",
      factory.createObjectLiteralExpression(
        [
          factory.createPropertyAssignment(
            "id",
            factory.createStringLiteral(runtime.contract.id),
          ),
          factory.createPropertyAssignment(
            "version",
            factory.createStringLiteral(runtime.contract.version),
          ),
        ],
        false,
      ),
    ),
    factory.createPropertyAssignment(
      "scope",
      runtime.scope === null
        ? factory.createNull()
        : factory.createStringLiteral(runtime.scope),
    ),
  ];

  if (runtime.operation) {
    properties.push(
      factory.createPropertyAssignment(
        "operation",
        factory.createStringLiteral(runtime.operation),
      ),
    );
  }
  if (runtime.point) {
    properties.push(
      factory.createPropertyAssignment(
        "point",
        factory.createStringLiteral(runtime.point),
      ),
    );
  }

  return factory.createObjectLiteralExpression(properties, false);
}
