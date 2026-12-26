import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { compilePluginSource } from "./analyze";

vitestTest("compiler — navigation contracts", async () => {
  function compile(source: string) {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "plugmatica-navigation-"),
    );
    try {
      fs.writeFileSync(path.join(dir, "Page.tsx"), source);
      return compilePluginSource(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  const unsafeCases = [
    'window.location.assign("/customers/123");',
    'window.location.replace("/customers");',
    "window.location.reload();",
    'document.location.assign("/customers/123");',
    'location.assign("/customers/123");',
    'location.href = "/customers/123";',
    'window.location.pathname = "/customers/123";',
    'document.location = "/customers/123";',
    'history.pushState({}, "", "/customers/123");',
    'window.history.replaceState({}, "", "/customers");',
  ];

  for (const statement of unsafeCases) {
    const result = compile(`export function run() { ${statement} }`);
    const issue = result.issues.find(
      (candidate) => candidate.code === "unsafe_plugin_navigation",
    );
    assert.ok(issue, `expected unsafe navigation error for: ${statement}`);
    assert.equal(issue?.severity, "error");
    assert.ok(issue?.suggestion?.includes("usePluginNavigation"));
  }

  {
    const result = compile(`
    export function Page() {
      return <a href="/customers/123">Customer</a>;
    }
  `);
    assert.equal(
      result.issues.some((issue) => issue.code === "unsafe_native_navigation"),
      true,
    );
  }

  {
    const result = compile(`
    export function Page() {
      return <form action="/customers"><button type="submit">Submit</button></form>;
    }
  `);
    assert.equal(
      result.issues.some((issue) => issue.code === "unsafe_native_navigation"),
      true,
    );
  }

  {
    const result = compile(`
    export function Page({ href }: { href: string }) {
      return <a href={href}>Dynamic</a>;
    }
  `);
    const issue = result.issues.find(
      (candidate) => candidate.code === "unresolved_native_navigation",
    );
    assert.equal(issue?.severity, "warning");
  }

  {
    const result = compile(`
    import { usePluginNavigation } from "@plugmatica/plugin-sdk";
    export function Page() {
      const navigation = usePluginNavigation();
      void navigation.navigate("/customers/123");
      return null;
    }
  `);
    assert.equal(
      result.issues.some((issue) => issue.code.includes("navigation")),
      false,
    );
  }

  {
    const result = compile(`
    export function Page() {
      return <>
        <a href="https://plugmatica.com">External</a>
        <a href="mailto:hello@example.com">Mail</a>
        <a href="#details">Fragment</a>
        <a href="/exports/report.csv" download>Download</a>
        <a href="/customers/123" target="_blank">New tab</a>
      </>;
    }
  `);
    assert.equal(
      result.issues.some((issue) => issue.code.includes("navigation")),
      false,
    );
  }

  {
    const result = compile(`
    export function run(location: { assign(value: string): void }, history: { pushState(...args: unknown[]): void }) {
      location.assign("/not-browser-location");
      history.pushState({}, "", "/not-browser-history");
    }
  `);
    assert.equal(
      result.issues.some((issue) => issue.code === "unsafe_plugin_navigation"),
      false,
    );
  }

  console.log("plugin navigation compiler tests passed");
});
