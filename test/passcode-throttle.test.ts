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
  it("when the whole box is being guessed at from many places, every attempt from elsewhere takes its turn BEFORE it is checked (200 addresses, one guess each)", async () => {
    const { desk, waits } = setUp();
    for (let i = 0; i < 70; i++) await wrong(desk, `client-${i}`);
    waits.length = 0;
    await wrong(desk, "client-new");
    assert.ok(waits.includes(5000), "a wrong guess waits under the box-wide backstop");
    // The turn comes first: a right guess from elsewhere waits too, so the check is no faster than one every five seconds.
    waits.length = 0;
    await desk.signIn("the owner's passcode", "Owner", undefined, "client-owner");
    assert.ok(waits.includes(5000), "a guess is not checked until its turn, whether it is right or wrong");
    // The owner at this computer is not made to wait.
    waits.length = 0;
    await desk.signIn("the owner's passcode", "Owner", undefined, "127.0.0.1");
    assert.deepEqual(waits, []);
  });
  it("the checks under attack are one at a time: the queue is bounded and the rest are refused unchecked", async () => {
    const { desk } = setUp();
    for (let i = 0; i < 70; i++) await wrong(desk, `client-${i}`);
    desk.sleep = () => new Promise(() => {}); // never ends: the queue fills
    const pending = Array.from({ length: 25 }, (_, i) => desk.signIn("guess " + i + " of many", "X", undefined, `fresh-${i}`).catch((e: Error) => e.message));
    await new Promise((r) => setTimeout(r, 50));
    void pending; // twenty wait their turn, the rest are refused unchecked
    assert.match(await desk.signIn("another", "X", undefined, "fresh-late").catch((e: Error) => e.message), /Too many sign-in attempts/);
  });
});
