#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { physicalPackage } from "../_internal/registry.mjs";
import { cargoPackageVersion } from "../_internal/cargo-manifest-utils.mjs";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalize(value) {
  return value
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|\s)\/\/[^\n]*/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}()[\],;:=<>|&?+*\/!-])\s*/g, "$1")
    .trim();
}

function normalizePath(value) {
  return value.split(path.sep).join("/");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function packageVersion(packageRoot) {
  return readJson(path.join(packageRoot, "package.json")).version;
}

function crateVersion(crateRoot) {
  const cargo = fs.readFileSync(path.join(crateRoot, "Cargo.toml"), "utf8");
  const version = cargoPackageVersion(cargo);
  if (!version)
    throw new Error(`cannot determine crate version for ${crateRoot}`);
  return version;
}

// Resolve the owning SDK's locked compiler, never a global or ambient compiler.
export function loadTypeScript(packageJsonPath) {
  const require = createRequire(packageJsonPath);
  const root = fs.realpathSync(path.dirname(packageJsonPath));
  const expected = readJson(packageJsonPath).devDependencies?.typescript;
  if (!/^\d+\.\d+\.\d+$/.test(expected ?? ""))
    throw new Error("Expected an exact TypeScript version in the SDK manifest");
  try {
    const installed = physicalPackage(require, "typescript");
    const boundary = path.join(root, "node_modules") + path.sep;
    const entry = fs.realpathSync(require.resolve("typescript"));
    if (
      !installed.startsWith(boundary) ||
      !entry.startsWith(installed + path.sep)
    )
      throw new Error("TypeScript must resolve inside SDK node_modules");
    const ts = require(entry);
    if (ts.version !== expected)
      throw new Error(`Expected TypeScript ${expected}, found ${ts.version}`);
    return ts;
  } catch (error) {
    throw new Error(
      `SDK TypeScript ${expected} required. Run pnpm install --frozen-lockfile --prod=false in the SDK. ${error.message}`,
      { cause: error },
    );
  }
}

function hasModifier(ts, node, kind) {
  return Boolean(node.modifiers?.some((modifier) => modifier.kind === kind));
}

function isPrivateClassMember(ts, node) {
  if (node.name && ts.isPrivateIdentifier(node.name)) return true;
  return hasModifier(ts, node, ts.SyntaxKind.PrivateKeyword);
}

function classMemberSignature(ts, member, sourceFile, printer) {
  if (isPrivateClassMember(ts, member)) return null;
  if (ts.isClassStaticBlockDeclaration?.(member)) return null;
  let updated = member;
  if (ts.isMethodDeclaration(member)) {
    updated = ts.factory.updateMethodDeclaration(
      member,
      member.modifiers,
      member.asteriskToken,
      member.name,
      member.questionToken,
      member.typeParameters,
      member.parameters,
      member.type,
      undefined,
    );
  } else if (ts.isConstructorDeclaration(member)) {
    updated = ts.factory.updateConstructorDeclaration(
      member,
      member.modifiers,
      member.parameters,
      undefined,
    );
  } else if (ts.isGetAccessorDeclaration(member)) {
    updated = ts.factory.updateGetAccessorDeclaration(
      member,
      member.modifiers,
      member.name,
      member.parameters,
      member.type,
      undefined,
    );
  } else if (ts.isSetAccessorDeclaration(member)) {
    updated = ts.factory.updateSetAccessorDeclaration(
      member,
      member.modifiers,
      member.name,
      member.parameters,
      undefined,
    );
  } else if (ts.isPropertyDeclaration(member)) {
    updated = ts.factory.updatePropertyDeclaration(
      member,
      member.modifiers,
      member.name,
      member.questionToken,
      member.type,
      undefined,
    );
  }
  return normalize(
    printer.printNode(ts.EmitHint.Unspecified, updated, sourceFile),
  );
}

function declarationSignature(ts, node, sourceFile, printer) {
  let updated = node;
  if (ts.isFunctionDeclaration(node)) {
    updated = ts.factory.updateFunctionDeclaration(
      node,
      node.modifiers,
      node.asteriskToken,
      node.name,
      node.typeParameters,
      node.parameters,
      node.type,
      undefined,
    );
  } else if (ts.isClassDeclaration(node)) {
    const members = node.members
      .map((member) => classMemberSignature(ts, member, sourceFile, printer))
      .filter(Boolean)
      .join(";");
    const header = normalize(
      printer.printNode(
        ts.EmitHint.Unspecified,
        ts.factory.updateClassDeclaration(
          node,
          node.modifiers,
          node.name,
          node.typeParameters,
          node.heritageClauses,
          [],
        ),
        sourceFile,
      ),
    ).replace(/\{\}$/, "");
    return `${header}{${members}}`;
  } else if (ts.isVariableStatement(node)) {
    const declarations = node.declarationList.declarations.map((decl) =>
      ts.factory.updateVariableDeclaration(
        decl,
        decl.name,
        decl.exclamationToken,
        decl.type,
        undefined,
      ),
    );
    const list = ts.factory.updateVariableDeclarationList(
      node.declarationList,
      declarations,
    );
    updated = ts.factory.updateVariableStatement(node, node.modifiers, list);
  }
  return normalize(
    printer.printNode(ts.EmitHint.Unspecified, updated, sourceFile),
  );
}

function declarationNames(ts, node) {
  if (ts.isVariableStatement(node)) {
    return node.declarationList.declarations
      .map((decl) => (ts.isIdentifier(decl.name) ? decl.name.text : null))
      .filter(Boolean);
  }
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isModuleDeclaration(node)
  ) {
    return node.name && ts.isIdentifier(node.name) ? [node.name.text] : [];
  }
  return [];
}

