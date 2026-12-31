import { canGoToApplicationStatus, canGoToJobStatus } from "../src/state/transitions";

describe("Job & Application state machine parity (doc 5)", () => {
  it("allows legal job transitions and rejects illegal jumps", () => {
    expect(canGoToJobStatus("open", "filled")).toBe(true);
    expect(canGoToJobStatus("filled", "open")).toBe(true);
    expect(canGoToJobStatus("filled", "completed")).toBe(false);
    expect(canGoToJobStatus("cancelled", "completed")).toBe(false);
    expect(canGoToJobStatus("completed", "in_progress")).toBe(true); // staff put it back (A6)
  });

  it("allows legal application transitions along the unlock money path", () => {
    expect(canGoToApplicationStatus("pending", "accepted")).toBe(true);
    expect(canGoToApplicationStatus("accepted", "unlocked")).toBe(true);
    expect(canGoToApplicationStatus("pending", "unlocked")).toBe(false);
    expect(canGoToApplicationStatus("unlocked", "completed")).toBe(true);
  });

  it("lets a freelancer withdraw after unlocking (BR-13)", () => {
    expect(canGoToApplicationStatus("unlocked", "withdrawn")).toBe(true);
    expect(canGoToApplicationStatus("withdrawn", "accepted")).toBe(false);
  });
});
