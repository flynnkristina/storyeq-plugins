// Unit checks for the in-chat review cards. Fake library, no network.
//   npm run test:unit
import { strict as assert } from "node:assert";
import { chooseRound, finishRound, loadCards, openRounds, saveCard, type CardsLibrary } from "../src/review-cards";
import { CARDS_HTML } from "../src/review-cards-html";

const ok = (what: string) => console.log(`ok   ${what}`);
const roundMd = (id: string, n = 3) =>
  `# Cards\n\n## cards-json\n\n\`\`\`json\n${JSON.stringify({ round: "Test", roundId: id, titles: Array.from({ length: n }, (_, i) => `Title ${i + 1}`), cards: Array.from({ length: n }, (_, i) => [`Moment ${i + 1}`, "Right as written?"]) })}\n\`\`\`\n`;

function fake(files: Record<string, string>): CardsLibrary & { files: Record<string, string>; reads: string[]; corrupt?: boolean } {
  const reads: string[] = [];
  return {
    files,
    reads,
    async list(p) {
      const hits = Object.keys(files).filter((f) => f.startsWith(`${p}/`));
      if (!hits.length) throw new Error(`No folder at "${p}"`);
      return hits.map((path) => ({ path, type: "file" }));
    },
    async read(p) {
      reads.push(p);
      if (!(p in files)) throw new Error(`No file at "${p}"`);
      return files[p];
    },
    async write(p, c) {
      files[p] = (this as any).corrupt ? c.slice(0, 5) : c;
    },
  };
}
const put = (card: string, answer: string, reason = "", seq = 1, view = "viewA", version = 0) => ({ round: "KM1", card, answer, reason, seq, view, version });

async function main() {
  {
    const lib = fake({ "private/cards/K9.md": roundMd("K9"), "private/cards/KM1217.md": roundMd("KM1217"), "private/cards/KM1218.md": roundMd("KM1218"), "private/cards/K1-01.md": "x", "answers/cards/KM1217.md": "done", "answers/cards/KM1218_card_01.json": "{}" });
    assert.deepEqual(await openRounds(lib), ["KM1218", "K9"]);
    const picked = await chooseRound(lib);
    assert.equal(picked!.round.roundId, "KM1218");
    assert.deepEqual(picked!.others, ["K9"]);
    assert.ok(!lib.reads.some((r) => r.startsWith("answers/") || r.startsWith("private/guesses/")));
    ok("picks the newest open round, without opening any answer or guess");
    assert.equal(await chooseRound(fake({ "private/cards/K9.md": roundMd("K9"), "answers/cards/K9.md": "x" })), null);
    ok("no open round: nothing to show");
  }
  for (const bad of ["../guesses/KM1", "KM1/../x", "", "km1", "KM1.md"]) await assert.rejects(() => loadCards(fake({ "private/cards/KM1.md": roundMd("KM1") }), bad));
  ok("a made-up round id is refused");
  {
    const lib = fake({ "private/cards/KM1.md": roundMd("KM1") });
    await assert.rejects(() => saveCard(lib, put("KM1-09", "Yes")), /isn't a card/);
    await assert.rejects(() => saveCard(lib, put("../../x", "Yes")), /isn't a card/);
    await assert.rejects(() => saveCard(lib, put("KM1-01", "Maybe")), /isn't one of the answers/);
    assert.equal(Object.keys(lib.files).length, 1);
    ok("an unknown card or answer is refused and nothing is written");
    const a = await saveCard(lib, put("KM1-01", "Yes", "one", 1));
    await saveCard(lib, put("KM1-01", "No", "two", 3, "viewA", a.version));
    await saveCard(lib, put("KM1-01", "Yes", "late retry", 2, "viewA", a.version));
    const s = JSON.parse(lib.files["answers/cards/KM1_card_01.json"]);
    assert.equal(s.answer, "No");
    assert.equal(s.earlier, undefined);
    ok("a late retry never overwrites a newer answer");
    await saveCard(lib, put("KM1-01", "Yes", "from the phone", 1, "viewB", a.version));
    const t = JSON.parse(lib.files["answers/cards/KM1_card_01.json"]);
    assert.equal(t.answer, "Yes");
    assert.equal(t.earlier[0].reason, "two");
    ok("answered on two devices: the latest counts and the other is kept");
    assert.deepEqual((await finishRound(lib, "KM1")).left, ["KM1-02", "KM1-03"]);
    assert.ok(!("answers/cards/KM1.md" in lib.files));
    await saveCard(lib, put("KM1-02", "Mostly", "  "));
    await saveCard(lib, put("KM1-03", "Skip"));
    assert.deepEqual((await finishRound(lib, "KM1")).left, ["KM1-02"]);
    ok("a round can't be finished while a card is open or missing its words");
    await saveCard(lib, put("KM1-02", "Mostly", "a | b\nc", 2, "viewA", 1));
    assert.equal((await finishRound(lib, "KM1")).finished, true);
    assert.ok(lib.files["answers/cards/KM1.md"].includes("| KM1-02 | Mostly | a \\| b<br>c | Title 2 |"));
    assert.equal((await loadCards(lib, "KM1")).saved.length, 3);
    assert.equal((await finishRound(lib, "KM1")).finished, true);
    ok("finishing writes every answer, and can be done again after a change");
    lib.files["answers/cards/KM1.md"] = "# by hand";
    await assert.rejects(() => finishRound(lib, "KM1"), /another way/);
    assert.equal(lib.files["answers/cards/KM1.md"], "# by hand");
    ok("an answers file made another way is never overwritten");
  }
  {
    const lib = fake({ "private/cards/KM1.md": roundMd("KM1") });
    (lib as any).corrupt = true;
    await assert.rejects(() => saveCard(lib, put("KM1-01", "Yes")), /didn't match/);
    ok("a save that comes back different is reported as not saved");
  }
  {
    const script = CARDS_HTML.match(/<script>([\s\S]*)<\/script>/)![1];
    new Function(script);
    assert.ok(!/\beval\(|sendPrompt|https?:\/\/(?!fonts\.)/.test(CARDS_HTML));
    ok("the card's script parses and reaches nowhere but the fonts");
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