function isGeneratedSourcePath(fromFile, candidate) {
  const relative = normalizePath(
    path.relative(path.dirname(fromFile), candidate),
  );
  return relative.split("/").includes("generated");
}

function resolveTsModule(fromFile, specifier, canonicalReexports) {
  // Only explicitly approved public entrypoints are followed across packages.
  // Do not resolve node_modules, private subpaths or arbitrary workspace aliases.
  if (!specifier.startsWith(".")) {
    const canonical = canonicalReexports.get(specifier);
    if (!canonical) return null;
    if (!fs.existsSync(canonical) || !fs.statSync(canonical).isFile())
      throw new Error(
        `canonical TypeScript API source does not exist: ${specifier}`,
      );
    return canonical;
  }
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  return (
    candidates.find(
      (candidate) =>
        !isGeneratedSourcePath(fromFile, candidate) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile(),
    ) ?? null
  );
}

function extractTypeScriptModule(file, ts, cache, canonicalReexports) {
  const absolute = path.resolve(file);
  if (cache.has(absolute)) return cache.get(absolute);
  const placeholder = { exports: new Map(), locals: new Map() };
  cache.set(absolute, placeholder);

  const source = fs.readFileSync(absolute, "utf8");
  const sourceFile = ts.createSourceFile(
    absolute,
    source,
    ts.ScriptTarget.Latest,
    true,
    absolute.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const printer = ts.createPrinter({
    removeComments: true,
    newLine: ts.NewLineKind.LineFeed,
  });
  const locals = new Map();

  for (const node of sourceFile.statements) {
    for (const name of declarationNames(ts, node)) {
      locals.set(name, {
        kind: ts.SyntaxKind[node.kind],
        signature: declarationSignature(ts, node, sourceFile, printer),
        source: normalizePath(absolute),
      });
    }
  }
  for (const node of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(node) ||
      !node.importClause ||
      !ts.isStringLiteral(node.moduleSpecifier)
    )
      continue;
    const specifier = node.moduleSpecifier.text;
    const targetFile = resolveTsModule(absolute, specifier, canonicalReexports);
    const target = targetFile
      ? extractTypeScriptModule(targetFile, ts, cache, canonicalReexports)
      : null;
    const clause = node.importClause;
    if (clause.name) {
      locals.set(clause.name.text, {
        kind: "import",
        signature: `${specifier}#default`,
        source: normalizePath(targetFile ?? absolute),
      });
    }
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        const sourceName = element.propertyName?.text ?? element.name.text;
        const localName = element.name.text;
        const record =
          target?.exports.get(sourceName) ?? target?.locals.get(sourceName);
        locals.set(
          localName,
          record ?? {
            kind: element.isTypeOnly
              ? "external-type-import"
              : "external-import",
            signature: `${specifier}#${sourceName}`,
            source: normalizePath(targetFile ?? absolute),
          },
        );
      }
    } else if (
      clause.namedBindings &&
      ts.isNamespaceImport(clause.namedBindings)
    ) {
      locals.set(clause.namedBindings.name.text, {
        kind: "namespace-import",
        signature: `${specifier}#*`,
        source: normalizePath(targetFile ?? absolute),
      });
    }
  }
  placeholder.locals = locals;

  function addExport(name, record) {
    if (!name) return;
    const normalized = {
      kind: record.kind ?? "unknown",
      signature: record.signature ?? "",
      source: normalizePath(record.source ?? absolute),
    };
    normalized.fingerprint = sha256(
      `${normalized.kind}\n${normalized.signature}`,
    );
    const existing = placeholder.exports.get(name);
    if (existing && existing.fingerprint !== normalized.fingerprint) {
      throw new Error(
        `conflicting TypeScript public export '${name}' in ${absolute}`,
      );
    }
    placeholder.exports.set(name, normalized);
  }

  for (const node of sourceFile.statements) {
    if (hasModifier(ts, node, ts.SyntaxKind.ExportKeyword)) {
      const names = declarationNames(ts, node);
      if (hasModifier(ts, node, ts.SyntaxKind.DefaultKeyword)) {
        const local = names.length > 0 ? locals.get(names[0]) : null;
        if (local) addExport("default", local);
      } else {
        for (const name of names) {
          const local = locals.get(name);
          if (local) addExport(name, local);
        }
      }
    }

    if (ts.isExportDeclaration(node)) {
      const specifier =
        node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : null;
      const targetFile = specifier
        ? resolveTsModule(absolute, specifier, canonicalReexports)
        : null;
      const target = targetFile
        ? extractTypeScriptModule(targetFile, ts, cache, canonicalReexports)
        : null;

      if (!node.exportClause) {
        if (target) {
          for (const [name, record] of target.exports) {
            if (name !== "default") addExport(name, record);
          }
        } else if (specifier) {
          addExport(`*:${specifier}`, {
            kind: "external-star",
            signature: `export*from:${specifier}`,
            source: absolute,
          });
        }
        continue;
      }

      if (ts.isNamespaceExport(node.exportClause)) {
        const name = node.exportClause.name.text;
        addExport(name, {
          kind: "namespace-export",
          signature: `namespace:${specifier ?? "local"}`,
          source: targetFile ?? absolute,
        });
        continue;
      }

      for (const element of node.exportClause.elements) {
        const sourceName = element.propertyName?.text ?? element.name.text;
        const exportName = element.name.text;
        if (target) {
          const record =
            target.exports.get(sourceName) ?? target.locals.get(sourceName);
          if (!record)
            throw new Error(
              `cannot resolve '${sourceName}' re-exported by ${absolute}`,
            );
          addExport(exportName, record);
        } else if (specifier) {
          addExport(exportName, {
            kind: element.isTypeOnly
              ? "external-type-reexport"
              : "external-reexport",
            signature: `${element.isTypeOnly ? "type:" : ""}${specifier}#${sourceName}`,
            source: absolute,
          });
        } else {
          const record = locals.get(sourceName);
          if (!record)
            throw new Error(
              `cannot resolve local export '${sourceName}' in ${absolute}`,
            );
          addExport(exportName, record);
        }
      }
    }

    if (ts.isExportAssignment(node)) {
      addExport("default", {
        kind: "default-export",
        signature: normalize(
          printer.printNode(
            ts.EmitHint.Unspecified,
            node.expression,
            sourceFile,
          ),
        ),
        source: absolute,
      });
    }
  }

  return placeholder;
}

