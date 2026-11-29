/**
 * Minimal, dependency-free Cargo.toml helpers for release tooling.
 *
 * These helpers intentionally parse only the simple scalar fields Plugmatica
 * owns in a crate's [package] table. They do not attempt to be a general TOML
 * parser. Release tooling must never find package identity by scanning the
 * whole manifest because dependency tables also contain name/version keys.
 */

export function cargoSection(text, sectionName) {
  const lines = String(text).split(/\r?\n/);
  const wanted = `[${sectionName}]`;
  let inside = false;
  const body = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inside) {
      if (trimmed === wanted) inside = true;
      continue;
    }
    if (/^\[.+\]$/.test(trimmed)) break;
    body.push(line);
  }
  return inside ? body.join("\n") : "";
}

export function cargoStringField(text, sectionName, key) {
  const section = cargoSection(text, sectionName);
  const escaped = escapeRegExp(key);
  const match = section.match(
    new RegExp(`^\\s*${escaped}\\s*=\\s*([\"'])(.*?)\\1\\s*(?:#.*)?$`, "m"),
  );
  return match?.[2] ?? null;
}

export function cargoBooleanField(text, sectionName, key) {
  const section = cargoSection(text, sectionName);
  const escaped = escapeRegExp(key);
  const match = section.match(
    new RegExp(`^\\s*${escaped}\\s*=\\s*(true|false)\\s*(?:#.*)?$`, "m"),
  );
  return match ? match[1] === "true" : null;
}

export function parseCargoPackage(text) {
  const result = {};
  for (const key of [
    "name",
    "version",
    "description",
    "license",
    "repository",
    "homepage",
    "readme",
    "documentation",
    "rust-version",
  ]) {
    const value = cargoStringField(text, "package", key);
    if (value !== null) result[key] = value;
  }
  const publish = cargoBooleanField(text, "package", "publish");
  if (publish !== null) result.publish = String(publish);
  return result;
}

export function cargoPackageVersion(text) {
  return cargoStringField(text, "package", "version");
}

/** Cargo registry-index path for a crate, using the lowercase crates.io layout. */
export function cratesIoSparseIndexPath(crateName) {
  const name = String(crateName).trim().toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(name))
    throw new Error(`invalid crate name '${crateName}'`);
  if (name.length === 1) return `1/${name}`;
  if (name.length === 2) return `2/${name}`;
  if (name.length === 3) return `3/${name[0]}/${name}`;
  return `${name.slice(0, 2)}/${name.slice(2, 4)}/${name}`;
}

export function cratesIoSparseIndexUrl(crateName) {
  return `https://index.crates.io/${cratesIoSparseIndexPath(crateName)}`;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
