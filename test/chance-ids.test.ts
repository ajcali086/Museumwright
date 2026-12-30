/** A random evidence, link or proposal ID that happens to hold an "r" and figures names no record, and holds nothing back. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { randomId } from "../src/newid.ts";
import { noteIndex, overlaps, wordsCleared } from "../src/notescan.ts";

const R = "r-7k2mq9xw", idx = noteIndex({ titles: [], texts: [], shownIds: [R], hiddenIds: ["r-2652", "r-0002", "r-9h3kq2mz"] });
const CHANCE = ["s26r2652", "vv8r4283", "0r866349", "r3573581", "rt40r653"];

it("control: evidence, a link and a question whose IDs hold an \"r\" and figures by chance are cleared", () => {
  for (const x of CHANCE) {
    assert.ok(wordsCleared("evidence", { id: `ev-${x}`, record: R, claim: { span: `${R}#p1`, quote: "May 1911" }, type: "supports" }, idx), x);
    assert.ok(wordsCleared("link", { id: `ln-${x}`, from: R, to: R, kind: "about" }, idx), x);
    assert.ok(wordsCleared("question", { id: "bell", title: "When was the bell cast", evidence: [`ev-${x}`], last_known_source: [`${R}#p1`] }, idx), x);
  }
});

it("attack: a hidden record's ID beside, inside or dressed as such an ID is still held back", () => {
  for (const t of ["ev-s26r2652 r-0002", "see r-0002", "ev-r-0002", "ev r-2652", "ev-r-9h3kq2mz", "ev-r9h3kq2mz", "ln-xr9h3kq2mz", "r-9h3kq2mz", "r2652", "r-2652", "xx-26r2652", "It rests on ev-1 and r 2652", "ev-s26r2652\nr2652"]) {
    assert.ok(!wordsCleared("link", { id: "ln-s26r2652", from: R, to: R, label: t }, idx), t);
    assert.ok(overlaps(t, idx), t);
  }
});

it("a new ID is never all figures, nor one with an \"r\" and three figures in it", () => {
  const taken = new Set<string>();
  for (let i = 0; i < 60_000; i++) assert.doesNotMatch(randomId("ev-", taken).slice(3), /^\d+$|r\d{3}/);
});