function stripRustComments(source) {
  let out = "";
  let i = 0;
  let mode = "normal";
  let blockDepth = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (mode === "normal") {
      if (ch === '"') {
        mode = "string";
        out += ch;
        i += 1;
        continue;
      }
      if (ch === "'") {
        // Lifetimes are common; only enter char mode for obvious quoted characters.
        const close = source.indexOf("'", i + 1);
        if (close > i + 1 && close - i <= 4) {
          mode = "char";
          out += ch;
          i += 1;
          continue;
        }
      }
      if (ch === "/" && next === "/") {
        mode = "line";
        i += 2;
        continue;
      }
      if (ch === "/" && next === "*") {
        mode = "block";
        blockDepth = 1;
        i += 2;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (mode === "string") {
      out += ch;
      if (ch === "\\") {
        if (i + 1 < source.length) {
          out += source[i + 1];
          i += 2;
        } else i += 1;
        continue;
      }
      if (ch === '"') mode = "normal";
      i += 1;
      continue;
    }
    if (mode === "char") {
      out += ch;
      if (ch === "\\") {
        if (i + 1 < source.length) {
          out += source[i + 1];
          i += 2;
        } else i += 1;
        continue;
      }
      if (ch === "'") mode = "normal";
      i += 1;
      continue;
    }
    if (mode === "line") {
      if (ch === "\n") {
        out += "\n";
        mode = "normal";
      }
      i += 1;
      continue;
    }
    if (mode === "block") {
      if (ch === "/" && next === "*") {
        blockDepth += 1;
        i += 2;
        continue;
      }
      if (ch === "*" && next === "/") {
        blockDepth -= 1;
        i += 2;
        if (blockDepth === 0) mode = "normal";
        continue;
      }
      if (ch === "\n") out += "\n";
      i += 1;
    }
  }
  return out;
}

function splitRustTopLevel(source) {
  const text = stripRustComments(source);
  const items = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) break;
    const start = i;
    let braces = 0;
    let parens = 0;
    let brackets = 0;
    let mode = "normal";
    let sawOuterBrace = false;
    for (; i < text.length; i += 1) {
      const ch = text[i];
      if (mode === "string") {
        if (ch === "\\") {
          i += 1;
          continue;
        }
        if (ch === '"') mode = "normal";
        continue;
      }
      if (mode === "char") {
        if (ch === "\\") {
          i += 1;
          continue;
        }
        if (ch === "'") mode = "normal";
        continue;
      }
      if (ch === '"') {
        mode = "string";
        continue;
      }
      if (ch === "'") {
        const close = text.indexOf("'", i + 1);
        if (close > i + 1 && close - i <= 4) {
          mode = "char";
          continue;
        }
      }
      if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      else if (ch === "[") brackets += 1;
      else if (ch === "]") brackets -= 1;
      else if (ch === "{") {
        braces += 1;
        if (braces === 1 && parens === 0 && brackets === 0)
          sawOuterBrace = true;
      } else if (ch === "}") {
        braces -= 1;
        if (sawOuterBrace && braces === 0 && parens === 0 && brackets === 0) {
          i += 1;
          while (i < text.length && /\s/.test(text[i])) i += 1;
          if (text[i] === ";") i += 1;
          break;
        }
      } else if (ch === ";" && braces === 0 && parens === 0 && brackets === 0) {
        i += 1;
        break;
      }
    }
    const item = text.slice(start, i).trim();
    if (item) items.push(item);
  }
  return items;
}

