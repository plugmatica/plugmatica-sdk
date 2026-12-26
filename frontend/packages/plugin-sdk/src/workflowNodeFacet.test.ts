import assert from "node:assert/strict";
import { test } from "vitest";
import { workflowNodeFacetAccepts } from "./workflowNodeFacet.ts";

const nodeType = "plugmatica.sftp:action:delete-file";
const available = { catalog: true, editor: true, presentation: true };

test("real Workflow host catalog payload resolves the frontend facet through context.point", () => {
  // The host passes {nodeTypes, locale}, NOT {point, nodeTypes, locale}.
  const hostPayload = { nodeTypes: [nodeType], locale: "en-GB" };
  assert.equal(
    workflowNodeFacetAccepts("catalog", hostPayload, nodeType, available),
    true,
  );
  assert.equal(
    workflowNodeFacetAccepts(
      "catalog",
      { nodeTypes: ["another:action:type"] },
      nodeType,
      available,
    ),
    false,
  );
  assert.equal(
    workflowNodeFacetAccepts(
      "catalog",
      { nodeTypes: "not-an-array" },
      nodeType,
      available,
    ),
    false,
  );
  assert.equal(
    workflowNodeFacetAccepts("catalog", undefined, nodeType, available),
    false,
  );
});

test("real Workflow editor and canvas payloads resolve by their selected context point", () => {
  // The runtime passes {nodeType}; it exposes the selected facet as context.point.
  const hostPayload = { nodeType };
  assert.equal(
    workflowNodeFacetAccepts("editor", hostPayload, nodeType, available),
    true,
  );
  assert.equal(
    workflowNodeFacetAccepts("presentation", hostPayload, nodeType, available),
    true,
  );
  assert.equal(
    workflowNodeFacetAccepts(
      "editor",
      { nodeType: "other:action:type" },
      nodeType,
      available,
    ),
    false,
  );
  assert.equal(
    workflowNodeFacetAccepts(
      "presentation",
      { nodeType: "other:action:type" },
      nodeType,
      available,
    ),
    false,
  );
});

test("a payload cannot select a different extension point than the runtime selected", () => {
  const forged = { point: "editor", nodeType, nodeTypes: [nodeType] };
  assert.equal(
    workflowNodeFacetAccepts("catalog", forged, nodeType, available),
    true,
  );
  assert.equal(
    workflowNodeFacetAccepts("presentation", forged, nodeType, available),
    true,
  );
  assert.equal(
    workflowNodeFacetAccepts("editor", forged, nodeType, available),
    true,
  );
  assert.equal(
    workflowNodeFacetAccepts("unknown", forged, nodeType, available),
    false,
  );
});

test("absent frontend facets remain invisible and never manufacture executable nodes", () => {
  const backendOnly = { catalog: false, editor: false, presentation: false };
  for (const point of ["catalog", "editor", "presentation"]) {
    assert.equal(
      workflowNodeFacetAccepts(
        point,
        {
          nodeType,
          nodeTypes: [nodeType],
        },
        nodeType,
        backendOnly,
      ),
      false,
    );
  }
  const catalogOnly = { catalog: true, editor: false, presentation: false };
  assert.equal(
    workflowNodeFacetAccepts(
      "catalog",
      { nodeTypes: [nodeType] },
      nodeType,
      catalogOnly,
    ),
    true,
  );
  assert.equal(
    workflowNodeFacetAccepts("editor", { nodeType }, nodeType, catalogOnly),
    false,
  );
  assert.equal(
    workflowNodeFacetAccepts(
      "presentation",
      { nodeType },
      nodeType,
      catalogOnly,
    ),
    false,
  );
});
