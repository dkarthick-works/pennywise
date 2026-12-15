import axios from "axios";
import client from "./client";

export const billingCycles = {
  monthly: { label: "Monthly", months: 1 },
  quarterly: { label: "Quarterly", months: 3 },
  half_yearly: { label: "Half-yearly", months: 6 },
  yearly: { label: "Yearly", months: 12 },
} as const;

export type Frequency = keyof typeof billingCycles;

interface SubscriptionDetails {
  name: string;
  amount: number;
  kind: "cash" | "credit";
}

export type SubscriptionInput = SubscriptionDetails & (
  | { frequency: "monthly"; due_day: number }
  | { frequency: Exclude<Frequency, "monthly">; next_due: string }
);

export interface Subscription extends SubscriptionDetails {
  id: string;
  frequency: Frequency;
  due_day: number;
  next_due: string;
  billed_this_month: boolean;
}

interface Schedule {
  today: string;
  suggestions: string[];
  subscriptions: Subscription[];
}

const path = "/api/subscriptions";

function subscriptionError(error: unknown): never {
  if (axios.isAxiosError(error) && typeof error.response?.data?.error === "string") {
    throw new Error(error.response.data.error, { cause: error });
  }
  throw new Error("Could not save your changes. Please try again.", { cause: error });
}

export const listSubscriptions = (signal?: AbortSignal) =>
  client.get<Schedule>(path, { signal }).then(r => r.data);

export const saveSubscription = (input: SubscriptionInput, id?: string) =>
  (id ? client.put<Subscription>(`${path}/${id}`, input) : client.post<Subscription>(path, input))
    .then(r => r.data).catch(subscriptionError);

export const stopSubscription = (id: string) =>
  client.delete(`${path}/${id}`).then(() => undefined).catch(subscriptionError);
