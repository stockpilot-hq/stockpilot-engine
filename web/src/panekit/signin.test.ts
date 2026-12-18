import { describe, expect, it, vi } from "vitest";
import { sendSignedOutToSignIn } from "./signin";

const answer = (status: number) => async () => new Response("{}", { status });

describe("sendSignedOutToSignIn", () => {
  it("sends a signed-out visit to sign-in, coming back to the same page", async () => {
    const go = vi.fn();
    const sent = await sendSignedOutToSignIn(answer(401), "/ideas?sort=chance", go);
    expect(sent).toBe(true);
    expect(go).toHaveBeenCalledWith("/login?next=%2Fideas%3Fsort%3Dchance");
  });

  it("sends the home page to plain sign-in", async () => {
    const go = vi.fn();
    await sendSignedOutToSignIn(answer(401), "/", go);
    expect(go).toHaveBeenCalledWith("/login");
  });

  it("leaves a signed-in visit alone", async () => {
    const go = vi.fn();
    expect(await sendSignedOutToSignIn(answer(200), "/", go)).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });

  it("leaves the page alone when the check itself fails: offline is not signed out", async () => {
    const go = vi.fn();
    const offline = async (): Promise<Response> => {
      throw new TypeError("Failed to fetch");
    };
    expect(await sendSignedOutToSignIn(offline, "/", go)).toBe(false);
    expect(await sendSignedOutToSignIn(answer(503), "/", go)).toBe(false);
    expect(go).not.toHaveBeenCalled();
  });
});
