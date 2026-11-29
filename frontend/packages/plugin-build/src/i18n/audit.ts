import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type { MessageDictionary } from "@plugmatica/i18n/core";

import { materializeLocaleFragments } from "./fragments";
import { scanPluginI18nSource } from "./scanner";
import type { I18nScanIssue } from "./types";
import { readMessageDictionary } from "./validate";

export type I18nAuditDuplicateGroup = {
  message: string;
  keys: string[];
};

export type I18nAuditVariantGroup = {
  normalized: string;
  entries: Array<{ key: string; message: string }>;
};

export type I18nAuditSharedCandidate = {
  localKey: string;
  sharedKey: string;
  message: string;
};

export type PluginI18nAuditResult = {
  pluginKey: string;
  defaultLocale: string;
  catalogPath: string;
  stats: {
    catalogKeys: number;
    usedLocalKeys: number;
    usedSharedKeys: number;
    unusedKeys: number;
    exactDuplicateGroups: number;
    exactDuplicateExtraKeys: number;
    variantGroups: number;
    sharedCandidates: number;
  };
  unusedKeys: string[];
  duplicateGroups: I18nAuditDuplicateGroup[];
  variantGroups: I18nAuditVariantGroup[];
  sharedCandidates: I18nAuditSharedCandidate[];
  scanIssues: I18nScanIssue[];
};

/**
 * Audit one plugin's default locale without changing semantic runtime behavior.
 * This is intentionally advisory: it finds housekeeping opportunities that are
 * too noisy/subjective to make normal plugin builds fail.
 */
export function auditPluginI18n({
  pluginKey,
  sourceDir,
  frontendRoot,
  defaultLocale = "en-GB",
  localesDir: localesDirOption = "i18n",
}: {
  pluginKey: string;
  sourceDir: string;
  frontendRoot: string;
  defaultLocale?: string;
  localesDir?: string;
}): PluginI18nAuditResult {
  const resolvedFrontendRoot = path.resolve(frontendRoot);
  const localesDir = path.resolve(resolvedFrontendRoot, localesDirOption);
  materializeLocaleFragments({
    frontendRoot: resolvedFrontendRoot,
    localesDir,
  });

  const catalogPath = path.join(localesDir, `${defaultLocale}.json`);
  if (!fs.existsSync(catalogPath)) {
    throw new Error(`Missing default plugin translation file: ${catalogPath}`);
  }

  const dictionary = readMessageDictionary(catalogPath);
  const scan = scanPluginI18nSource(sourceDir, pluginKey, false);
  const localMessages = scan.messages.filter((message) => message.local);
  const sharedMessages = scan.messages.filter((message) => !message.local);
  const usedLocal = new Set(localMessages.map((message) => message.key));

  const unusedKeys = Object.keys(dictionary)
    .filter((key) => !usedLocal.has(key))
    .sort();
  const duplicateGroups = exactDuplicateGroups(dictionary);
  const variantGroups = copyVariantGroups(dictionary);
  const sharedCandidates = findSharedCandidates(
    dictionary,
    usedLocal,
    readCommonDictionary(defaultLocale),
  );

  return {
    pluginKey,
    defaultLocale,
    catalogPath,
    stats: {
      catalogKeys: Object.keys(dictionary).length,
      usedLocalKeys: usedLocal.size,
      usedSharedKeys: new Set(
        sharedMessages.map((message) => `${message.namespace}:${message.key}`),
      ).size,
      unusedKeys: unusedKeys.length,
      exactDuplicateGroups: duplicateGroups.length,
      exactDuplicateExtraKeys: duplicateGroups.reduce(
        (total, group) => total + group.keys.length - 1,
        0,
      ),
      variantGroups: variantGroups.length,
      sharedCandidates: sharedCandidates.length,
    },
    unusedKeys,
    duplicateGroups,
    variantGroups,
    sharedCandidates,
    scanIssues: scan.issues,
  };
}

