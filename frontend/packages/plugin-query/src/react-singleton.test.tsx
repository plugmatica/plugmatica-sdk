// @vitest-environment jsdom
import { createRequire } from "node:module";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { createRoot as importedCreateRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";

const nativeRequire = createRequire(import.meta.url);
// Testing Library may be installed under a different pnpm virtual store from
// the package-local react-dom. Its CJS renderer controls the hook dispatcher.
const testingLibraryRequire = createRequire(
  nativeRequire.resolve("@testing-library/react"),
);
const rendererRequire = createRequire(
  testingLibraryRequire.resolve("react-dom/client"),
);
const testingLibraryClient = testingLibraryRequire(
  "react-dom/client",
) as typeof import("react-dom/client");

function HookProbe() {
  const [count, setCount] = React.useState(0);
  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      Count: {count}
    </button>
  );
}

describe("React renderer identity in the pnpm workspace", () => {
  it("imports the exact DOM client that Testing Library uses", () => {
    // A package-local native require can point to oss/node_modules while RTL's
    // native require points to root/node_modules. Compare with RTL, not OSS.
    expect(importedCreateRoot).toBe(testingLibraryClient.createRoot);
  });

  it("aligns the React import with Testing Library's real hook dispatcher", () => {
    const rendererReact = rendererRequire("react") as typeof React;
    expect(React.useState).toBe(rendererReact.useState);
    expect(React.useEffect).toBe(rendererReact.useEffect);
  });

  it("shares the React 19 internal hook dispatcher with native requires", () => {
    const rendererReact = rendererRequire("react") as typeof React;
    const internalsKey =
      "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
    const sourceInternals = (React as unknown as Record<string, unknown>)[
      internalsKey
    ];
    const nativeInternals = (
      rendererReact as unknown as Record<string, unknown>
    )[internalsKey];
    expect(
      sourceInternals,
      "React's dispatcher object differs from Testing Library's renderer React",
    ).toBe(nativeInternals);
  });

  it("renders source hooks through Testing Library's native renderer without RTL", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = testingLibraryClient.createRoot(container);
    try {
      await React.act(async () => {
        root.render(<HookProbe />);
      });
      expect(container.querySelector("button")?.textContent).toBe("Count: 0");
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it("uses the same React hook implementation as Testing Library's client", () => {
    const rendererReact = rendererRequire("react") as typeof React;
    expect(React.useState).toBe(rendererReact.useState);
    expect(React.useEffect).toBe(rendererReact.useEffect);
  });

  it("lets Testing Library execute source hooks", () => {
    render(<HookProbe />);
    fireEvent.click(screen.getByRole("button", { name: "Count: 0" }));
    expect(screen.getByRole("button", { name: "Count: 1" })).toBeTruthy();
  });

  it("lets TanStack Query share the same hook dispatcher", () => {
    const client = new QueryClient();
    try {
      render(
        <QueryClientProvider client={client}>
          <HookProbe />
        </QueryClientProvider>,
      );
      expect(screen.getByRole("button", { name: "Count: 0" })).toBeTruthy();
    } finally {
      client.clear();
    }
  });
});
