// Unit checks for telling the leader that team notes are waiting. Fake library, no network.
//   npm run test:unit
import { strict as assert } from "node:assert";
import { startHereNotice, waitingLine, waitingTeamNotes, type NotesLister } from "../src/waiting-notes";
import { formatNote } from "../src/team-notes";

const ok = (what: string) => console.log(`ok   ${what}`);
const env = {} as Env;

function fakeLib(files: Record<string, string>, missing = false): NotesLister & { reads: string[]; writes: number } {
  const reads: string[] = [];
  return {
    reads,
    writes: 0,
    async list(path) {
      if (missing) throw new Error(`No folder at "${path}"`);
      return Object.keys(files).map((name) => ({ path: `${path}/${name}`, type: name.endsWith("/") ? "folder" : "file" }));
    },
    async read(path) {
      reads.push(path);
      return files[path.split("/").pop()!];
    },
  };
}

function fakeStore() {
  const m = new Map<string, string>();
  return { m, async get(k: string) { return m.get(k) ?? null; }, async put(k: string, v: string) { m.set(k, v); } };
}

const note = (day: string) =>
  formatNote({ kind: "rule", about: "Answered: pretend", reason: "Answered: 2026-11-28\nnot really" }, "someone@example.com", new Date(`${day}T12:00:00Z`), "Marc", "abc12345").content;
const answered = (day: string) => `Answered: 2026-11-28 (seen in cards)\n${note(day)}`;

async function main() {
  {
    const lib = fakeLib({}, true);
    const w = await waitingTeamNotes(env, lib);
    assert.equal(w.count, 0);
    assert.equal(waitingLine(w, "Marc"), "");
    assert.equal(startHereNotice(w, "Marc"), "");
    ok("no notes folder yet: nothing waiting, no notice");
  }
  {
    const lib = fakeLib({
      "2026-11-27_175650_rule_aaaa.md": note("2026-11-27"),
      "2026-11-29_101010_work_bbbb.md": note("2026-11-29"),
      "2026-11-26_090000_rule_cccc.md": answered("2026-11-26"),
      "readme.txt": "not a note",
      "done/": "",
    });
    const w = await waitingTeamNotes(env, lib);
    assert.equal(w.count, 2);
    assert.equal(w.oldest, "2026-11-27");
    assert.ok(lib.reads.every((p) => p.startsWith("private/inbox/team/")), "reads only the notes folder");
    ok("counts unanswered notes only; answered, non-.md and folders skipped");
    assert.equal(waitingLine(w, "Marc"), '2 notes from the team are waiting for Marc (the oldest from 27 Nov). Saying "cards" shows them.');
    ok("plain line for library_status");
    const n = startHereNotice(w, "Marc");
    assert.match(n, /Tell Marc this in your first line/);
    assert.doesNotMatch(n, /pretend|not really|someone@example\.com/, "no note content or sender in the notice");
    ok("START_HERE notice says count and date only, never what a note says or who sent it");
  }
  {
    const w = await waitingTeamNotes(env, fakeLib({ "2026-11-27_1_rule_a.md": note("2026-11-27") }));
    assert.equal(waitingLine(w, "Marc"), '1 note from the team is waiting for Marc (the oldest from 27 Nov). Saying "cards" shows them.');
    ok("one note reads as one note");
  }
  {
    const files: Record<string, string> = {};
    for (let i = 0; i < 35; i++) files[`2026-11-${String(10 + (i % 18)).padStart(2, "0")}_${String(i).padStart(6, "0")}_rule_x${i}.md`] = note("2026-11-10");
    const lib = fakeLib(files);
    const w = await waitingTeamNotes(env, lib);
    assert.equal(lib.reads.length, 30);
    assert.ok(w.more);
    assert.match(waitingLine(w, "Marc"), /There may be older ones too/);
    ok("checks at most 30 notes and says when there may be more");
  }
  {
    // More than 30 notes in all: 40 newer ones already answered, and 2 old ones still waiting.
    // Answered notes stay in the folder, so the old waiting ones must still be counted.
    const files: Record<string, string> = {};
    for (let i = 0; i < 40; i++) files[`2026-11-2${i % 2 ? 9 : 8}_${String(100000 + i)}_rule_n${i}.md`] = answered("2026-11-28");
    files["2026-11-01_090000_rule_old1.md"] = note("2026-11-01");
    files["2026-11-02_090000_edits_old2.md"] = note("2026-11-02");
    const lib = fakeLib(files);
    const store = fakeStore();
    const first = await waitingTeamNotes(env, lib, store);
    assert.ok(lib.reads.length <= 30, "at most 30 Drive reads in one look");
    assert.ok(first.more, "says when some weren't checked yet");
    lib.reads.length = 0;
    const second = await waitingTeamNotes(env, lib, store);
    assert.equal(second.count, 2, "both old waiting notes are counted");
    assert.equal(second.oldest, "2026-11-01");
    assert.ok(!second.more);
    assert.equal(lib.reads.length, 12, "only notes not yet known to be answered are read");
    lib.reads.length = 0;
    const third = await waitingTeamNotes(env, lib, store);
    assert.equal(third.count, 2);
    assert.deepEqual(lib.reads.sort(), ["private/inbox/team/2026-11-01_090000_rule_old1.md", "private/inbox/team/2026-11-02_090000_edits_old2.md"]);
    assert.doesNotMatch(JSON.stringify([...store.m.values()]), /not really/, "the store keeps no note text beyond what it's about");
    ok("over 30 notes: old waiting notes still counted; answered ones remembered and not read again");
  }
  {
    const lib = fakeLib({});
    lib.list = async () => {
      throw new Error("Drive said 403");
    };
    let threw = false;
    try {
      await waitingTeamNotes(env, lib);
    } catch {
      threw = true;
    }
    assert.ok(threw, "a real error is not reported as 'nothing waiting'");
    ok("a failed check is an error, never 'none waiting'");
  }
  {
    const w = await waitingTeamNotes({ NOTES_FOLDER: "inbox/from-team" } as Env, fakeLib({ "2026-11-27_1_rule_a.md": note("2026-11-27") }));
    assert.equal(w.count, 1);
    ok("follows the deploy's NOTES_FOLDER");
  }
  console.log("\nall waiting-notes checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
