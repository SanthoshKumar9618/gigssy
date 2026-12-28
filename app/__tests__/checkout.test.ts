import { NativeModules } from "react-native";
import { type CheckoutOrder, CheckoutNotFinished, CheckoutUnavailable, openCheckout } from "../src/payments/checkout";

/** Cashfree's page itself needs a real app build; here its native part is played by a stand-in. */
const mockSdk = {
  setCallback: jest.fn(),
  removeCallback: jest.fn(),
  doWebPayment: jest.fn(),
};
jest.mock("react-native-cashfree-pg-sdk", () => ({ CFPaymentGatewayService: mockSdk }));

const order: CheckoutOrder = {
  order_id: "o1",
  gateway: "cashfree",
  gateway_order_id: "o1",
  payment_session_id: "session_1",
  amount_paise: 2900,
  currency: "INR",
};
const answers = () => mockSdk.setCallback.mock.calls[0][0] as { onVerify: (id: string) => void; onError: (e: unknown, id: string) => void };

beforeEach(() => {
  jest.clearAllMocks();
  NativeModules.CashfreePgApi = {};
});
afterEach(() => {
  delete NativeModules.CashfreePgApi;
});

it("opens Cashfree's sandbox page with the server's order, and waits until it closes", async () => {
  let closed = false;
  const done = openCheckout(order).then(() => (closed = true));
  await Promise.resolve();
  expect(mockSdk.doWebPayment).toHaveBeenCalledWith({ payment_session_id: "session_1", orderID: "o1", environment: "SANDBOX" });
  expect(closed).toBe(false);
  answers().onVerify("o1");
  await done;
  expect(closed).toBe(true);
  expect(mockSdk.removeCallback).toHaveBeenCalledTimes(2); // an old one before, ours after
});

it("a closed or failed page is 'not finished', and its listeners are removed", async () => {
  const done = openCheckout(order);
  answers().onError({}, "o1");
  await expect(done).rejects.toBeInstanceOf(CheckoutNotFinished);
  expect(mockSdk.removeCallback).toHaveBeenCalledTimes(2);
});

it("opens nothing when Cashfree already has the money", async () => {
  await openCheckout({ ...order, payment_session_id: null });
  expect(mockSdk.doWebPayment).not.toHaveBeenCalled();
});

it("refuses in Expo Go and for a gateway this app doesn't know", async () => {
  await expect(openCheckout({ ...order, gateway: "fake" })).rejects.toBeInstanceOf(CheckoutUnavailable);
  delete NativeModules.CashfreePgApi;
  await expect(openCheckout(order)).rejects.toBeInstanceOf(CheckoutUnavailable);
});
