import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  SHARED_I18N_NAMESPACES,
  SHARED_I18N_CATALOG_VERSIONS,
  SHARED_I18N_DEFAULT_LOCALE,
  type MessageDictionary,
} from "@plugmatica/i18n/core";
import { scanPluginI18nSource } from "./scanner";
import type {
  GeneratedI18nCatalog,
  ExtractedMessage,
  GeneratedI18nManifest,
  I18nScanIssue,
  I18nSourceLocation,
  PluginI18nBuildOptions,
} from "./types";
import {
  readMessageDictionary,
  messagePlaceholders,
  validateLocaleDictionary,
  validateSharedReference,
} from "./validate";

/**
 * Scan plugin frontend sources and generate the canonical plugin i18n catalogue/manifest metadata.
 *
 * @param options - Options controlling the operation.
 * @returns Generated i18n catalogue, manifest metadata, and scan diagnostics.
 */
export function generatePluginI18n(options: PluginI18nBuildOptions): {
  manifest: GeneratedI18nManifest;
  catalog: GeneratedI18nCatalog;
  issues: I18nScanIssue[];
} {
  const localesDir = path.resolve(
    options.frontendRoot,
    options.localesDir ?? "i18n",
  );
  const catalogOutput = path.resolve(
    options.frontendRoot,
    options.catalogOutput ?? "i18n/catalog.json",
  );
  const defaultFile = path.join(localesDir, `${options.defaultLocale}.json`);

  if (!fs.existsSync(defaultFile)) {
    throw new Error(`Missing default plugin translation file: ${defaultFile}`);
  }

  const scan =
    options.scanResult ??
    scanPluginI18nSource(
      options.sourceDir,
      options.pluginKey,
      Boolean(options.failOnRawStrings),
    );
  const issues = [...scan.issues];
  const defaultDictionary = readMessageDictionary(defaultFile);

  const localMessages = scan.messages.filter((message) => message.local);
  const sharedMessages = scan.messages.filter((message) => !message.local);

  for (const message of localMessages) {
    if (!(message.key in defaultDictionary)) {
      issues.push({
        severity: "error",
        code: "missing_default_message",
        message: `Local message '${message.key}' is used in source but missing from ${options.defaultLocale}.json.`,
        ...primarySource(message),
      });
    }
  }

  const commonDictionary = readSharedDictionary(
    options.sharedCatalogRoot,
    "common",
    options.sharedDefaultLocale ?? SHARED_I18N_DEFAULT_LOCALE,
  );
  for (const message of localMessages) {
    const defaultMessage = defaultDictionary[message.key];
    const sharedKey =
      defaultMessage && commonDictionary
        ? findCommonDuplicate(message.key, defaultMessage, commonDictionary)
        : null;
    if (sharedKey) {
      issues.push({
        severity: "warning",
        code: "duplicate_shared_message",
        message: `Local translation '${message.key}' duplicates shared translation '$common.${sharedKey}'.`,
        suggestion: `Use t("$common.${sharedKey}") and remove '${message.key}' from the plugin locale catalog.`,
        ...primarySource(message),
      });
    }
  }

  for (const namespace of SHARED_I18N_NAMESPACES) {
    for (const message of sharedMessages.filter(
      (item) => item.namespace === namespace,
    )) {
      if (
        !validateSharedReference(
          namespace,
          message.key,
          options.sharedCatalogRoot,
          options.sharedDefaultLocale ?? SHARED_I18N_DEFAULT_LOCALE,
        )
      ) {
        issues.push({
          severity: "error",
          code: "unknown_shared_message",
          message: `Unknown shared translation '$${namespace}.${message.key}'.`,
          ...primarySource(message),
        });
      }
    }
  }

  const required = new Map(
    (options.requiredNamespaces ?? []).map((item) => [
      item.namespace,
      item.version,
    ]),
  );

  for (const message of sharedMessages) {
    if (SHARED_I18N_NAMESPACES.includes(message.namespace as never)) {
      const namespace =
        message.namespace as keyof typeof SHARED_I18N_CATALOG_VERSIONS;
      required.set(namespace, `^${SHARED_I18N_CATALOG_VERSIONS[namespace]}`);
    }
  }
  for (const message of sharedMessages) {
    if (SHARED_I18N_NAMESPACES.includes(message.namespace as never)) continue;
    if (!required.has(message.namespace)) {
      issues.push({
        severity: "error",
        code: "undeclared_i18n_dependency",
        message: `Translation '${message.namespace}:${message.key}' requires an i18n dependency on '${message.namespace}'.`,
        ...primarySource(message),
      });
    }
  }

  const localeFiles = fs
    .readdirSync(localesDir)
    .filter((name) => name.endsWith(".json") && name !== "catalog.json")
    .sort();

  const resources: GeneratedI18nManifest["resources"] = [];
  for (const name of localeFiles) {
    const locale = name.slice(0, -5);
    const file = path.join(localesDir, name);
    const dictionary = readMessageDictionary(file);
    issues.push(
      ...validateLocaleDictionary({
        locale,
        dictionary,
        defaultDictionary,
        file: path.relative(options.frontendRoot, file),
      }),
    );
    resources.push({
      locale,
      path: toPackagePath(options.frontendRoot, file),
      checksum: sha256(fs.readFileSync(file)),
    });
  }

  const catalog: GeneratedI18nCatalog = {
    namespace: options.pluginKey,
    defaultLocale: options.defaultLocale,
    messages: Object.fromEntries(
      localMessages.map((message) => [
        message.key,
        {
          defaultMessage: defaultDictionary[message.key] ?? "",
          placeholders: safeMessagePlaceholders(
            defaultDictionary[message.key] ?? "",
          ),
          sources: message.sources,
        },
      ]),
    ),
    sharedReferences: Object.fromEntries(
      Array.from(new Set(sharedMessages.map((message) => message.namespace)))
        .sort()
        .map((namespace) => [
          namespace,
          sharedMessages
            .filter((message) => message.namespace === namespace)
            .map((message) => message.key)
            .sort(),
        ]),
    ),
  };

  fs.mkdirSync(path.dirname(catalogOutput), { recursive: true });
  fs.writeFileSync(catalogOutput, `${JSON.stringify(catalog, null, 2)}\n`);
  const catalogChecksum = sha256(fs.readFileSync(catalogOutput));

  return {
    manifest: {
      namespace: options.pluginKey,
      defaultLocale: options.defaultLocale,
      catalog: toPackagePath(options.frontendRoot, catalogOutput),
      catalogChecksum,
      resources,
      requires: Array.from(required, ([namespace, version]) => ({
        namespace,
        version,
      })).sort((a, b) => a.namespace.localeCompare(b.namespace)),
    },
    catalog,
    issues,
  };
}

