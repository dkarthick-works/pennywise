import { AxiosError, type AxiosResponse } from "axios";
import { describe, expect, it, vi } from "vitest";
import client from "../api/client";
import { createTxn } from "../api/ledger";
import { idempotentSender } from "./idempotency";

const httpError = (status: number) =>
  new AxiosError("failed", undefined, undefined, undefined, { status, data: { error: "nope" } } as AxiosResponse);

describe("idempotentSender", () => {
  it("keeps the key through failures and replaces it after success", async () => {
    const keys: (string | undefined)[] = [];
    const send = idempotentSender();
    const attempt = (outcome: () => Promise<string>) => send((key) => { keys.push(key); return outcome(); });

    await expect(attempt(() => Promise.reject(new AxiosError("Network Error")))).rejects.toThrow();
    await expect(attempt(() => Promise.reject(httpError(500)))).rejects.toThrow();
    await attempt(() => Promise.resolve("ok"));
    await attempt(() => Promise.resolve("ok"));

    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it("replaces the key after a 409 wrapped by createTxn, and sends it as a header", async () => {
    const post = vi.spyOn(client, "post").mockRejectedValue(httpError(409));
    const send = idempotentSender();
    const body = { section: "daily", category: "Coffee", amount: 1, date: "2026-09-01", kind: "cash" } as const;
    await expect(send((key) => createTxn(body, key))).rejects.toThrow("nope");
    await expect(send((key) => createTxn(body, key))).rejects.toThrow("nope");
    const sent = post.mock.calls.map((c) => (c[2]?.headers as Record<string, string>)["Idempotency-Key"]);
    expect(sent[0]).toBeTruthy();
    expect(sent[1]).not.toBe(sent[0]);
    post.mockRestore();
  });
});
