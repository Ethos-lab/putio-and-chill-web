import { describe, expect, it, vi } from "vitest";
import type { PutioAccount } from "../../api/putio";
import { forgotPinSignIn, sameAccount } from "./forgotPin";

const account = (a: Partial<PutioAccount>) => a as PutioAccount;
const TOKEN = "secret-token-xyz";

describe("sameAccount", () => {
  it("compares put.io user ids when both have one", () => {
    expect(sameAccount(account({ user_id: 1, username: "amir" }), account({ user_id: 1, username: "renamed" }))).toBe("same");
    expect(sameAccount(account({ user_id: 1, username: "amir" }), account({ user_id: 2, username: "amir" }))).toBe("different");
  });

  it("else the user names, ignoring case", () => {
    expect(sameAccount(account({ username: "Amir" }), account({ username: "amir" }))).toBe("same");
    expect(sameAccount(account({ user_id: 1, username: "Amir" }), account({ username: "AMIR" }))).toBe("same");
    expect(sameAccount(account({ username: "amir" }), account({ username: "sara" }))).toBe("different");
  });

  it("either missing says nothing about the account", () => {
    expect(sameAccount(undefined, account({ user_id: 1 }))).toBe("couldNotCheck");
    expect(sameAccount(account({ user_id: 1 }), undefined)).toBe("couldNotCheck");
    expect(sameAccount(account({ username: "" }), account({ username: "" }))).toBe("couldNotCheck");
  });
});

function deps(overrides: Partial<Parameters<typeof forgotPinSignIn>[0]> = {}) {
  const polls: (string | null)[] = [null, null, TOKEN];
  return {
    request: vi.fn(async () => ({ code: "ABC123" })),
    poll: vi.fn(async (_code: string) => polls.shift() ?? null),
    accountFor: vi.fn(async (_token: string) => account({ user_id: 42, username: "amir" })),
    mine: vi.fn(async () => account({ user_id: 42, username: "amir" })),
    onCode: vi.fn(),
    signal: new AbortController().signal,
    wait: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("forgotPinSignIn", () => {
  it("shows the code, polls until put.io gives a token, then compares the accounts", async () => {
    const d = deps();
    expect(await forgotPinSignIn(d)).toBe("same");
    expect(d.onCode).toHaveBeenCalledWith("ABC123");
    expect(d.poll).toHaveBeenCalledTimes(3);
    expect(d.poll).toHaveBeenCalledWith("ABC123");
    expect(d.accountFor).toHaveBeenCalledWith(TOKEN);
  });

  it("another account is different", async () => {
    expect(await forgotPinSignIn(deps({ accountFor: async () => account({ user_id: 7, username: "x" }) }))).toBe("different");
  });

  it("put.io not answering (the code, the polling or either account) couldn't check", async () => {
    expect(await forgotPinSignIn(deps({ request: async () => { throw new Error("offline"); } }))).toBe("couldNotCheck");
    expect(await forgotPinSignIn(deps({ poll: async () => { throw new Error("expired"); } }))).toBe("couldNotCheck");
    expect(await forgotPinSignIn(deps({ mine: async () => { throw new Error("offline"); } }))).toBe("couldNotCheck");
  });

  it("the token never appears in what it throws or returns", async () => {
    const d = deps({ accountFor: async (token: string) => { throw new Error(`bad token ${token}`); } });
    const result = await forgotPinSignIn(d);
    expect(result).toBe("couldNotCheck");
    expect(JSON.stringify(result)).not.toContain(TOKEN);

    const controller = new AbortController();
    const aborting = deps({
      signal: controller.signal,
      accountFor: async (token: string) => {
        controller.abort();
        throw new Error(`bad token ${token}`);
      },
    });
    const error = await forgotPinSignIn(aborting).then(() => undefined, (e: unknown) => e);
    expect(error).toBeDefined();
    expect(String(error)).not.toContain(TOKEN);
    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it("abort (Cancel) rejects and stops polling", async () => {
    const controller = new AbortController();
    let polls = 0;
    const d = deps({
      signal: controller.signal,
      poll: async () => {
        polls += 1;
        if (polls === 2) controller.abort();
        return null;
      },
    });
    await expect(forgotPinSignIn(d)).rejects.toMatchObject({ name: "AbortError" });
    expect(polls).toBe(2);
    expect(d.accountFor).not.toHaveBeenCalled();
  });

  it("aborted before it starts: rejects without asking put.io", async () => {
    const controller = new AbortController();
    controller.abort();
    const d = deps({ signal: controller.signal });
    await expect(forgotPinSignIn(d)).rejects.toMatchObject({ name: "AbortError" });
    expect(d.request).not.toHaveBeenCalled();
  });
});
