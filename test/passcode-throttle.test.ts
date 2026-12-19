/** Sign-in throttling (security audit, 2026-12-19): a stranger's wrong guesses must not slow the owner, and a flood of guesses is slowed box-wide. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Desk } from "../src/serve/auth.ts";
import { tmp } from "./helpers.ts";

const setUp = () => {
  const desk = new Desk(tmp("throttle"));
  desk.setUp(desk.setupCode, "the owner's passcode", "Owner");
  const waits: number[] = [];
  desk.sleep = async (ms) => void waits.push(ms);
  return { desk, waits };
};
const wrong = async (desk: Desk, client: string) => assert.rejects(desk.signIn("not it at all", "X", undefined, client), /Wrong passcode/);

describe("passcode throttling", () => {
  it("a stranger's wrong guesses don't make the owner wait", async () => {
    const { desk, waits } = setUp();
    for (let i = 0; i < 10; i++) await wrong(desk, "10.0.0.66");
    waits.length = 0;
    const t = await desk.signIn("the owner's passcode", "Owner", undefined, "192.168.1.5");
    assert.ok(t);
    assert.deepEqual(waits, [], "the owner's own sign-in waited for nothing");
  });
  it("the guesser itself waits longer after each miss, up to five seconds", async () => {
    const { desk, waits } = setUp();
    for (let i = 0; i < 8; i++) await wrong(desk, "10.0.0.66");
    assert.deepEqual(waits.slice(0, 3), [500, 1000, 2000]);
    assert.equal(Math.max(...waits), 5000);
  });
  it("a right guess clears that client's own count", async () => {
    const { desk, waits } = setUp();
    await wrong(desk, "c");
    await desk.signIn("the owner's passcode", "Owner", undefined, "c");
    waits.length = 0;
    await desk.signIn("the owner's passcode", "Owner", undefined, "c");
    assert.deepEqual(waits, []);
  });
  it("when the whole box is being guessed at from many places, every wrong guess waits, and a right one still doesn't", async () => {
    const { desk, waits } = setUp();
    for (let i = 0; i < 70; i++) await wrong(desk, `client-${i}`);
    waits.length = 0;
    await wrong(desk, "client-new");
    assert.ok(waits.includes(5000), "a wrong guess waits under the box-wide backstop");
    waits.length = 0;
    await desk.signIn("the owner's passcode", "Owner", undefined, "client-owner");
    assert.deepEqual(waits, []);
  });
});
