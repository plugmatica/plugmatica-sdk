import assert from "node:assert/strict";
import { test } from "vitest";
import { assertExternalNavigationUrl } from "./externalNavigation.ts";

test("allows exact public HTTPS OAuth authorization URLs", () => {
  const url =
    "https://accounts.zoho.eu/oauth/v2/auth?state=abc&code_challenge=xyz";
  assert.equal(assertExternalNavigationUrl(url), url);
});

test("rejects unsafe external redirects", () => {
  for (const url of [
    "/settings/connections",
    "javascript:alert(1)",
    "data:text/html,a",
    "http://accounts.zoho.eu",
    "https://user:pw@accounts.zoho.eu/path",
    "https://accounts.zoho.eu:8080/path",
    "https://accounts.zoho.eu/#fragment",
    "https://localhost:5173",
    "https://foo",
    "invalid",
  ]) {
    assert.throws(
      () => assertExternalNavigationUrl(url),
      /External navigation/,
    );
  }
});