/** Format an advisory i18n audit for terminal use. */
export function formatPluginI18nAudit(result: PluginI18nAuditResult): string {
  const { stats } = result;
  const lines = [
    `i18n doctor: ${result.pluginKey} (${result.defaultLocale})`,
    `  catalogue: ${stats.catalogKeys} key(s)`,
    `  used local: ${stats.usedLocalKeys}`,
    `  used shared: ${stats.usedSharedKeys}`,
    `  unused: ${stats.unusedKeys}`,
    `  exact duplicate groups: ${stats.exactDuplicateGroups} (${stats.exactDuplicateExtraKeys} extra key(s))`,
    `  copy variant groups: ${stats.variantGroups}`,
    `  shared candidates: ${stats.sharedCandidates}`,
  ];

  if (result.sharedCandidates.length > 0) {
    lines.push("", "Shared vocabulary candidates:");
    for (const item of result.sharedCandidates) {
      lines.push(
        `  - ${item.localKey} -> $common.${item.sharedKey} (${JSON.stringify(item.message)})`,
      );
    }
  }

  if (result.duplicateGroups.length > 0) {
    lines.push("", "Exact duplicate local copy:");
    for (const group of result.duplicateGroups) {
      lines.push(
        `  - ${JSON.stringify(group.message)}: ${group.keys.join(", ")}`,
      );
    }
  }

  if (result.variantGroups.length > 0) {
    lines.push("", "Case/punctuation variants:");
    for (const group of result.variantGroups) {
      lines.push(
        `  - ${group.entries.map((entry) => `${entry.key}=${JSON.stringify(entry.message)}`).join("; ")}`,
      );
    }
  }

  if (result.unusedKeys.length > 0) {
    lines.push("", "Unused default-locale keys:");
    for (const key of result.unusedKeys) lines.push(`  - ${key}`);
  }

  const errors = result.scanIssues.filter(
    (issue) => issue.severity === "error",
  );
  if (errors.length > 0) {
    lines.push("", `Source scanner errors: ${errors.length}`);
    for (const issue of errors) {
      lines.push(
        `  - ${issue.file ?? "<source>"}${issue.line ? `:${issue.line}` : ""} ${issue.code}: ${issue.message}`,
      );
    }
  }

  return lines.join("\n");
}

function exactDuplicateGroups(
  dictionary: MessageDictionary,
): I18nAuditDuplicateGroup[] {
  const byMessage = new Map<string, string[]>();
  for (const [key, message] of Object.entries(dictionary)) {
    const keys = byMessage.get(message) ?? [];
    keys.push(key);
    byMessage.set(message, keys);
  }

  return Array.from(byMessage, ([message, keys]) => ({
    message,
    keys: keys.sort(),
  }))
    .filter((group) => group.keys.length > 1)
    .sort(
      (left, right) =>
        right.keys.length - left.keys.length ||
        left.message.localeCompare(right.message),
    );
}

function copyVariantGroups(
  dictionary: MessageDictionary,
): I18nAuditVariantGroup[] {
  const groups = new Map<string, Array<{ key: string; message: string }>>();

  for (const [key, message] of Object.entries(dictionary)) {
    const normalized = normalizeCopy(message);
    if (!normalized) continue;
    const entries = groups.get(normalized) ?? [];
    entries.push({ key, message });
    groups.set(normalized, entries);
  }

  return Array.from(groups, ([normalized, entries]) => ({
    normalized,
    entries,
  }))
    .filter((group) => {
      if (group.entries.length < 2) return false;
      return new Set(group.entries.map((entry) => entry.message)).size > 1;
    })
    .map((group) => ({
      ...group,
      entries: group.entries.sort((left, right) =>
        left.key.localeCompare(right.key),
      ),
    }))
    .sort((left, right) => left.normalized.localeCompare(right.normalized));
}

function normalizeCopy(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/…/g, "...")
    .trim()
    .toLocaleLowerCase("en-GB")
    .replace(/[.!?:;,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function findSharedCandidates(
  dictionary: MessageDictionary,
  usedLocal: ReadonlySet<string>,
  common: MessageDictionary,
): I18nAuditSharedCandidate[] {
  const prefixes = [
    "actions.",
    "status.",
    "fields.",
    "labels.",
    "summary.",
    "states.",
    "table.",
    "pagination.",
  ];
  const byMessage = new Map<string, string[]>();
  for (const [key, message] of Object.entries(common)) {
    if (!prefixes.some((prefix) => key.startsWith(prefix))) continue;
    const keys = byMessage.get(message) ?? [];
    keys.push(key);
    byMessage.set(message, keys);
  }

  const result: I18nAuditSharedCandidate[] = [];
  for (const localKey of Array.from(usedLocal).sort()) {
    const message = dictionary[localKey];
    if (message === undefined) continue;
    const matches = byMessage.get(message) ?? [];
    if (matches.length !== 1) continue;
    const sharedKey = matches[0]!;
    if (localKey === sharedKey) continue;
    result.push({ localKey, sharedKey, message });
  }
  return result;
}

function readCommonDictionary(locale: string): MessageDictionary {
  const require = createRequire(import.meta.url);
  let file: string;
  try {
    file = require.resolve(`@plugmatica/i18n/catalogs/common/${locale}.json`);
  } catch {
    file = require.resolve("@plugmatica/i18n/catalogs/common/en-GB.json");
  }
  return readMessageDictionary(file);
}
