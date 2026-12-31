/** Help and cases (redesign 6.2): the help page, opening a case, and one case with its replies. */
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import AskGigssyScreen from "../app/help/account";
import CaseScreen from "../app/help/[caseId]";
import HelpScreen from "../app/help/index";
import NewCaseScreen from "../app/help/new";
import { ApiError } from "../src/api/errors";
import { caseState, caseStep, helpAnswers, kindsFor, newCasePath, newCaseProblem, searchHelp } from "../src/lib/disputes";
import { inboxTarget } from "../src/lib/notifications";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockSetParams = jest.fn();
const mockPost = jest.fn();
let mockParams: Record<string, string>;
let mockData: Record<string, unknown>;

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, setParams: mockSetParams }),
  useNavigation: () => ({ setOptions: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("react-native-safe-area-context", () => {
  const { View } = jest.requireActual("react-native");
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock("../src/api/instance", () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));
jest.mock("../src/api/queries", () => {
  const q = (key: string) => () => ({
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: jest.fn(),
    data: mockData[key],
  });
  return {
    queryKeys: { disputes: ["disputes"], dispute: (id: string) => ["disputes", id] },
    useMeta: () => ({ data: { support: mockData.support } }),
    useDisputes: q("cases"),
    useDispute: q("case"),
    useJob: q("job"),
    useApplicants: q("applicants"),
    useMyApplications: q("applied"),
    useMyJobs: q("posted"),
  };
});

const CASE = {
  dispute_id: "d-1",
  case_no: 1001,
  job_id: "job-1",
  job_title: "Packing help",
  kind: "unlock_refund",
  status: "open",
  outcome: null,
  in_review: false,
  created_at: "2026-12-10T12:32:00Z",
  updated_at: "2026-12-10T12:32:00Z",
  decided_at: null,
  messages: [{ message_id: "m-1", author: "user", body: "The refund failed.", created_at: "2026-12-10T12:32:00Z" }],
};
const JOB = { job_id: "job-1", title: "Packing help", starts_at: "2026-12-10T04:00:00Z", is_mine: false };

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockData = { cases: [], case: CASE, job: JOB, applicants: undefined, applied: [], posted: [], support: null };
});

function show(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("help page", () => {
  it("without a contact set up, shows none and promises no reply time", async () => {
    await show(<HelpScreen />);
    expect(screen.queryByText("Email Gigssy")).toBeNull();
    expect(screen.queryByText("Call Gigssy")).toBeNull();
    expect(screen.queryByText(/We reply within/)).toBeNull();
    expect(screen.getByText("You have no cases.")).toBeOnTheScreen();
  });

  it("with a contact set up, opens the mail and phone apps", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined as never);
    mockData.support = { email: "help@example.com", phone: "+918012345678", reply_hours: 24 };
    await show(<HelpScreen />);
    expect(screen.getByText("We reply within 24 hours.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText("Email Gigssy"));
    await fireEvent.press(screen.getByText("Call Gigssy"));
    await fireEvent.press(screen.getByLabelText("Call 112, the emergency number"));
    expect(open.mock.calls.map((c) => c[0])).toEqual(["mailto:help@example.com", "tel:+918012345678", "tel:112"]);
  });

  it("answers appear for a topic or a search, and a miss points to reporting", async () => {
    await show(<HelpScreen />);
    expect(screen.queryByText("My ID check was refused")).toBeNull();
    await fireEvent.press(screen.getByText("Account and ID"));
    expect(screen.getByText("My ID check was refused")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText("Account and ID"));
    await fireEvent.changeText(screen.getByLabelText("Search help"), "each contact");
    expect(screen.getByText("Do I pay for each contact?")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("Search help"), "zebra");
    expect(screen.getByText(/No answer found/)).toBeOnTheScreen();
  });

  it("lists my cases and opens one", async () => {
    mockData.cases = [{ ...CASE, status: "waiting" }];
    await show(<HelpScreen />);
    await fireEvent.press(screen.getByLabelText("Refund for an unlock, GIG-1001, Your reply needed"));
    expect(mockPush).toHaveBeenCalledWith("/help/d-1");
  });
});

describe("opening a case", () => {
  it("asks which gig first, leaving out gigs that never accepted me", async () => {
    mockData.applied = [
      { job_id: "job-1", job_title: "Packing help", starts_at: JOB.starts_at, status: "unlocked" },
      { job_id: "job-2", job_title: "Dog walk", starts_at: JOB.starts_at, status: "pending" },
    ];
    mockData.posted = [{ job_id: "job-3", title: "Clean the hall", starts_at: "2026-12-12T04:00:00Z" }];
    await show(<NewCaseScreen />);
    expect(screen.queryByText("Dog walk")).toBeNull();
    expect(screen.getByText("Clean the hall")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText("Packing help"));
    expect(mockSetParams).toHaveBeenCalledWith({ jobId: "job-1" });
  });

  it("needs a reason and a few words, then sends and opens the case", async () => {
    mockParams = { jobId: "job-1" };
    mockPost.mockResolvedValue(CASE);
    await show(<NewCaseScreen />);
    await fireEvent.press(screen.getByText("Send to Gigssy"));
    expect(screen.getByText("Choose what happened.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText("Refund for an unlock"));
    await fireEvent.press(screen.getByText("Send to Gigssy"));
    expect(screen.getByText("Tell us a little more about what happened.")).toBeOnTheScreen();
    expect(mockPost).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Tell us what happened"), "  The refund failed.  ");
    await fireEvent.press(screen.getByText("Send to Gigssy"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/help/d-1"));
    expect(mockPost).toHaveBeenCalledWith("/v1/disputes", {
      body: { job_id: "job-1", kind: "unlock_refund", message: "The refund failed.", about_user_id: null },
    });
  });

  it("a client with two workers can say which one, and isn't offered the worker's reasons", async () => {
    mockParams = { jobId: "job-1" };
    mockData.job = { ...JOB, is_mine: true };
    mockData.applicants = [
      { freelancer_id: "w-1", display_name: "Kiran", status: "no_show" },
      { freelancer_id: "w-2", display_name: "Ravi", status: "completed" },
      { freelancer_id: "w-3", display_name: "Nia", status: "declined" },
    ];
    mockPost.mockResolvedValue(CASE);
    await show(<NewCaseScreen />);
    expect(screen.queryByText("I wasn't paid for the work")).toBeNull();
    expect(screen.queryByText("Nia")).toBeNull();
    await fireEvent.press(screen.getByText("About a no-show"));
    await fireEvent.press(screen.getByText("Kiran"));
    await fireEvent.changeText(screen.getByLabelText("Tell us what happened"), "Nobody came at ten.");
    await fireEvent.press(screen.getByText("Send to Gigssy"));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].body.about_user_id).toBe("w-1");
  });

  it("with a running case, offers that one instead of the form", async () => {
    mockParams = { jobId: "job-1" };
    mockData.cases = [CASE];
    await show(<NewCaseScreen />);
    expect(screen.queryByText("Send to Gigssy")).toBeNull();
    await fireEvent.press(screen.getByLabelText(/GIG-1001/));
    expect(mockReplace).toHaveBeenCalledWith("/help/d-1");
  });

  it("explains a refusal in plain words", async () => {
    mockParams = { jobId: "job-1" };
    mockPost.mockRejectedValue(new ApiError(403, "FORBIDDEN"));
    await show(<NewCaseScreen />);
    await fireEvent.press(screen.getByText("Something else"));
    await fireEvent.changeText(screen.getByLabelText("Tell us what happened"), "It was all wrong.");
    await fireEvent.press(screen.getByText("Send to Gigssy"));
    expect(await screen.findByText(/You can open a case only about your own gig/)).toBeOnTheScreen();
  });
});

describe("asking about the account", () => {
  const APPEAL = { ...CASE, dispute_id: "d-9", case_no: 1009, job_id: null, job_title: null, kind: "appeal" };

  it("opens from Help, and sends the question without a gig", async () => {
    mockPost.mockResolvedValue(APPEAL);
    await show(<HelpScreen />);
    await fireEvent.press(screen.getByText("Ask about something else"));
    expect(mockPush).toHaveBeenCalledWith("/help/account");
    await show(<AskGigssyScreen />);
    await fireEvent.press(screen.getByText("Send to Gigssy"));
    expect(screen.getByText("Choose what happened.")).toBeOnTheScreen();
    await fireEvent.press(screen.getByText("My ID check"));
    await fireEvent.changeText(screen.getByLabelText("Tell us what happened"), " My name is right on the card. ");
    await fireEvent.press(screen.getByText("Send to Gigssy"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/help/d-9"));
    expect(mockPost).toHaveBeenCalledWith("/v1/disputes", { body: { kind: "id_check", message: "My name is right on the card." } });
  });

  it("the link chooses the reason; a wrong one chooses nothing", async () => {
    mockParams = { kind: "appeal" };
    await show(<AskGigssyScreen />);
    expect(screen.getByRole("radio", { checked: true })).toHaveTextContent(/My account is suspended/);
    await screen.unmount();
    mockParams = { kind: "not_paid" };
    await show(<AskGigssyScreen />);
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  });

  it("offers the running case of that kind, and still lets me ask about another", async () => {
    mockParams = { kind: "appeal" };
    mockData.cases = [APPEAL, { ...CASE, kind: "other" }];
    await show(<AskGigssyScreen />);
    expect(screen.queryByText("Send to Gigssy")).toBeNull();
    await fireEvent.press(screen.getByLabelText(/GIG-1009/));
    expect(mockReplace).toHaveBeenCalledWith("/help/d-9");
    await fireEvent.press(screen.getByText("A payment or my plan"));
    expect(screen.getByText("Send to Gigssy")).toBeOnTheScreen();
  });

  it("a closed one starts again with the same reason, not with a gig", () => {
    expect(newCasePath({ job_id: null, kind: "appeal" })).toBe("/help/account?kind=appeal");
    expect(newCasePath({ job_id: "job-1", kind: "other" })).toBe("/help/new?jobId=job-1");
  });
});

describe("one case", () => {
  beforeEach(() => {
    mockParams = { caseId: "d-1" };
  });

  it("a retry after a lost answer uses the same message id and keeps the words", async () => {
    mockPost.mockRejectedValueOnce(new ApiError(0, "NETWORK_ERROR")).mockResolvedValueOnce(CASE);
    await show(<CaseScreen />);
    expect(screen.getByText("The refund failed.")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText("Reply to support"), "UPI ref 4321 ");
    await fireEvent.press(screen.getByLabelText("Send"));
    await waitFor(() => expect(screen.getByRole("alert")).toBeOnTheScreen());
    expect(screen.getByDisplayValue("UPI ref 4321 ")).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText("Send"));
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2));
    const [first, second] = mockPost.mock.calls.map((c) => c[1].body);
    expect(first.message).toBe("UPI ref 4321");
    expect(second.message_id).toBe(first.message_id);
    await waitFor(() => expect(screen.queryByDisplayValue("UPI ref 4321 ")).toBeNull());
  });

  it("a decided case shows the answer and no reply box", async () => {
    mockData.case = {
      ...CASE,
      status: "resolved",
      outcome: "upheld",
      in_review: true,
      messages: [...CASE.messages, { message_id: "m-2", author: "staff", body: "Your fee is refunded.", created_at: "2026-12-11T06:00:00Z" }],
    };
    await show(<CaseScreen />);
    expect(screen.getByText("Decided for you")).toBeOnTheScreen();
    expect(screen.getByText("Gigssy support")).toBeOnTheScreen();
    expect(screen.getByText("Your fee is refunded.")).toBeOnTheScreen();
    expect(screen.queryByLabelText("Reply to support")).toBeNull();
    await fireEvent.press(screen.getByText("Open a new case"));
    expect(mockPush).toHaveBeenCalledWith("/help/new?jobId=job-1");
  });
});

describe("rules", () => {
  it("states, steps, reasons and search", () => {
    const at = (status: "open" | "waiting" | "resolved", in_review = false, outcome: "upheld" | "rejected" | null = null) => ({ status, in_review, outcome });
    expect([at("open"), at("open", true), at("resolved", true, "rejected")].map(caseStep)).toEqual([1, 2, 3]);
    expect(caseState(at("waiting", true)).label).toBe("case.yourTurn");
    expect(caseState(at("resolved", true, "rejected")).label).toBe("case.rejected");
    expect(kindsFor(true)).not.toContain("not_paid");
    expect(newCaseProblem("other", "long enough")).toBeNull();
    expect(searchHelp(helpAnswers(), "", "pay")).toHaveLength(2);
  });

  it("an answer in the inbox opens the case", () => {
    expect(inboxTarget({ type: "case_reply", data: { dispute_id: "d-1" } })).toBe("/help/d-1");
    expect(inboxTarget({ type: "case_decided", data: {} })).toBe("/help");
    expect(inboxTarget({ type: "case_notice", data: { job_id: "job-1" } })).toBe("/jobs/job-1");
  });
});
