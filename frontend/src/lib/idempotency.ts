import axios from "axios";

// Undefined on plain-HTTP origins without a secure context; the API then runs
// the request unprotected, as it did before keys existed.
const newKey = (): string | undefined => globalThis.crypto?.randomUUID?.();

export const idempotencyHeaders = (key?: string) => (key ? { "Idempotency-Key": key } : {});

/** HTTP status of an axios error, or of the axios error an API helper wrapped. */
export function responseStatus(error: unknown): number | undefined {
  const source = error instanceof Error && error.cause ? error.cause : error;
  return axios.isAxiosError(source) ? source.response?.status : undefined;
}

/**
 * Sends one logical entry with one key. The key survives every failure, even if
 * the form is edited, because the earlier attempt may have been saved. Only a
 * success or a 409 settles that attempt, so only those start a new key.
 */
export function idempotentSender() {
  let key = newKey();
  return async <T>(send: (key?: string) => Promise<T>): Promise<T> => {
    try {
      const result = await send(key);
      key = newKey();
      return result;
    } catch (error) {
      if (responseStatus(error) === 409) key = newKey();
      throw error;
    }
  };
}