function stripLeadingRustAttributes(item) {
  let text = item.trim();
  const attrs = [];
  while (text.startsWith("#[") || text.startsWith("#![")) {
    let depth = 0;
    let end = -1;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === "[") depth += 1;
      else if (text[i] === "]") {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end < 0) break;
    attrs.push(text.slice(0, end));
    text = text.slice(end).trimStart();
  }
  return { attrs, body: text };
}

function rustItemName(body) {
  const match = body.match(
    /^pub\s+(?:unsafe\s+|async\s+|const\s+|extern\s+"[^"]+"\s+)*(struct|enum|union|trait|type|const|static|fn|macro)\s+([A-Za-z_][A-Za-z0-9_]*)/,
  );
  if (match) return { kind: match[1], name: match[2] };
  const mod = body.match(/^pub\s+mod\s+([A-Za-z_][A-Za-z0-9_]*)/);
  if (mod) return { kind: "mod", name: mod[1] };
  return null;
}

function stripRustDocumentationAttributes(body) {
  const docAttrPattern = /#\s*\[\s*doc\s*=\s*"(?:\\.|[^"])*"\s*\]/g;
  let value = body;
  if (
    /^pub\s+(?:unsafe\s+|async\s+|const\s+|extern\s+"[^"]+"\s+)*enum\b/.test(
      body,
    )
  ) {
    value = value.replace(
      /(\b[A-Z][A-Za-z0-9_]*\s*\{)([^{}]*)(\})/g,
      (full, open, inner, close) => {
        docAttrPattern.lastIndex = 0;
        if (!docAttrPattern.test(inner)) return full;
        docAttrPattern.lastIndex = 0;
        let stripped = inner.replace(docAttrPattern, " ");
        const namedFields = [
          ...stripped.matchAll(/\b[a-z_][A-Za-z0-9_]*\s*:/g),
        ];
        if (namedFields.length === 1) stripped = stripped.replace(/,\s*$/, "");
        return `${open}${stripped}${close}`;
      },
    );
  }
  docAttrPattern.lastIndex = 0;
  return value.replace(docAttrPattern, " ");
}

