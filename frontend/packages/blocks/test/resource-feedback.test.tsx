import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ResourceBoundary, ResourceError } from "../src/ResourceFeedback";

describe("safe resource feedback", () => {
  it("never exposes a failed request body and dispatches the declared retry", () => {
    const retry = vi.fn();
    const failure = Object.assign(
      new Error("private access token and SQL trace"),
      { status: 403 },
    );
    render(<ResourceError error={failure} retry={retry} />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).not.toContain("private access token");
    expect(alert.textContent).not.toContain("SQL trace");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("keeps successful same-scope content during a recoverable refresh failure", () => {
    const refresh = vi.fn(async () => undefined);
    render(
      <ResourceBoundary
        resource={{
          value: ["Existing row"],
          loading: false,
          error: new Error("private database error"),
          refresh,
        }}
      >
        {(rows) => <p>{rows.join(", ")}</p>}
      </ResourceBoundary>,
    );

    expect(screen.getByText("Existing row")).not.toBeNull();
    expect(screen.getByRole("alert")).not.toBeNull();
    expect(screen.queryByText("private database error")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not display an empty state during initial loading or after an error", () => {
    const refresh = vi.fn(async () => undefined);
    const resource = {
      value: null as string[] | null,
      error: null as Error | null,
      loading: true,
      refresh,
    };
    const content = (state: typeof resource) => (
      <ResourceBoundary resource={state} empty={<p>No rows</p>}>
        {(rows) => <p>{rows.join(", ")}</p>}
      </ResourceBoundary>
    );
    const { rerender } = render(content(resource));
    expect(screen.queryByText("No rows")).toBeNull();

    rerender(
      content({
        ...resource,
        loading: false,
        error: new Error("server failure"),
      }),
    );
    expect(screen.getByRole("alert")).not.toBeNull();
    expect(screen.queryByText("No rows")).toBeNull();

    rerender(content({ ...resource, loading: false }));
    expect(screen.getByText("No rows")).not.toBeNull();
  });
});
