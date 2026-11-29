import { describe, expect, it } from "vitest";
import {
  currentExtensionContractFixture,
  expectCompatibilityReport,
  expectCurrentExtensionContract,
  explicitBaselineFixture,
  installedBaselineFixture,
  noBaselineFixture,
  registryBaselineFixture,
  repositoryBaselineFixture,
} from "./index";

describe("contract/baseline test helpers", () => {
  it("supports every durable baseline provenance", () => {
    const contract = currentExtensionContractFixture();
    expect(repositoryBaselineFixture(contract).provenance.kind).toBe(
      "repository",
    );
    expect(registryBaselineFixture(contract).provenance.kind).toBe("registry");
    expect(installedBaselineFixture(contract).provenance.kind).toBe(
      "installed",
    );
    expect(explicitBaselineFixture(contract).provenance.kind).toBe("explicit");
    expect(noBaselineFixture()).toBeNull();
    expect(() =>
      expectCurrentExtensionContract(
        contract,
        currentExtensionContractFixture(),
      ),
    ).not.toThrow();
  });

  it("asserts compatibility shape and provenance", () => {
    const report = {
      status: "breaking" as const,
      breaking: true,
      baseline: repositoryBaselineFixture(currentExtensionContractFixture())
        .provenance,
      added: [{ identity: "customer.detail.tabs.related" }],
      removed: [{ identity: "customer.detail.form.save" }],
      changed: [],
      preserved: [],
    };
    expect(() =>
      expectCompatibilityReport(report, {
        status: "breaking",
        baselineKind: "repository",
        added: ["customer.detail.tabs.related"],
        removed: ["customer.detail.form.save"],
      }),
    ).not.toThrow();
  });
});