function rustSignature(item) {
  const { attrs, body } = stripLeadingRustAttributes(item);
  const prefix = attrs
    .filter((attr) => !/^#\s*\[\s*doc\b/.test(attr))
    .join(" ");
  const signatureBody = stripRustDocumentationAttributes(body);
  if (
    /^pub\s+(?:unsafe\s+|async\s+|const\s+|extern\s+"[^"]+"\s+)*fn\b/.test(
      signatureBody,
    )
  ) {
    let depthParen = 0;
    let depthBracket = 0;
    let mode = "normal";
    for (let i = 0; i < signatureBody.length; i += 1) {
      const ch = signatureBody[i];
      if (mode === "string") {
        if (ch === "\\") {
          i += 1;
          continue;
        }
        if (ch === '"') mode = "normal";
        continue;
      }
      if (ch === '"') {
        mode = "string";
        continue;
      }
      if (ch === "(") depthParen += 1;
      else if (ch === ")") depthParen -= 1;
      else if (ch === "[") depthBracket += 1;
      else if (ch === "]") depthBracket -= 1;
      else if (ch === "{" && depthParen === 0 && depthBracket === 0) {
        return normalize(`${prefix} ${signatureBody.slice(0, i)};`);
      }
    }
  }
  return normalize(`${prefix} ${signatureBody}`);
}

