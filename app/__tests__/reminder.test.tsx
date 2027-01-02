/** Add, change and delete a reminder from the calendar. */
import React from "react";
import { Alert, type AlertButton } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import ReminderScreen from "../app/reminder";
import { inboxTarget } from "../src/lib/notifications";
import { lastDay, tooLate } from "../src/lib/reminders";

jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockDismissTo = jest.fn();
let mockParams: { day?: string; id?: string };
jest.mock("expo-router", () => ({
  useRouter: () => ({ dismissTo: mockDismissTo }),
  useLocalSearchParams: () => mockParams,
}));
const mockPut = jest.fn();
const mockDelete = jest.fn();
jest.mock("../src/api/instance", () => ({ api: { put: (...a: unknown[]) => mockPut(...a), delete: (...a: unknown[]) => mockDelete(...a) } }));
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
  useMutation: (o: { mutationFn: (v: unknown) => Promise<unknown>; onSuccess: () => void; onError: (e: unknown) => void }) => ({
    isPending: false,
    mutate: (v: unknown) => void o.mutationFn(v).then(o.onSuccess, o.onError),
  }),
}));
let mockList: unknown;
jest.mock("../src/api/queries", () => ({ queryKeys: { reminders: ["me", "reminders"] }, useReminders: () => mockList }));

const OLD = { reminder_id: "r1", text: "Buy soap", at: "2027-01-20T03:30:00Z", minutes_before: 1440 }; // 9:00 am in India
const list = (items: unknown[]) => ({ isPending: false, isError: false, isFetching: false, data: { items }, refetch: jest.fn() });
const save = () => fireEvent.press(screen.getByRole("button", { name: "Save reminder" }));

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2027-01-15T02:00:00Z"), doNotFake: ["setImmediate", "nextTick", "queueMicrotask", "setTimeout", "clearTimeout"] }); // 7:30 am in India
  [mockDismissTo, mockPut, mockDelete].forEach((m) => m.mockReset());
  mockPut.mockResolvedValue(undefined);
  mockDelete.mockResolvedValue(undefined);
  mockParams = { day: "2027-01-20" };
  mockList = list([OLD]);
});
afterEach(() => jest.useRealTimers());

it("saves the words, the Indian time and how early, then opens that day", async () => {
  await render(<ReminderScreen />);
  await fireEvent.changeText(screen.getByLabelText("What to remember"), "  Buy soap ");
  await fireEvent.press(screen.getByRole("button", { name: "Day: 20 Jan 2027" }));
  await fireEvent.press(screen.getByRole("button", { name: "22 Jan 2027" }));
  await fireEvent.press(screen.getByText("1 hour before"));
  await save();
  const [path, sent] = mockPut.mock.calls[0] as [string, { body: unknown }];
  expect(path).toBe("/v1/me/reminders/{reminder_id}");
  expect(sent.body).toEqual({ text: "Buy soap", at: "2027-01-22T09:00:00+05:30", minutes_before: 60 });
  expect(mockDismissTo).toHaveBeenCalledWith(expect.stringMatching(/^\/calendar\?day=2027-01-22&n=\d+$/));
});

it("asks for the words, and refuses a time that has passed", async () => {
  mockParams = { day: "2027-01-15" }; // today: opens on 9:00 am
  await render(<ReminderScreen />);
  await save();
  expect(screen.getByText("Write what to remember.")).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText("What to remember"), "Soap");
  await fireEvent.press(screen.getByText("1 day before"));
  await save();
  expect(screen.getByText("That time has already passed. Choose a later one.")).toBeOnTheScreen();
  expect(mockPut).not.toHaveBeenCalled();
});

it("a second try after an error saves the same reminder, not a second one", async () => {
  mockPut.mockRejectedValueOnce(new Error("x"));
  await render(<ReminderScreen />);
  await fireEvent.changeText(screen.getByLabelText("What to remember"), "Soap");
  await save();
  expect(screen.getByRole("alert")).toBeOnTheScreen();
  expect(mockDismissTo).not.toHaveBeenCalled();
  await save();
  const ids = (mockPut.mock.calls as [string, { path: { reminder_id: string } }][]).map((c) => c[1].path.reminder_id);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
});

it("the words of one that was told already can still change", async () => {
  jest.setSystemTime(new Date("2027-01-19T12:00:00Z")); // its "1 day before" is over
  mockParams = { day: "2027-01-20", id: "r1" };
  await render(<ReminderScreen />);
  await fireEvent.changeText(screen.getByDisplayValue("Buy soap"), "Buy two soaps");
  await save();
  expect(mockPut).toHaveBeenCalledWith("/v1/me/reminders/{reminder_id}", {
    path: { reminder_id: "r1" },
    body: { text: "Buy two soaps", at: "2027-01-20T09:00:00+05:30", minutes_before: 1440 },
  });
});

it("asks before it deletes", async () => {
  const ask = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  mockParams = { day: "2027-01-20", id: "r1" };
  await render(<ReminderScreen />);
  await fireEvent.press(screen.getByText("Delete reminder"));
  expect(mockDelete).not.toHaveBeenCalled();
  const yes = (ask.mock.calls[0]![2] as AlertButton[])[1]!;
  await (yes.onPress as () => void)();
  expect(mockDelete).toHaveBeenCalledWith("/v1/me/reminders/{reminder_id}", { path: { reminder_id: "r1" } });
});

it("says so when it is gone", async () => {
  mockParams = { day: "2027-01-20", id: "other" };
  await render(<ReminderScreen />);
  expect(screen.getByText("This reminder is not there any more.")).toBeOnTheScreen();
});

it("the alert opens its day; a strange day opens the calendar only", () => {
  expect(inboxTarget({ type: "reminder", data: { day: "2027-01-20" } })).toBe("/calendar?day=2027-01-20");
  expect(inboxTarget({ type: "reminder", data: { day: "x&y" } })).toBe("/calendar");
});

it("ends with the calendar, a year ahead, and counts the minutes before", () => {
  expect(lastDay(new Date("2027-02-10T00:00:00Z"))).toBe("2028-02-29");
  expect(tooLate("2027-01-15T04:00:00Z", 60, new Date("2027-01-15T02:59:00Z"))).toBe(false);
  expect(tooLate("2027-01-15T04:00:00Z", 60, new Date("2027-01-15T03:00:00Z"))).toBe(true);
});
