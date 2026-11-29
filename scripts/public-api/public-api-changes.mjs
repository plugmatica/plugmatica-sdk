// Canonical public API change classification and fingerprinting shared by
// release verification and the review-first approval draft generator.
import crypto from "node:crypto";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function sorted(value) {
  return [...value].sort((a, b) => a.localeCompare(b));
}
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}

function diffMap(before, after, base) {
  const changes = [];
  const names = sorted(
    new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]),
  );
  for (const name of names) {
    const left = before?.[name];
    const right = after?.[name];
    if (!left)
      changes.push({
        ...base,
        symbol: name,
        change: "added",
        breaking: false,
        after: right.fingerprint,
      });
    else if (!right)
      changes.push({
        ...base,
        symbol: name,
        change: "removed",
        breaking: true,
        before: left.fingerprint,
      });
    else if (left.fingerprint !== right.fingerprint)
      changes.push({
        ...base,
        symbol: name,
        change: "signature",
        breaking: true,
        before: left.fingerprint,
        after: right.fingerprint,
      });
  }
  return changes;
}

export function diffSurface(before, after) {
  const changes = [];
  const npmNames = sorted(
    new Set([
      ...Object.keys(before.npm ?? {}),
      ...Object.keys(after.npm ?? {}),
    ]),
  );
  for (const name of npmNames) {
    const left = before.npm?.[name];
    const right = after.npm?.[name];
    if (!left) {
      changes.push({
        ecosystem: "npm",
        artifact: name,
        change: "artifact-added",
        breaking: false,
      });
      continue;
    }
    if (!right) {
      changes.push({
        ecosystem: "npm",
        artifact: name,
        change: "artifact-removed",
        breaking: true,
      });
      continue;
    }
    const entryPoints = sorted(
      new Set([
        ...Object.keys(left.entryPoints ?? {}),
        ...Object.keys(right.entryPoints ?? {}),
      ]),
    );
    for (const entryPoint of entryPoints) {
      const leftEntry = left.entryPoints?.[entryPoint];
      const rightEntry = right.entryPoints?.[entryPoint];
      if (!leftEntry) {
        changes.push({
          ecosystem: "npm",
          artifact: name,
          entryPoint,
          change: "entrypoint-added",
          breaking: false,
        });
        continue;
      }
      if (!rightEntry) {
        changes.push({
          ecosystem: "npm",
          artifact: name,
          entryPoint,
          change: "entrypoint-removed",
          breaking: true,
        });
        continue;
      }
      changes.push(
        ...diffMap(leftEntry.symbols, rightEntry.symbols, {
          ecosystem: "npm",
          artifact: name,
          entryPoint,
        }),
      );
    }
  }

  const crateNames = sorted(
    new Set([
      ...Object.keys(before.crates ?? {}),
      ...Object.keys(after.crates ?? {}),
    ]),
  );
  for (const name of crateNames) {
    const left = before.crates?.[name];
    const right = after.crates?.[name];
    if (!left) {
      changes.push({
        ecosystem: "crates",
        artifact: name,
        change: "artifact-added",
        breaking: false,
      });
      continue;
    }
    if (!right) {
      changes.push({
        ecosystem: "crates",
        artifact: name,
        change: "artifact-removed",
        breaking: true,
      });
      continue;
    }
    changes.push(
      ...diffMap(left.symbols, right.symbols, {
        ecosystem: "crates",
        artifact: name,
      }),
    );
  }
  return changes.sort((a, b) =>
    JSON.stringify(a).localeCompare(JSON.stringify(b)),
  );
}

export function changeFingerprint(changes) {
  return sha256(`${JSON.stringify(canonical(changes))}\n`);
}

export function affectedVersions(changes, current) {
  const result = {};
  for (const change of changes) {
    const key = `${change.ecosystem}:${change.artifact}`;
    if (result[key]) continue;
    const currentRecord =
      change.ecosystem === "npm"
        ? current.npm?.[change.artifact]
        : current.crates?.[change.artifact];
    result[key] = currentRecord?.version ?? "<removed>";
  }
  return canonical(result);
}

export function surfaceFromBaseline(document) {
  return {
    schemaVersion: 2,
    generator: document.generator,
    npm: document.npm ?? {},
    crates: document.crates ?? {},
  };
}
