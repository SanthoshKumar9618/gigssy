// @vitest-environment jsdom
/** "Load more": older rows are reachable, a row that moved shows once, and a failure keeps the list. */
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LoadMore } from "../components/LoadMore";
import { ApiError } from "./client";
import { makeQueryClient } from "./queryClient";
import { changePages, usePagedList } from "./usePagedList";

const KEY = ["numbers"];

function List({ load }: { load: (limit: number, offset: number) => Promise<number[]> }) {
  const client = useQueryClient();
  const { query, rows, count } = usePagedList({ queryKey: KEY, pageSize: 2, load, rowsOf: (p) => p, rowId: (n) => n });
  return (
    <>
      <p data-testid="rows">{rows.join(",")}</p>
      <p data-testid="count">{count}</p>
      <button onClick={() => changePages<number[]>(client, KEY, (p) => p.filter((n) => n !== 9))}>drop 9</button>
      <LoadMore query={query}>{`Showing ${rows.length}`}</LoadMore>
    </>
  );
}
const show = (load: (limit: number, offset: number) => Promise<number[]>) =>
  render(
    <QueryClientProvider client={makeQueryClient()}>
      <List load={load} />
    </QueryClientProvider>
  );
const text = (id: string) => screen.getByTestId(id).textContent;

afterEach(cleanup);

describe("usePagedList and LoadMore", () => {
  it("loads the next page after the last row, and stops at a page that isn't full", async () => {
    const all = [9, 8, 7];
    const asked: number[] = [];
    show(async (limit, offset) => {
      asked.push(offset);
      return all.slice(offset, offset + limit);
    });
    await waitFor(() => expect(text("count")).toBe("2+"));
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(text("rows")).toBe("9,8,7"));
    expect(text("count")).toBe("3");
    expect(asked).toEqual([0, 2]);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows a row once when a new one pushed it to the next page", async () => {
    show(async (_, offset) => (offset === 0 ? [9, 8] : [8]));
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await waitFor(() => expect(text("count")).toBe("2"));
    expect(text("rows")).toBe("9,8");
  });

  it("keeps the loaded rows when the next page fails, and says so", async () => {
    show(async (_, offset) => {
      if (offset) throw new ApiError({ type: "about:blank", title: "x", status: 400, code: "BAD", detail: "no" });
      return [9, 8];
    });
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load more");
    expect(text("rows")).toBe("9,8");
  });

  it("takes a decided row off at once", async () => {
    show(async () => [9]);
    await waitFor(() => expect(text("rows")).toBe("9"));
    fireEvent.click(screen.getByRole("button", { name: "drop 9" }));
    await waitFor(() => expect(text("rows")).toBe(""));
  });
});
