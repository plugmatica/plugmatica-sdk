import assert from "node:assert/strict";
import { test } from "vitest";

import {
  managedStorageIdentifier,
  reservedManagedColumnForField,
  validateBackendDescriptor,
} from "../dist/index.js";

test("backend descriptor storage naming and reserved columns", () => {
  assert.equal(managedStorageIdentifier("createdBy"), "created_by");
  assert.equal(managedStorageIdentifier("CreatedBy"), "created_by");
  assert.equal(managedStorageIdentifier("schemaVersion"), "schema_version");
  assert.equal(
    managedStorageIdentifier("externalURLValue"),
    "external_url_value",
  );
  assert.equal(managedStorageIdentifier("uploadedBy"), "uploaded_by");

  for (const [logical, physical] of [
    ["scopeKind", "scope_kind"],
    ["scopeKey", "scope_key"],
    ["pid", "pid"],
    ["revision", "revision"],
    ["schemaVersion", "schema_version"],
    ["createdBy", "created_by"],
    ["updatedBy", "updated_by"],
  ]) {
    assert.equal(reservedManagedColumnForField(logical), physical);
  }

  assert.equal(reservedManagedColumnForField("uploadedBy"), undefined);

  const issues = validateBackendDescriptor({
    entities: [
      {
        key: "document_version",
        fields: [{ name: "id" }, { name: "createdBy" }, { name: "uploadedBy" }],
      },
    ],
    entityAugmentations: [
      {
        key: "customer_metadata",
        fields: [{ name: "schemaVersion" }],
      },
    ],
  });

  assert.deepEqual(
    issues.map((issue) => [issue.field, issue.column]),
    [
      ["createdBy", "created_by"],
      ["schemaVersion", "schema_version"],
    ],
  );

});