/**
 * Merge compiler-generated i18n metadata into a plugin source manifest projection.
 *
 * @param sourceManifest - Authored plugin source manifest.
 * @param i18n - Compiler-generated i18n manifest metadata.
 * @returns Manifest projection containing compiler-generated i18n metadata.
 */
export function mergeGeneratedI18nIntoManifest<
  T extends Record<string, unknown>,
>(
  sourceManifest: T,
  i18n: GeneratedI18nManifest,
): T & { i18n: GeneratedI18nManifest } {
  return { ...sourceManifest, i18n };
}

function readSharedDictionary(
  root: string,
  namespace: string,
  locale: string,
): MessageDictionary | null {
  const file = path.join(root, namespace, `${locale}.json`);
  return fs.existsSync(file) ? readMessageDictionary(file) : null;
}

function findCommonDuplicate(
  localKey: string,
  message: string,
  common: MessageDictionary,
): string | null {
  const reusablePrefixes = [
    "actions.",
    "status.",
    "fields.",
    "labels.",
    "summary.",
    "states.",
    "table.",
    "pagination.",
  ] as const;

  if (
    reusablePrefixes.some((prefix) => localKey.startsWith(prefix)) &&
    common[localKey] === message
  ) {
    return localKey;
  }

  // Older plugins often used `common.cancel`, `common.save`, etc. Prefer the
  // semantic shared key rather than preserving another local pseudo-common bag.
  const leaf = localKey.includes(".")
    ? localKey.slice(localKey.lastIndexOf(".") + 1)
    : localKey;
  const semanticCandidates = [
    `actions.${leaf}`,
    `status.${leaf}`,
    `fields.${leaf}`,
    `labels.${leaf}`,
    `summary.${leaf}`,
    `states.${leaf}`,
  ];
  for (const candidate of semanticCandidates) {
    if (common[candidate] === message) return candidate;
  }

  // Exact English equality is only a suggestion source inside explicitly
  // reusable common categories. Domain sentences are never auto-promoted.
  const matches = Object.entries(common)
    .filter(
      ([key, value]) =>
        value === message &&
        reusablePrefixes.some((prefix) => key.startsWith(prefix)),
    )
    .map(([key]) => key)
    .sort();
  return matches.length === 1 ? matches[0] : null;
}

function primarySource(message: ExtractedMessage): Partial<I18nSourceLocation> {
  return message.sources[0] ?? {};
}

function safeMessagePlaceholders(message: string): string[] {
  try {
    return messagePlaceholders(message);
  } catch {
    // validateLocaleDictionary already reports the ICU parse failure with a
    // source file. Keep generation deterministic so callers receive the full
    // issue list instead of an unrelated parser exception.
    return [];
  }
}

function sha256(value: Buffer): string {
  return `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
}

function toPackagePath(frontendRoot: string, file: string): string {
  return path.posix.join(
    "frontend",
    path.relative(frontendRoot, file).split(path.sep).join("/"),
  );
}
