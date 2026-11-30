// Unit checks for telling a team member what the leader said about their note. Fake library, no network.
//   npm run test:unit
import { strict as assert } from "node:assert";
import { myNotes, myNotesStatus, noteLine, parseNote, startHereReplies } from "../src/replies";
import { formatNote } from "../src/team-notes";

const ok = (what: string) => console.log(`ok   ${what}`);
const env = {} as Env;

const note = (from: string, day: string, about: string, reason = "my private reason here") =>
  formatNote({ kind: "rule", about, reason }, from, new Date(`${day}T12:00:00Z`), "Marc", "abc12345").content;
const answer = (body: string, first: string, reply?: string) => `Answered: ${first}\n${reply ? `Reply to the sender: ${reply}\n` : ""}${body}`;

function fakeLib(files: Record<string, string>) {
  const reads: string[] = [];
  return {
    reads,
    async list(path: string) {
      return Object.keys(files).map((name) => ({ path: `${path}/${name}`, type: "file" }));
    },
    async read(path: string) {
      reads.push(path);
      return files[path.split("/").pop()!];
    },
  };
}

function fakeStore() {
  const m = new Map<string, string>();
  return { m, async get(k: string) { return m.get(k) ?? null; }, async put(k: string, v: string) { m.set(k, v); } };
}

async function main() {
  const files = {
    "2026-11-27_100000_rule_aaaa.md": answer(note("ana@team.example", "2026-11-27", "Sponsor on the opening panel"), "2026-11-28", 'Marc changed the rule. It now says: "Sponsors never open a panel."'),
    "2026-11-28_100000_rule_bbbb.md": note("ana@team.example", "2026-11-28", "Title length on agendas"),
    "2026-11-28_110000_rule_cccc.md": answer(note("ben@team.example", "2026-11-28", "Ben's secret topic"), "2026-11-28", "Ben's reply"),
    "2026-11-26_090000_work_dddd.md": answer(note("ana@team.example", "2026-11-26", "Draft of the brief"), "2026-11-27 (seen in cards)"),
  };

  {
    const p = parseNote(files["2026-11-27_100000_rule_aaaa.md"], "2026-11-27_100000_rule_aaaa.md");
    assert.equal(p.from, "ana@team.example");
    assert.equal(p.note.about, "Sponsor on the opening panel");
    assert.equal(p.note.answered, "2026-11-28");
    assert.match(p.note.reply!, /Sponsors never open a panel/);
    ok("reads the sender, what it's about, the answer date and the reply");
  }
  {
    const r = await myNotes(env, fakeLib(files), "Ana@TEAM.example");
    assert.equal(r.notes.length, 3, "only Ana's three notes");
    assert.ok(r.notes.every((n) => !/Ben/.test(n.about)), "never another sender's note");
    ok("lists only the caller's own notes, matched on their sign-in");
    const all = JSON.stringify(myNotesStatus(r, "Marc"));
    assert.doesNotMatch(all, /my private reason here|Ben/, "never the note's body or anyone else's");
    assert.match(all, /waiting for Marc/);
    assert.match(all, /Marc has seen it/);
    ok("status shows waiting and answered notes, never the note's body");
  }
  {
    const store = fakeStore();
    const r = await myNotes(env, fakeLib(files), "ana@team.example");
    const first = await startHereReplies(r, "ana@team.example", "Marc", store);
    assert.match(first, /Marc answered notes you sent/);
    assert.match(first, /Sponsors never open a panel/);
    assert.match(first, /Tell them this in your first line/);
    assert.doesNotMatch(first, /Title length/, "a waiting note isn't an answer");
    const second = await startHereReplies(r, "ana@team.example", "Marc", store);
    assert.equal(second, "");
    ok("START_HERE tells each answer once, then stays quiet");
  }
  {
    const n = parseNote(answer(note("ana@team.example", "2026-11-25", "Old one"), "2026-11-26"), "2026-11-25_1_rule_e.md").note;
    assert.match(noteLine(n, "Marc"), /answered it, but no reply was written/);
    ok("answered with no reply line still tells them it was answered");
  }
  {
    const tricky = note("ana@team.example", "2026-11-27", "x").replace("- **From:** ana@team.example", "- **From:** ben@team.example");
    const r = await myNotes(env, fakeLib({ "2026-11-27_1_rule_f.md": tricky }), "ana@team.example");
    assert.equal(r.notes.length, 0);
    ok("a note stamped with someone else's sign-in is never shown");
  }
  {
    const r = await myNotes(env, { async list() { throw new Error('No folder at "private/inbox/team"'); }, async read() { return ""; } }, "ana@team.example");
    assert.equal(r.notes.length, 0);
    let threw = false;
    try {
      await myNotes(env, { async list() { throw new Error("Drive said 403"); }, async read() { return ""; } }, "ana@team.example");
    } catch {
      threw = true;
    }
    assert.ok(threw, "a failed check is an error, never 'no notes'");
    ok("no folder means no notes; a Drive error is an error");
  }
  {
    // More than 30 notes in all. Ana's note is the oldest, and Marc answers it after 35 newer
    // notes (all answered) have arrived. Her reply must still reach her.
    const many: Record<string, string> = {};
    for (let i = 0; i < 35; i++) many[`2026-11-2${i % 3}_${String(100000 + i)}_rule_m${i}.md`] = answer(note("ben@team.example", "2026-11-20", `Ben's note ${i}`), "2026-11-25");
    const old = "2026-11-02_090000_rule_old.md";
    many[old] = note("ana@team.example", "2026-11-02", "Old sponsor question");
    const lib = fakeLib(many);
    const store = fakeStore();
    let r = await myNotes(env, lib, "ana@team.example", store);
    assert.ok(lib.reads.length <= 30, "at most 30 Drive reads in one look");
    if (r.more) r = await myNotes(env, lib, "ana@team.example", store);
    assert.equal(r.notes.length, 1);
    assert.match(noteLine(r.notes[0], "Marc"), /waiting for Marc/);
    many[old] = answer(many[old], "2026-11-29", "Marc says the sponsor can open.");
    lib.reads.length = 0;
    r = await myNotes(env, lib, "ana@team.example", store);
    assert.ok(!r.more);
    assert.deepEqual(lib.reads, [`private/inbox/team/${old}`], "only the note not yet known to be answered is read");
    const told = await startHereReplies(r, "ana@team.example", "Marc", store);
    assert.match(told, /Marc says the sponsor can open/);
    assert.doesNotMatch(told, /Ben/);
    lib.reads.length = 0;
    const later = await myNotes(env, lib, "ana@team.example", store);
    assert.equal(lib.reads.length, 0, "once answered, it isn't read again");
    assert.match(JSON.stringify(myNotesStatus(later, "Marc")), /Marc says the sponsor can open/, "status still lists the answered note");
    assert.doesNotMatch(JSON.stringify(myNotesStatus(later, "Marc")), /Ben/);
    ok("over 30 notes: a reply to an old note still reaches its sender, and status keeps listing it");
  }
  console.log("\nall replies checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
