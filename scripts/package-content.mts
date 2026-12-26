import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { loadTypeScript } from "./public-api/public-api-extractor.mjs";
import { sdk } from "./_internal/registry.mjs";
const ts = loadTypeScript(path.join(sdk, "package.json"));
export function verifyInstalledPublicEntrypoints(
  installedRoot: string,
  manifest: { name?: string; exports?: unknown; bin?: unknown },
  binDirectory: string | null,
): void {
  const name = manifest.name ?? "unknown package";
  let checked = 0;
  const lexicalRoot = path.resolve(installedRoot);
  const canonicalRoot = fs.realpathSync(installedRoot);
  const inside = (root: string, candidate: string) =>
    candidate.startsWith(`${root}${path.sep}`);

  function checkTarget(target: string, label: string): void {
    if (!target.startsWith("./") || target.includes("\\") || target === "./") {
      throw new Error(
        `${name}: ${label} must be a package-relative artifact path, got ${target}`,
      );
    }
    const wildcard = target.includes("*");
    // A wildcard export maps a whole directory of public assets. Require a
    // non-empty directory; checking a string prefix alone proves nothing.
    const candidate = wildcard ? target.slice(0, target.indexOf("*")) : target;
    const absolute = path.resolve(installedRoot, candidate);
    if (!inside(lexicalRoot, absolute) || !fs.existsSync(absolute)) {
      throw new Error(
        `${name}: ${label} is missing or escapes the package: ${target}`,
      );
    }
    const real = fs.realpathSync(absolute);
    if (!inside(canonicalRoot, real)) {
      throw new Error(
        `${name}: ${label} resolves outside the installed package: ${target}`,
      );
    }
    const stat = fs.statSync(absolute);
    if (wildcard) {
      if (!stat.isDirectory() || fs.readdirSync(absolute).length === 0) {
        throw new Error(
          `${name}: ${label} wildcard has no installed assets: ${target}`,
        );
      }
    } else if (!stat.isFile()) {
      throw new Error(`${name}: ${label} is not a file: ${target}`);
    }
    checked++;
  }

  function checkExport(value: unknown, label: string): void {
    if (typeof value === "string") {
      checkTarget(value, label);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      const conditions = Object.entries(value);
      if (conditions.length === 0)
        throw new Error(`${name}: ${label} has no targets`);
      for (const [condition, target] of conditions) {
        if (target === null) continue; // intentional blocked subpath
        checkExport(target, `${label}.${condition}`);
      }
    } else {
      throw new Error(`${name}: ${label} must contain published file paths`);
    }
  }

  if (manifest.exports !== undefined) checkExport(manifest.exports, "exports");
  if (manifest.bin !== undefined) {
    const entries: Array<[string, unknown]> =
      typeof manifest.bin === "string"
        ? [[name.split("/").at(-1) ?? name, manifest.bin]]
        : manifest.bin &&
            typeof manifest.bin === "object" &&
            !Array.isArray(manifest.bin)
          ? Object.entries(manifest.bin)
          : [];
    if (!entries.length)
      throw new Error(`${name}: published bin declaration is empty`);
    for (const [command, target] of entries) {
      if (typeof target !== "string")
        throw new Error(`${name}: ${command} bin path is invalid`);
      checkTarget(target, `bin.${command}`);
      // npm installs executable shims in the consumer. Merely including a JS
      // file does not prove a published CLI is actually discoverable.
      const shim = path.join(
        binDirectory ?? "",
        `${command}${process.platform === "win32" ? ".cmd" : ""}`,
      );
      if (binDirectory && !fs.existsSync(shim)) {
        throw new Error(`${name}: installed CLI shim is missing: ${command}`);
      }
    }
  }
  if (checked === 0)
    throw new Error(
      `${name}: installed package exposes no public files or CLI`,
    );
}