function rustModuleFile(parentFile, name) {
  // `mod child;` in foo.rs resolves under foo/, whereas lib.rs and mod.rs
  // resolve child modules beside the declaring file.
  const dir = path.dirname(parentFile);
  const stem = path.basename(parentFile, ".rs");
  const moduleDir = ["lib", "main", "mod"].includes(stem)
    ? dir
    : path.join(dir, stem);
  const candidates = [
    path.join(moduleDir, `${name}.rs`),
    path.join(moduleDir, name, "mod.rs"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function parseRustUseList(value) {
  const trimmed = value.trim().replace(/;$/, "");
  const braceIndex = trimmed.indexOf("{");
  if (braceIndex < 0) {
    if (trimmed.endsWith("::*"))
      return { base: trimmed.slice(0, -3), star: true, names: [] };
    const segments = trimmed.split("::");
    return {
      base: segments.slice(0, -1).join("::"),
      star: false,
      names: [segments.at(-1)],
    };
  }
  const base = trimmed.slice(0, braceIndex).replace(/::$/, "");
  const inner = trimmed.slice(braceIndex + 1, trimmed.lastIndexOf("}"));
  const names = [];
  let current = "";
  let depth = 0;
  for (const ch of inner) {
    if (ch === "{") depth += 1;
    if (ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      if (current.trim()) names.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) names.push(current.trim());
  return {
    base,
    star: names.includes("*"),
    names: names.filter((name) => name !== "*"),
  };
}

function publicImplMembers(item) {
  const { body } = stripLeadingRustAttributes(item);
  if (!/^impl\b/.test(body)) return [];
  const brace = body.indexOf("{");
  if (brace < 0) return [];
  const header = normalize(body.slice(0, brace));
  if (/\bfor\b/.test(header)) return [];
  const targetMatch = header.match(/^impl(?:<[^>]*>)?\s+(.+)$/);
  if (!targetMatch) return [];
  const target = targetMatch[1].replace(/\bwhere\b[\s\S]*$/, "").trim();
  const content = body.slice(brace + 1, body.lastIndexOf("}"));
  const members = [];
  for (const child of splitRustTopLevel(content)) {
    const { body: childBody } = stripLeadingRustAttributes(child);
    if (!/^pub\s+(?!\()/.test(childBody)) continue;
    const named = rustItemName(childBody);
    if (!named) continue;
    members.push({
      target,
      name: named.name,
      kind: `impl-${named.kind}`,
      signature: rustSignature(child),
    });
  }
  return members;
}

function rustImplTargetName(target) {
  const withoutGenerics = String(target ?? "")
    .replace(/<[^]*$/, "")
    .trim();
  return withoutGenerics.split("::").at(-1)?.trim() ?? withoutGenerics;
}

// Item-position include! expands declarations in the same Rust module.
// Follow only literal, local Rust source includes and keep their source labels.
function rustSourceItems(file, active = new Set()) {
  const absolute = path.resolve(file);
  const real = fs.realpathSync(absolute);
  if (active.has(real)) throw new Error(`Cyclic Rust include: ${absolute}`);
  active.add(real);
  try {
    return splitRustTopLevel(fs.readFileSync(absolute, "utf8")).flatMap(
      (item) => {
        const { attrs, body } = stripLeadingRustAttributes(item);
        if (!/^include!\s*\(/.test(body)) return [{ item, source: absolute }];
        if (attrs.some((attr) => /\bcfg\s*\(\s*test\s*\)/.test(attr)))
          return [];
        const match = body.match(/^include!\s*\(\s*"([^"\\]+\.rs)"\s*\)\s*;$/);
        if (
          !match ||
          attrs.length ||
          path.isAbsolute(match[1]) ||
          match[1].split("/").includes("..")
        ) {
          throw new Error(
            `Unsupported Rust item include in ${absolute}: ${body}`,
          );
        }
        const child = path.resolve(path.dirname(absolute), match[1]);
        if (!fs.realpathSync(child).startsWith(path.dirname(real) + path.sep)) {
          throw new Error(
            `Rust item include escapes source directory: ${child}`,
          );
        }
        return rustSourceItems(child, active);
      },
    );
  } finally {
    active.delete(real);
  }
}

export function extractRustPublicImplMembers(file, publicTypeName) {
  const wanted = String(publicTypeName ?? "")
    .split("::")
    .at(-1)
    ?.trim();
  if (!wanted) return [];

  // A public type may have inherent impl blocks in private child modules.
  // Those remain part of its public Rust API even though the modules are not
  // re-exported. Follow only declared, local modules; never scan arbitrary
  // files (or test-only implementations) as public API evidence.
  const visited = new Set();
  const start = path.resolve(file);
  function collect(sourceFile) {
    const absolute = path.resolve(sourceFile);
    if (visited.has(absolute) || !fs.existsSync(absolute)) return [];
    visited.add(absolute);
    const items = rustSourceItems(absolute);
    const members = [];
    const shadowsOwner =
      absolute !== start &&
      items.some(({ item }) => {
        const named = rustItemName(stripLeadingRustAttributes(item).body);
        return (
          named?.name === wanted &&
          ["struct", "enum", "union", "type", "trait"].includes(named.kind)
        );
      });
    if (shadowsOwner) return [];

    for (const { item, source } of items) {
      for (const member of publicImplMembers(item)) {
        if (rustImplTargetName(member.target) === wanted)
          members.push({ ...member, source: normalizePath(source) });
      }
      const { attrs, body } = stripLeadingRustAttributes(item);
      if (attrs.some((attr) => /\bcfg\s*\(\s*test\s*\)/.test(attr))) continue;
      const declaration = body.match(
        /^(?:pub\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/,
      );
      if (!declaration) continue;
      const child = rustModuleFile(absolute, declaration[1]);
      if (child) members.push(...collect(child));
    }
    return members;
  }
  return collect(start).sort(
    (left, right) =>
      left.name.localeCompare(right.name) ||
      left.signature.localeCompare(right.signature),
  );
}

function extractRustModule(file, cache) {
  const absolute = path.resolve(file);
  if (cache.has(absolute)) return cache.get(absolute);
  const result = {
    exports: new Map(),
    modules: new Map(),
    locals: new Map(),
    implMembers: [],
  };
  cache.set(absolute, result);
  const items = rustSourceItems(absolute);

  const pendingUses = [];
  const pendingPublicModules = [];
  for (const { item, source } of items) {
    const parsedItem = stripLeadingRustAttributes(item);
    const { body } = parsedItem;
    const docHidden = parsedItem.attrs.some((attr) =>
      /^#\s*\[\s*doc\s*\(\s*hidden\s*\)\s*\]/.test(normalize(attr)),
    );
    if (docHidden && /^pub\s+/.test(body)) continue;
    const modMatch = body.match(/^(pub\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/);
    if (modMatch) {
      const childFile = rustModuleFile(absolute, modMatch[2]);
      if (childFile) {
        const child = extractRustModule(childFile, cache);
        result.modules.set(modMatch[2], child);
        if (modMatch[1]) pendingPublicModules.push([modMatch[2], child]);
      }
      continue;
    }
    if (/^pub\s+use\s+/.test(body)) {
      pendingUses.push(body.replace(/^pub\s+use\s+/, ""));
      continue;
    }
    const named = rustItemName(body);
    if (named && /^pub\s+(?!\()/.test(body)) {
      const signature = rustSignature(item);
      const record = {
        kind: named.kind,
        signature,
        source: normalizePath(source),
        fingerprint: sha256(`${named.kind}\n${signature}`),
      };
      result.locals.set(named.name, record);
      result.exports.set(named.name, record);
    }
    result.implMembers.push(
      ...publicImplMembers(item).map((member) => ({ ...member, source })),
    );
  }

  for (const [moduleName, child] of pendingPublicModules) {
    const moduleRecord = {
      kind: "module",
      signature: `pub mod ${moduleName}`,
      source: normalizePath(absolute),
    };
    moduleRecord.fingerprint = sha256(
      `${moduleRecord.kind}\n${moduleRecord.signature}`,
    );
    result.exports.set(moduleName, moduleRecord);
    for (const [name, record] of child.exports)
      result.exports.set(`${moduleName}::${name}`, record);
  }

  for (const useText of pendingUses) {
    const parsed = parseRustUseList(useText);
    let base = parsed.base.replace(/^crate::/, "").replace(/^self::/, "");
    const first = base.split("::")[0];
    const localModule = result.modules.get(first);
    if (localModule && (!base.includes("::") || base === first)) {
      if (parsed.star) {
        for (const [name, record] of localModule.exports)
          result.exports.set(name, record);
      }
      for (const rawName of parsed.names) {
        const aliasMatch = rawName.match(/^(.+?)\s+as\s+(.+)$/);
        const sourceName = (aliasMatch?.[1] ?? rawName).trim();
        const exportName = (aliasMatch?.[2] ?? sourceName).trim();
        const record =
          localModule.exports.get(sourceName) ??
          localModule.locals.get(sourceName);
        if (record) result.exports.set(exportName, record);
        else {
          const external = {
            kind: "reexport",
            signature: `${base}::${sourceName}`,
            source: normalizePath(absolute),
          };
          external.fingerprint = sha256(
            `${external.kind}\n${external.signature}`,
          );
          result.exports.set(exportName, external);
        }
      }
    } else {
      if (parsed.star) {
        const external = {
          kind: "external-star",
          signature: `pub use ${useText}`,
          source: normalizePath(absolute),
        };
        external.fingerprint = sha256(
          `${external.kind}\n${external.signature}`,
        );
        result.exports.set(`*:${base}`, external);
      }
      for (const rawName of parsed.names) {
        const aliasMatch = rawName.match(/^(.+?)\s+as\s+(.+)$/);
        const sourceName = (aliasMatch?.[1] ?? rawName).trim();
        const exportName = (aliasMatch?.[2] ?? sourceName).trim();
        const external = {
          kind: "reexport",
          signature: `${base}::${sourceName}`,
          source: normalizePath(absolute),
        };
        external.fingerprint = sha256(
          `${external.kind}\n${external.signature}`,
        );
        result.exports.set(exportName, external);
      }
    }
  }

  for (const member of result.implMembers) {
    if (!result.exports.has(member.target)) continue;
    const record = {
      kind: member.kind,
      signature: member.signature,
      source: normalizePath(member.source),
    };
    record.fingerprint = sha256(`${record.kind}\n${record.signature}`);
    result.exports.set(`${member.target}::${member.name}`, record);
  }
  return result;
}

function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortObject(value[key])]),
  );
}

function relativeSource(logicalSource, record) {
  return { ...record, source: normalizePath(logicalSource(record.source)) };
}

function mapToSortedObject(logicalSource, map) {
  return Object.fromEntries(
    [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, record]) => [name, relativeSource(logicalSource, record)]),
  );
}

export function buildPublicApiSurface(
  root,
  {
    requireTypeScript = true,
    includeTypeScript = true,
    onTypeScript = () => {},
    canonicalTypeScriptSnapshots = {},
    resolveSource = (logicalPath) => path.join(root, logicalPath),
    logicalSource = (absolutePath) =>
      normalizePath(path.relative(root, absolutePath)),
    releasePolicyPath = path.join(root, "release/api-policy.json"),
    typescriptPackageJsonPath = path.join(root, "package.json"),
  } = {},
) {
  const policy = readJson(releasePolicyPath);
  const ts = includeTypeScript
    ? loadTypeScript(typescriptPackageJsonPath)
    : null;
  if (!ts && requireTypeScript)
    throw new Error("TypeScript is required for public API surface extraction");

  if (ts) onTypeScript(ts.version);
  const output = {
    schemaVersion: 2,
    generator: "plugmatica-source-surface-v2",
    npm: {},
    crates: {},
  };
  if (ts) {
    const canonicalReexports = new Map();
    const canonicalPackages =
      policy.apiCompatibility?.canonicalTypeScriptReexports ?? [];
    if (
      !Array.isArray(canonicalPackages) ||
      new Set(canonicalPackages).size !== canonicalPackages.length
    )
      throw new Error(
        "canonicalTypeScriptReexports must be a unique array of public package names",
      );
    for (const name of canonicalPackages) {
      const entry = policy.npm.public.find((item) => item.name === name);
      if (!entry || !Object.keys(entry.apiEntryPoints ?? {}).length)
        throw new Error(
          `canonical TypeScript re-export owner is not a public library: ${name}`,
        );
      for (const [publicPath, sourcePath] of Object.entries(
        entry.apiEntryPoints,
      )) {
        if (publicPath !== "." && !publicPath.startsWith("./"))
          throw new Error(
            `invalid canonical public entrypoint: ${name}/${publicPath}`,
          );
        if (
          sourcePath.split(/[\\/]/).includes("..") ||
          path.isAbsolute(sourcePath)
        )
          throw new Error(
            `canonical public source escapes its package: ${name}`,
          );
        const specifier =
          name + (publicPath === "." ? "" : publicPath.slice(1));
        canonicalReexports.set(
          specifier,
          resolveSource(`${entry.path}/${sourcePath}`),
        );
      }
    }
    const tsCache = new Map();
    for (const [specifier, snapshot] of Object.entries(
      canonicalTypeScriptSnapshots,
    )) {
      if (canonicalReexports.has(specifier))
        throw new Error(`Duplicate canonical API owner: ${specifier}`);
      const file = path.resolve(snapshot.file);
      if (!fs.statSync(file).isFile())
        throw new Error(`Missing canonical API snapshot: ${file}`);
      canonicalReexports.set(specifier, file);
      const exports = new Map(
        Object.entries(snapshot.symbols).map(([name, record]) => [
          name,
          {
            ...record,
            source: path.resolve(root, record.source),
          },
        ]),
      );
      tsCache.set(file, { exports, locals: new Map() });
    }
    for (const entry of [...policy.npm.public].sort(
      (a, b) => a.publishOrder - b.publishOrder,
    )) {
      const apiEntryPoints = entry.apiEntryPoints ?? {};
      const cliOnly = entry.apiSurface === "cli-only";
      if (Object.keys(apiEntryPoints).length === 0 && !cliOnly) {
        throw new Error(
          `${entry.name}: release policy is missing apiEntryPoints (use apiSurface='cli-only' only for packages that intentionally expose no library API)`,
        );
      }
      if (cliOnly && Object.keys(apiEntryPoints).length !== 0) {
        throw new Error(
          `${entry.name}: apiSurface='cli-only' packages must not declare apiEntryPoints`,
        );
      }
      if (cliOnly) continue;
      const entryPoints = {};
      for (const [publicPath, sourcePath] of Object.entries(apiEntryPoints)) {
        const source = resolveSource(`${entry.path}/${sourcePath}`);
        if (!fs.existsSync(source))
          throw new Error(
            `${entry.name}: public API source does not exist: ${sourcePath}`,
          );
        const module = extractTypeScriptModule(
          source,
          ts,
          tsCache,
          canonicalReexports,
        );
        entryPoints[publicPath] = {
          source: normalizePath(sourcePath),
          symbols: mapToSortedObject(logicalSource, module.exports),
        };
      }
      output.npm[entry.name] = {
        version: packageVersion(resolveSource(entry.path)),
        entryPoints: sortObject(entryPoints),
      };
    }
  }

  const rustCache = new Map();
  for (const entry of [...policy.crates.public].sort(
    (a, b) => a.publishOrder - b.publishOrder,
  )) {
    if (entry.apiSurface === "cli-only") continue;
    const sourcePath = entry.apiEntryPoint ?? "src/lib.rs";
    const source = resolveSource(`${entry.path}/${sourcePath}`);
    if (!fs.existsSync(source))
      throw new Error(
        `${entry.name}: public crate API source does not exist: ${sourcePath}`,
      );
    const module = extractRustModule(source, rustCache);
    output.crates[entry.name] = {
      version: crateVersion(resolveSource(entry.path)),
      source: normalizePath(sourcePath),
      symbols: mapToSortedObject(logicalSource, module.exports),
    };
  }

  return sortObject(output);
}

export function surfaceDigest(surface) {
  return sha256(`${JSON.stringify(sortObject(surface))}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rootFlag = process.argv.indexOf("--root");
  const root = path.resolve(
    rootFlag >= 0 ? process.argv[rootFlag + 1] : process.cwd(),
  );
  const rustOnly = process.argv.includes("--rust-only");
  const file = path.join(root, "release/api-baseline.json");
  const upstream = readJson(file).upstreamSemanticContract;
  const surface = buildPublicApiSurface(root, {
    requireTypeScript: !rustOnly,
    includeTypeScript: !rustOnly,
    canonicalTypeScriptSnapshots: rustOnly
      ? {}
      : {
          "@plugmatica/semantic-contracts": {
            file,
            symbols: upstream.entryPoints["."].symbols,
          },
        },
  });
  process.stdout.write(`${JSON.stringify(surface, null, 2)}\n`);
}
