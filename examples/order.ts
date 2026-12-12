import { Machine, type Definition } from "../src/index.ts";

export type OrderState =
  | "cart"
  | "payment_pending"
  | "paid"
  | "shipped"
  | "cancelled";

export type OrderContext = {
  itemCount: number;
  paymentId: string;
};

export type OrderEvents = {
  CHECKOUT: { itemCount: number };
  PAY: { paymentId: string };
  FAIL_PAYMENT: undefined;
  SHIP: undefined;
  CANCEL: undefined;
};

const definition: Definition<OrderContext, OrderState, OrderEvents> = {
  initial: "cart",
  context: { itemCount: 0, paymentId: "" },
  transitions: [
    {
      from: "cart",
      on: "CHECKOUT",
      to: "payment_pending",
      guard: (_context, payload) =>
        Number.isSafeInteger(payload.itemCount) && payload.itemCount > 0,
      action: (context, payload) => ({
        ...context,
        itemCount: payload.itemCount,
      }),
      reason: "checkout requires at least one item",
    },
    {
      from: "payment_pending",
      on: "PAY",
      to: "paid",
      guard: (_context, payload) =>
        payload.paymentId.trim().length > 0,
      action: (context, payload) => ({
        ...context,
        paymentId: payload.paymentId,
      }),
      reason: "payment id is required",
    },
    {
      from: "payment_pending",
      on: "FAIL_PAYMENT",
      to: "cancelled",
    },
    {
      from: "paid",
      on: "SHIP",
      to: "shipped",
    },
    {
      from: "cart",
      on: "CANCEL",
      to: "cancelled",
    },
    {
      from: "payment_pending",
      on: "CANCEL",
      to: "cancelled",
    },
  ],
};

export function createOrderMachine(): Machine<
  OrderContext,
  OrderState,
  OrderEvents
> {
  return new Machine(definition);
}