export function verifyInstalledPackageContents(
  root: string,
  source: Record<string, unknown>,
  inventory: Array<{ path: string; size: number }>,
  hostOnlyNames: ReadonlySet<string>,
  inventoryOnly = false,
): Array<{ path: string; size: number; sha256: string }> {
  const name = String(source.name);
  const installed = JSON.parse(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
  );
  for (const key of [
    "name",
    "version",
    "exports",
    "main",
    "module",
    "types",
    "sideEffects",
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
    "peerDependenciesMeta",
  ]) {
    assert.deepEqual(
      installed[key],
      source[key],
      `${name}: packed ${key} differs from source`,
    );
  }
  for (const group of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
    "devDependencies",
  ]) {
    for (const [dependency, range] of Object.entries(installed[group] ?? {})) {
      assert(
        !hostOnlyNames.has(dependency),
        `${name}: ${group} depends on host-only ${dependency}`,
      );
      assert(
        typeof range === "string" &&
          !/^(?:workspace|file|link|portal|catalog):/.test(range) &&
          !/^(?:[./]|~[\\/]|[A-Za-z]:[\\/])/.test(range),
        `${name}: nonportable ${group}.${dependency}`,
      );
    }
  }
  assert(
    Array.isArray(source.files),
    `${name}: source files allowlist is required`,
  );
  const allowed = [
    "package.json",
    "README.md",
    "LICENSE",
    ...(source.files as string[]),
  ].map((entry) => entry.replace(/^\.\//, "").replace(/\/$/, ""));
  const actual = new Map<string, Buffer>();
  function visit(directory: string): void {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      const relative = path.relative(root, file).split(path.sep).join("/");
      // npm may install version-conflicting transitive dependencies beneath
      // this package. They are installer-owned, not files from this tarball.
      // verifyPackedInventory already forbids node_modules in the tarball;
      // an inventory that claims one still fails the exact-roster check below.
      if (directory === root && entry.name === "node_modules") {
        assert(
          entry.isDirectory() && !entry.isSymbolicLink(),
          `${name}: linked installed dependency tree`,
        );
        continue;
      }
      assert(
        !entry.isSymbolicLink(),
        `${name}: linked installed artifact ${relative}`,
      );
      if (entry.isDirectory()) visit(file);
      else {
        assert(
          entry.isFile(),
          `${name}: non-file installed artifact ${relative}`,
        );
        assert(
          allowed.some(
            (item) => relative === item || relative.startsWith(`${item}/`),
          ),
          `${name}: installed file outside source allowlist: ${relative}`,
        );
        assert(
          !(
            relative.startsWith("dist/") &&
            (/\.(?:test|spec)\.(?:d\.)?[cm]?[jt]sx?(?:\.map)?$/.test(
              relative,
            ) ||
              relative
                .split("/")
                .some((segment) =>
                  ["__tests__", "__mocks__", "coverage"].includes(segment),
                ))
          ),
          `${name}: test-only output in artifact: ${relative}`,
        );
        actual.set(relative, fs.readFileSync(file));
      }
    }
  }
  if (inventoryOnly) {
    for (const item of inventory) {
      const relative = item.path;
      assert(
        relative &&
          !path.isAbsolute(relative) &&
          !relative.includes("\\") &&
          relative
            .split("/")
            .every((part) => part && part !== "." && part !== ".."),
        `unsafe package file: ${relative}`,
      );
      const file = path.join(root, relative);
      assert(
        fs.lstatSync(file).isFile() && fs.realpathSync(file) === file,
        `linked or missing package file: ${relative}`,
      );
      assert(
        allowed.some(
          (value) => relative === value || relative.startsWith(`${value}/`),
        ),
        `${name}: file outside allowlist: ${relative}`,
      );
      assert(
        !(
          relative.startsWith("dist/") &&
          (/\.(?:test|spec)\.(?:d\.)?[cm]?[jt]sx?(?:\.map)?$/.test(relative) ||
            relative
              .split("/")
              .some((segment) =>
                ["__tests__", "__mocks__", "coverage"].includes(segment),
              ))
        ),
        `${name}: test-only output in artifact: ${relative}`,
      );
      actual.set(relative, fs.readFileSync(file));
    }
  } else visit(root);
  assert.deepEqual(
    [...actual.keys()].sort(),
    inventory.map((file) => file.path).sort(),
    `${name}: installed file roster differs from npm inventory`,
  );

  const privatePath =
    /\b(?:docs-internal|zDEV REFS|zNOTES)(?:[\/\\]|\b)|\benterprise[\/\\](?:backend|frontend|plugins|scripts)\b|(?:^|[\/\\])packages[\/\\](?:api-client|auth-client|plugin-devtools)[\/\\]/i;
  const credential =
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|npm_[A-Za-z0-9]{36,})\b/;
  const localPath =
    /(?:^|[\s"'(])(?:\/(?:home|Users)\/[^/\s"']+\/|[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/])/;
  const privateImport = new RegExp(
    `(?:\\bfrom\\s*|\\bimport\\s*(?:\\(\\s*)?|\\brequire\\s*\\(\\s*)["'](?:${[
      ...hostOnlyNames,
    ]
      .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")})(?:["'/])`,
  );
  function scan(text: string, label: string): void {
    // JSON escaping must not hide path separators or credentials in maps/corpora.
    const decoded = text
      .replace(/\\u([0-9a-f]{4})/gi, (_, hex) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
      .replace(/\\\//g, "/")
      .replace(/\\\\/g, "\\");
    assert(
      !privatePath.test(decoded),
      `${name}: private implementation path in ${label}`,
    );
    assert(
      !credential.test(decoded),
      `${name}: credential-like content in ${label}`,
    );
    assert(
      !localPath.test(decoded),
      `${name}: local absolute path in ${label}`,
    );
    if (hostOnlyNames.size) {
      if (/\.d\.[cm]?ts$/.test(label)) {
        // Declaration vocabulary (e.g. the reserved i18n namespace "runtime-shell")
        // is not a package dependency. TypeScript's scanner finds actual module
        // references, including import types, re-exports and reference directives.
        const references = ts.preProcessFile(text, true, true);
        const specifiers = [
          ...references.importedFiles.map((file) => file.fileName),
          ...references.typeReferenceDirectives.map((file) => file.fileName),
          ...references.referencedFiles.map((file) => file.fileName),
          ...(references.ambientExternalModules ?? []),
        ];
        for (const specifier of specifiers) {
          assert(
            ![...hostOnlyNames].some(
              (privateName) =>
                specifier === privateName ||
                specifier.startsWith(`${privateName}/`),
            ),
            `${name}: host-only import in ${label}: ${specifier}`,
          );
        }
      } else {
        assert(
          !privateImport.test(decoded),
          `${name}: host-only import in ${label}`,
        );
      }
    }
  }
  function sourceMap(text: string, label: string): void {
    const map = JSON.parse(text);
    assert(
      map && typeof map === "object" && map.version === 3,
      `${name}: invalid source map ${label}`,
    );
    scan(text, label);
    function inspect(value: typeof map): void {
      assert(
        value && typeof value === "object" && value.version === 3,
        `${name}: invalid nested source map ${label}`,
      );
      for (const key of ["sources", "sourcesContent", "sections"]) {
        assert(
          value[key] === undefined || Array.isArray(value[key]),
          `${name}: invalid source map ${key} in ${label}`,
        );
      }
      for (const sourcePath of [
        value.sourceRoot ?? "",
        ...(value.sources ?? []),
      ]) {
        assert(
          typeof sourcePath === "string" &&
            !/^(?:file:|[A-Za-z]:[\\/]|\/)/i.test(sourcePath),
          `${name}: absolute source map path in ${label}`,
        );
      }
      for (const content of value.sourcesContent ?? []) {
        assert(
          content === null || typeof content === "string",
          `${name}: invalid map source content in ${label}`,
        );
        if (content !== null) scan(content, label);
      }
      for (const section of value.sections ?? []) {
        assert(
          section.map && !section.url,
          `${name}: external source map section in ${label}`,
        );
        inspect(section.map);
      }
    }
    inspect(map);
  }
  return inventory.map((file) => {
    const bytes = actual.get(file.path)!;
    assert.equal(
      bytes.length,
      file.size,
      `${name}: installed size differs for ${file.path}`,
    );
    if (!bytes.includes(0)) {
      const text = bytes.toString("utf8");
      scan(text, file.path);
      if (file.path.endsWith(".map")) sourceMap(text, file.path);
      for (const inline of text.matchAll(
        /sourceMappingURL=data:application\/json(?:;charset=[\w-]+)?;base64,([A-Za-z0-9+/=]+)/g,
      )) {
        sourceMap(
          Buffer.from(inline[1], "base64").toString("utf8"),
          `${file.path} inline source map`,
        );
      }
    }
    return {
      ...file,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
}
