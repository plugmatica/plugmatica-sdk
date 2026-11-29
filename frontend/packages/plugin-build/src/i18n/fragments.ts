import fs from "node:fs";
import path from "node:path";

import type { MessageDictionary } from "@plugmatica/i18n/core";

export type LocaleFragmentSource = {
  locale: string;
  files: string[];
  dictionary: MessageDictionary;
};

/**
 * Canonical authoring root for split plugin locale dictionaries.
 *
 * Runtime packages still expose frontend/i18n/<locale>.json. The i18n-src tree
 * exists only to keep large authoring catalogues manageable.
 */
export function localeFragmentsRoot(frontendRoot: string): string {
  return path.resolve(frontendRoot, "i18n-src");
}

/** Return true when a plugin uses split locale authoring. */
export function hasLocaleFragments(frontendRoot: string): boolean {
  const root = localeFragmentsRoot(frontendRoot);
  return fs.existsSync(root) && fs.statSync(root).isDirectory();
}

/**
 * Read and merge all flat JSON fragments for one locale.
 * Duplicate keys are rejected so there is still exactly one authoring owner
 * for every translation key.
 */
export function readLocaleFragments(
  frontendRoot: string,
  locale: string,
): LocaleFragmentSource | null {
  const localeRoot = path.join(localeFragmentsRoot(frontendRoot), locale);
  if (!fs.existsSync(localeRoot) || !fs.statSync(localeRoot).isDirectory()) {
    return null;
  }

  const files = walkJson(localeRoot).sort();
  if (files.length === 0) return null;

  const dictionary: MessageDictionary = {};
  const ownerByKey = new Map<string, string>();

  for (const file of files) {
    const fragment = readFlatDictionary(file);
    for (const [key, value] of Object.entries(fragment)) {
      const existingOwner = ownerByKey.get(key);
      if (existingOwner) {
        throw new Error(
          `Duplicate i18n key '${key}' in locale '${locale}': ` +
            `${relative(frontendRoot, existingOwner)} and ${relative(frontendRoot, file)}.`,
        );
      }
      ownerByKey.set(key, file);
      dictionary[key] = value;
    }
  }

  return { locale, files, dictionary };
}

/**
 * Materialise split locale fragments into the existing flat runtime resource
 * directory. This deliberately keeps the runtime/package contract unchanged.
 */
export function materializeLocaleFragments({
  frontendRoot,
  localesDir,
}: {
  frontendRoot: string;
  localesDir: string;
}): string[] {
  const sourceRoot = localeFragmentsRoot(frontendRoot);
  if (!fs.existsSync(sourceRoot) || !fs.statSync(sourceRoot).isDirectory()) {
    return [];
  }

  const outputs: string[] = [];
  for (const entry of fs.readdirSync(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const merged = readLocaleFragments(frontendRoot, entry.name);
    if (!merged) continue;

    const output = path.join(localesDir, `${entry.name}.json`);
    const content = `${JSON.stringify(sortDictionary(merged.dictionary), null, 2)}\n`;
    fs.mkdirSync(path.dirname(output), { recursive: true });
    if (!fs.existsSync(output) || fs.readFileSync(output, "utf8") !== content) {
      fs.writeFileSync(output, content);
    }
    outputs.push(output);
  }

  return outputs;
}

/**
 * Update split authoring fragments after the safe i18n fixer adds messages.
 * Existing keys stay in their current fragment; new keys go into _generated.json.
 */
export function writeLocaleFragments(
  frontendRoot: string,
  locale: string,
  nextDictionary: MessageDictionary,
): void {
  const current = readLocaleFragments(frontendRoot, locale);
  if (!current) {
    throw new Error(
      `Cannot update split i18n catalogue: frontend/i18n-src/${locale} has no JSON fragments.`,
    );
  }

  const localeRoot = path.join(localeFragmentsRoot(frontendRoot), locale);
  const ownerByKey = new Map<string, string>();
  const fragmentDictionaries = new Map<string, MessageDictionary>();

  for (const file of current.files) {
    const dictionary = readFlatDictionary(file);
    fragmentDictionaries.set(file, dictionary);
    for (const key of Object.keys(dictionary)) ownerByKey.set(key, file);
  }

  const generatedFile = path.join(localeRoot, "_generated.json");
  const generated = fragmentDictionaries.get(generatedFile) ?? {};
  fragmentDictionaries.set(generatedFile, generated);

  for (const [key, value] of Object.entries(nextDictionary)) {
    const owner = ownerByKey.get(key) ?? generatedFile;
    const dictionary = fragmentDictionaries.get(owner) ?? {};
    dictionary[key] = value;
    fragmentDictionaries.set(owner, dictionary);
  }

  // The fixer only adds messages today, but keeping removals deterministic makes
  // this helper safe if that changes later.
  for (const [file, dictionary] of fragmentDictionaries) {
    for (const key of Object.keys(dictionary)) {
      if (!(key in nextDictionary)) delete dictionary[key];
    }
    if (Object.keys(dictionary).length === 0) {
      if (file === generatedFile && fs.existsSync(file)) fs.rmSync(file);
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `${JSON.stringify(sortDictionary(dictionary), null, 2)}\n`,
    );
  }
}

function readFlatDictionary(file: string): MessageDictionary {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Expected ${file} to contain a flat JSON object.`);
  }

  const result: MessageDictionary = {};
  for (const [key, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (typeof value !== "string") {
      throw new Error(
        `Expected translation '${key}' in ${file} to be a string; nested/object locale values are not supported.`,
      );
    }
    result[key] = value;
  }
  return result;
}

function walkJson(root: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...walkJson(absolute));
    else if (entry.isFile() && entry.name.endsWith(".json"))
      files.push(absolute);
  }
  return files;
}

function sortDictionary(value: MessageDictionary): MessageDictionary {
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function relative(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}
