import type { CurrentExtensionContract } from "@plugmatica/core-sdk";

/** Identifies where a compatibility baseline fixture is intended to have originated. */
export type TestBaselineKind =
  "repository" | "registry" | "installed" | "explicit";

/**
 * Minimal compatibility baseline used by plugin tests without invoking the build tool's
 * real repository, registry, or installation baseline providers.
 */
export type TestBaseline = Readonly<{
  pluginId: string;
  pluginVersion?: string;
  contract: CurrentExtensionContract;
  provenance: Readonly<{
    kind: TestBaselineKind;
    description: string;
    reference?: string;
    pluginVersion?: string;
  }>;
}>;

/**
 * Stable compatibility-report shape used by assertions and fixture-driven tests.
 */
export type TestCompatibilityReport = Readonly<{
  status: "no-baseline" | "compatible" | "breaking";
  breaking: boolean;
  baseline: TestBaseline["provenance"] | null;
  added: readonly { identity: string }[];
  removed: readonly { identity: string }[];
  changed: readonly { identity: string }[];
  preserved: readonly { identity: string }[];
}>;

/**
 * Creates a deterministic compatibility baseline fixture for compiler/build tests.
 *
 * @param kind - Provenance kind to record on the fixture.
 * @param contract - Extension contract represented by the baseline.
 * @param options - Optional plugin identity, version, and provenance reference overrides.
 * @returns A test baseline carrying the supplied contract and deterministic provenance metadata.
 */
export function baselineFixture(
  kind: TestBaselineKind,
  contract: CurrentExtensionContract,
  options: {
    pluginId?: string;
    pluginVersion?: string;
    reference?: string;
  } = {},
): TestBaseline {
  const pluginId = options.pluginId ?? "plugmatica.test";
  return {
    pluginId,
    pluginVersion: options.pluginVersion,
    contract,
    provenance: {
      kind,
      description: `${kind} test baseline for ${pluginId}`,
      reference: options.reference,
      pluginVersion: options.pluginVersion,
    },
  };
}

/**
 * Creates a repository-provenance compatibility baseline fixture.
 *
 * @param contract - Extension contract represented by the baseline.
 * @param options - Optional baseline identity/version/reference overrides.
 * @returns A repository baseline fixture.
 */
export const repositoryBaselineFixture = (
  contract: CurrentExtensionContract,
  options?: Parameters<typeof baselineFixture>[2],
) => baselineFixture("repository", contract, options);

/**
 * Creates a registry-provenance compatibility baseline fixture.
 *
 * @param contract - Extension contract represented by the baseline.
 * @param options - Optional baseline identity/version/reference overrides.
 * @returns A registry baseline fixture.
 */
export const registryBaselineFixture = (
  contract: CurrentExtensionContract,
  options?: Parameters<typeof baselineFixture>[2],
) => baselineFixture("registry", contract, options);

/**
 * Creates an installed-plugin compatibility baseline fixture.
 *
 * @param contract - Extension contract represented by the baseline.
 * @param options - Optional baseline identity/version/reference overrides.
 * @returns An installed-plugin baseline fixture.
 */
export const installedBaselineFixture = (
  contract: CurrentExtensionContract,
  options?: Parameters<typeof baselineFixture>[2],
) => baselineFixture("installed", contract, options);

/**
 * Creates an explicitly supplied compatibility baseline fixture.
 *
 * @param contract - Extension contract represented by the baseline.
 * @param options - Optional baseline identity/version/reference overrides.
 * @returns An explicit baseline fixture.
 */
export const explicitBaselineFixture = (
  contract: CurrentExtensionContract,
  options?: Parameters<typeof baselineFixture>[2],
) => baselineFixture("explicit", contract, options);

/**
 * Creates the no-baseline value used to exercise first-release compatibility paths.
 *
 * @returns `null`, representing the absence of a compatibility baseline.
 */
export const noBaselineFixture = () => null;

/**
 * Asserts that two current extension-contract snapshots are structurally identical.
 *
 * @param actual - Contract produced by the code under test.
 * @param expected - Contract the test expects.
 */
export function expectCurrentExtensionContract(
  actual: CurrentExtensionContract,
  expected: CurrentExtensionContract,
): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right)
    throw new Error(
      `Current Extension Contract mismatch.\nExpected: ${right}\nActual:   ${left}`,
    );
}

/**
 * Asserts the important compatibility-report fields while allowing tests to specify
 * only the portions relevant to the scenario.
 *
 * @param report - Compatibility report produced by the code under test.
 * @param expected - Expected status, baseline provenance, and/or changed identities.
 */
export function expectCompatibilityReport(
  report: TestCompatibilityReport,
  expected: Partial<{
    status: TestCompatibilityReport["status"];
    baselineKind: TestBaselineKind | null;
    added: readonly string[];
    removed: readonly string[];
    changed: readonly string[];
    preserved: readonly string[];
  }>,
): void {
  if (expected.status && report.status !== expected.status)
    throw new Error(
      `Expected compatibility status '${expected.status}', got '${report.status}'.`,
    );
  if (
    "baselineKind" in expected &&
    (report.baseline?.kind ?? null) !== expected.baselineKind
  )
    throw new Error(
      `Expected baseline '${String(expected.baselineKind)}', got '${String(report.baseline?.kind ?? null)}'.`,
    );
  for (const key of ["added", "removed", "changed", "preserved"] as const) {
    if (!expected[key]) continue;
    const actual = report[key].map((item) => item.identity).sort();
    const wanted = [...expected[key]!].sort();
    if (JSON.stringify(actual) !== JSON.stringify(wanted))
      throw new Error(`Compatibility ${key} mismatch.`);
  }
}
