import fs from "node:fs";
import path from "node:path";
import { parse, TYPE } from "@formatjs/icu-messageformat-parser";
import type { MessageDictionary } from "@plugmatica/i18n/core";
import type { I18nScanIssue } from "./types";

/**
 * Read and validate a locale message dictionary JSON file.
 *
 * @param file - Path to the JSON file.
 * @returns Validated locale message dictionary.
 */
export function readMessageDictionary(file: string): MessageDictionary {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Expected translation dictionary object in ${file}.`);
  }

  const result: MessageDictionary = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== "string") {
      throw new Error(`Translation '${key}' in ${file} must be a string.`);
    }
    result[key] = value;
  }
  return result;
}

/**
 * Validate a locale dictionary against the default dictionary and ICU placeholder contract.
 *
 * @param {
  locale,
  dictionary,
  defaultDictionary,
  file,
} - Options supplied to validateLocaleDictionary.
 * @returns Locale validation issues; empty when the dictionary is compatible.
 */
export function validateLocaleDictionary({
  locale,
  dictionary,
  defaultDictionary,
  file,
}: {
  locale: string;
  dictionary: MessageDictionary;
  defaultDictionary: MessageDictionary;
  file: string;
}): I18nScanIssue[] {
  const issues: I18nScanIssue[] = [];

  for (const [key, message] of Object.entries(dictionary)) {
    try {
      parse(message, { captureLocation: false });
    } catch (error) {
      issues.push({
        severity: "error",
        code: "invalid_icu_message",
        message: `${locale}:${key} contains invalid ICU syntax: ${String(error)}`,
        file,
      });
      continue;
    }

    const source = defaultDictionary[key];
    if (!source) {
      issues.push({
        severity: "warning",
        code: "obsolete_translation",
        message: `${locale}:${key} does not exist in the default locale.`,
        file,
      });
      continue;
    }

    const expected = messagePlaceholders(source);
    const actual = messagePlaceholders(message);
    if (expected.join("|") !== actual.join("|")) {
      issues.push({
        severity: "error",
        code: "placeholder_mismatch",
        message: `${locale}:${key} placeholders [${actual.join(", ")}] do not match default [${expected.join(", ")}].`,
        file,
      });
    }
  }

  for (const key of Object.keys(defaultDictionary)) {
    if (!(key in dictionary)) {
      issues.push({
        severity: "warning",
        code: "missing_translation",
        message: `${locale}:${key} is not translated.`,
        file,
      });
    }
  }

  return issues;
}

/**
 * Check whether a shared localization namespace contains a referenced key.
 *
 * @param namespace - Shared localization namespace.
 * @param key - Localization message key.
 * @param sharedCatalogRoot - Root directory containing shared localization catalogues.
 * @param defaultLocale - Default locale used when resolving shared catalogues.
 * @returns True when the shared default catalogue contains the key.
 */
export function validateSharedReference(
  namespace: string,
  key: string,
  sharedCatalogRoot: string,
  defaultLocale: string,
): boolean {
  const file = path.join(sharedCatalogRoot, namespace, `${defaultLocale}.json`);
  if (!fs.existsSync(file)) return false;
  return key in readMessageDictionary(file);
}

const ICU_ARGUMENT_TYPES = new Set<number>([
  TYPE.argument,
  TYPE.number,
  TYPE.date,
  TYPE.time,
  TYPE.select,
  TYPE.plural,
]);

/**
 * Extract ICU placeholder names from a message string.
 *
 * @param message - ICU message text to inspect.
 * @returns Sorted unique ICU placeholder names.
 */
export function messagePlaceholders(message: string): string[] {
  const ast = parse(message, { captureLocation: false }) as unknown;
  const values = new Set<string>();

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }

    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const type = record.type;

    if (
      typeof type === "number" &&
      ICU_ARGUMENT_TYPES.has(type) &&
      typeof record.value === "string"
    ) {
      values.add(record.value);
    }

    for (const child of Object.values(record)) visit(child);
  };

  visit(ast);
  return Array.from(values).sort();
}
