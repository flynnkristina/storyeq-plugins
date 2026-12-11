// Unit checks for the usage log (src/usage-log.ts). Fake Drive, no network.
//   npm run test:unit
import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  dayFolderName,
  eventFileName,
  eventLine,
  hideUsageLog,
  recordUsage,
  saveEvent,
  targetFor,
  usageEvent,
  usageLogOn,
  withUsage,
  SEARCH_MAX,
  type UsageDrive,
} from "../src/usage-log";
// @ts-ignore plain JavaScript script, no types
import { parseLines, rowsFromFolder, summarise } from "../scripts/usage_summary.mjs";

const ok = (what: string) => console.log(`ok   ${what}`);

// A fake private drive that behaves like Drive where it matters: two folders can share a name,
// "find" returns the oldest, and every call takes a little time, so calls made at once interleave.
// Several fakes can share one store, standing in for several Worker instances.
type Store = {
  folders: { id: string; parent: string; name: string }[];
  files: { folder: string; name: string; text: string }[];
  calls: string[];
  n: number;
};
const newStore = (): Store => ({ folders: [], files: [], calls: [], n: 0 });
const tick = (ms = Math.random() * 4) => new Promise((r) => setTimeout(r, ms));

function fakeDrive(opts: { failOn?: string; store?: Store; slow?: boolean } = {}) {
  const store = opts.store ?? newStore();
  const step = async (op: string) => {
    store.calls.push(op);
    if (opts.slow) await tick();
    if (opts.failOn === op) throw new Error(`Drive is down (${op})`);
  };
  const drive: UsageDrive = {
    async folderId() {
      await step("folder");
      return "LOG";
    },
    async findFolder(parent, name) {
      await step("findFolder");
      return store.folders.find((f) => f.parent === parent && f.name === name)?.id;
    },
    async createFolder(parent, name) {
      await step("createFolder");
      const id = `folder${++store.n}`;
      store.folders.push({ id, parent, name });
      return id;
    },
    async create(folder, name, text) {
      await step("create");
      store.files.push({ folder, name, text });
    },
  };
  return { drive, store, calls: store.calls };
}

const allText = (store: Store) => store.files.map((f) => f.text).join("");

const ON = { USAGE_LOG: "drive", LEADER_PATH: "/marc" } as unknown as Env;
const NOW = new Date("2026-12-11T23:59:30.000Z");
const SECRET = "SECRET-BODY-should-never-be-logged";
const lines = (text: string) => text.trim().split("\n").map((l) => JSON.parse(l));

async function main() {
  // The line format: one JSON object per line, fixed fields, newline at the end.
  {
    const e = usageEvent(ON, "leader", " Leader@Example.com ", "read_library_file", { path: "skills/INDEX.md" }, true);
    const line = eventLine(e, NOW);
    assert.ok(line.endsWith("\n") && line.indexOf("\n") === line.length - 1, "exactly one line");
    assert.equal(
      line,
      '{"time":"2026-12-11T23:59:30.000Z","email":"leader@example.com","address":"/marc","role":"leader","tool":"read_library_file","target":"skills/INDEX.md","outcome":"ok"}\n',
    );
    assert.equal(JSON.parse(eventLine({ ...e, ok: false }, NOW)).outcome, "failed");
    ok("each event is one JSON line: time, email, address, role, tool, target, outcome");
  }

  // The day's folder is named by the UTC date; each event's file by the UTC time plus random letters.
  {
    assert.equal(dayFolderName(NOW), "2026-12-11");
    assert.equal(dayFolderName(new Date("2026-12-12T00:00:01.000Z")), "2026-12-12");
    assert.equal(dayFolderName(new Date("2026-12-11T20:30:00-05:00")), "2026-12-12");
    assert.equal(eventFileName(NOW, "a1b2c3"), "23-59-30.000Z-a1b2c3.json");
    const a = eventFileName(NOW), b = eventFileName(NOW);
    assert.match(a, /^23-59-30\.000Z-[0-9a-f]{12}\.json$/);
    assert.notEqual(a, b, "two events in the same millisecond get different names");
    ok("each event is its own file: usage-log/<UTC date>/<HH-MM-SS.mmmZ>-<random>.json");
  }

  // A call makes the day's folder if missing and saves its own file there; the next call adds
  // another file to the same folder. Nothing is ever read back or rewritten.
  {
    const { drive, store } = fakeDrive();
    const defers: Promise<unknown>[] = [];
    assert.equal(await withUsage(ON, "leader", "leader@example.com", "read_library_file", async (a: { path: string }) => `body of ${a.path}`, { drive, defer: (p) => void defers.push(p) })({ path: "skills/INDEX.md" }), "body of skills/INDEX.md");
    await Promise.all(defers);
    await recordUsage(ON, usageEvent(ON, "team", "ana@team.example", "list_library", { folder: "skills" }, true), { drive, now: NOW });
    await recordUsage(ON, usageEvent(ON, "team", "ana@team.example", "list_library", { folder: "rules" }, true), { drive, now: NOW });
    const today = store.folders.find((f) => f.name === dayFolderName(new Date()))!;
    assert.ok(today, "today's folder was made");
    assert.equal(store.files.filter((f) => f.folder === today.id).map((f) => JSON.parse(f.text))[0].target, "skills/INDEX.md");
    const day = store.folders.filter((f) => f.name === "2026-12-11");
    assert.equal(day.length, 1, "one folder for the day, however many events");
    const inDay = store.files.filter((f) => f.folder === day[0].id);
    assert.deepEqual(inDay.map((f) => JSON.parse(f.text).target).filter((t) => t !== "skills/INDEX.md"), ["skills", "rules"]);
    assert.ok(inDay.every((f) => f.text.endsWith("\n") && f.text.indexOf("\n") === f.text.length - 1), "one JSON line per file");
    assert.ok(!store.calls.some((c) => c === "read" || c === "update"), "nothing is read back or rewritten");
    ok("a call makes the day's folder if missing and saves a new file; later calls add files beside it");
  }

  // Many calls at the same moment, from several Worker instances, the day's folder not yet made:
  // every event survives, exactly once. The same fake drive loses lines with read-then-write.
  {
    const store = newStore();
    const instances = Array.from({ length: 5 }, () => fakeDrive({ store, slow: true }).drive);
    const N = 60;
    const defers: Promise<unknown>[] = [];
    const results = await Promise.all(
      Array.from({ length: N }, (_, i) =>
        withUsage(ON, "team", `p${i % 4}@team.example`, "read_library_file", async (a: { path: string }) => a.path, {
          drive: instances[i % instances.length],
          defer: (p) => void defers.push(p),
        })({ path: `files/${i}.md` }),
      ),
    );
    assert.equal(results.length, N);
    await Promise.all(defers);
    const targets = store.files.map((f) => JSON.parse(f.text).target).sort();
    assert.deepEqual(targets, Array.from({ length: N }, (_, i) => `files/${i}.md`).sort(), "every event saved exactly once");
    assert.equal(new Set(store.files.map((f) => f.name)).size, N, "every file has its own name");
    const dayIds = new Set(store.folders.filter((f) => f.name === dayFolderName(new Date())).map((f) => f.id));
    assert.ok(store.files.every((f) => dayIds.has(f.folder)), "every file is in a folder named for the day");

    // The four calls from the first real test (11 Dec), at once: all four are kept.
    const four = newStore();
    const d = fakeDrive({ store: four, slow: true }).drive;
    const calls: [string, unknown][] = [
      ["read_library_file", { path: "START_HERE.md" }],
      ["read_library_file", { path: "ALWAYS.md" }],
      ["read_library_file", { path: "skills/INDEX.md" }],
      ["library_status", {}],
    ];
    await Promise.all(calls.map(([tool, args]) => recordUsage(ON, usageEvent(ON, "leader", "l@example.com", tool, args, true), { drive: d, now: NOW })));
    assert.deepEqual(four.files.map((f) => JSON.parse(f.text).target).sort(), ["", "ALWAYS.md", "START_HERE.md", "skills/INDEX.md"]);
    assert.equal(four.folders.length, 1, "one instance makes the day's folder once, even for calls at once");

    // Control: the old way (read the day file, add a line, write it back) on the same timing.
    let shared = "";
    const naive = async (line: string) => {
      const current = shared;
      await tick(1);
      shared = current + line;
    };
    await Promise.all(Array.from({ length: 10 }, (_, i) => naive(`${i}\n`)));
    assert.ok(shared.trim().split("\n").length < 10, "the old way loses lines under the same timing");
    ok(`${N} calls at once from 5 instances: all ${N} events saved exactly once (the old read-then-write kept ${shared.trim().split("\n").length} of 10)`);
  }

  // Two instances making the day's folder at the same moment: both folders keep their events, the
  // later events go to the older folder, and the summary script reads both.
  {
    const store = newStore();
    const a = fakeDrive({ store }).drive;
    const b = fakeDrive({ store }).drive;
    // Both look before either makes the folder.
    const gate: UsageDrive = { ...b, findFolder: async () => (store.calls.push("findFolder"), undefined) };
    await Promise.all([
      recordUsage(ON, usageEvent(ON, "team", "a@x.example", "list_library", { folder: "one" }, true), { drive: a, now: NOW }),
      recordUsage(ON, usageEvent(ON, "team", "b@x.example", "list_library", { folder: "two" }, true), { drive: gate, now: NOW }),
    ]);
    assert.equal(store.folders.filter((f) => f.name === "2026-12-11").length, 2, "two folders share the day's name");
    await recordUsage(ON, usageEvent(ON, "team", "c@x.example", "list_library", { folder: "three" }, true), { drive: fakeDrive({ store }).drive, now: NOW });
    const older = store.folders[0].id;
    assert.equal(store.files.find((f) => JSON.parse(f.text).target === "three")!.folder, older, "a later event goes to the older folder");
    assert.deepEqual(store.files.map((f) => JSON.parse(f.text).target).sort(), ["one", "three", "two"]);
    // As Google Drive for desktop would show it: the second folder with a suffix.
    const dir = mkdtempSync(join(tmpdir(), "usage-log-"));
    try {
      store.folders.forEach((f, i) => mkdirSync(join(dir, i === 0 ? f.name : `${f.name} (1)`)));
      for (const f of store.files) {
        const i = store.folders.findIndex((x) => x.id === f.folder);
        writeFileSync(join(dir, i === 0 ? "2026-12-11" : "2026-12-11 (1)", f.name), f.text);
      }
      assert.equal(rowsFromFolder(dir, 1, new Date("2026-12-12T00:00:00.000Z")).length, 3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    ok("two instances making the day's folder at once lose nothing; later events go to the older folder");
  }

  // A busy Drive (429 or 5xx) gets a few more tries; any other error is not retried.
  {
    const { drive, store } = fakeDrive();
    let busy = 2;
    const flaky: UsageDrive = { ...drive, create: async (f, n, t) => { if (busy-- > 0) throw new Error("Google Drive error 503: backend error"); return drive.create(f, n, t); } };
    await saveEvent(flaky, NOW, '{"x":1}\n', { backoffMs: 1 });
    assert.equal(store.files.length, 1);
    let tries = 0;
    const refused: UsageDrive = { ...drive, create: async () => { tries++; throw new Error("Google refused this (no access)"); } };
    await assert.rejects(saveEvent(refused, NOW, '{"x":1}\n', { backoffMs: 1 }), /refused/);
    assert.equal(tries, 1);
    let always = 0;
    const down: UsageDrive = { ...drive, create: async () => { always++; throw new Error("Google Drive error 429: rate limit"); } };
    await assert.rejects(saveEvent(down, NOW, '{"x":1}\n', { backoffMs: 1 }), /429/);
    assert.equal(always, 5, "five tries in all, then it gives up quietly");
    // The day's folder deleted while an instance still knows it: found or made again, once.
    const moved = newStore();
    const md = fakeDrive({ store: moved }).drive;
    await saveEvent(md, NOW, '{"n":1}\n', { backoffMs: 1 });
    moved.folders.length = 0;
    // Same drive object as the first save (it keys the cache), with a create that knows deleted folders.
    const realCreate = md.create;
    md.create = async (f, n, t) => {
      if (!moved.folders.some((x) => x.id === f)) throw new Error("Google Drive error 404: File not found");
      return realCreate(f, n, t);
    };
    await saveEvent(md, NOW, '{"n":2}\n', { backoffMs: 1 });
    assert.equal(moved.folders.length, 1);
    assert.equal(moved.files.filter((f) => f.folder === moved.folders[0].id).length, 1, "the event after the deletion is saved in the new folder");
    ok("a busy drive is retried up to five times with spaced, jittered waits; a refusal is not retried; a deleted day folder is made again");
  }

  // A failing call: the error still reaches the caller, and the event says failed.
  {
    const { drive, store } = fakeDrive();
    const defers: Promise<unknown>[] = [];
    const run = withUsage(ON, "team", "ana@team.example", "read_library_file", async () => {
      throw new Error("No file at that path");
    }, { drive, defer: (p) => void defers.push(p) });
    await assert.rejects(run({ path: "private/x.md" }), /No file at that path/);
    assert.equal(defers.length, 1, "the write is handed to waitUntil");
    await Promise.all(defers);
    const [line] = lines(allText(store));
    assert.equal(line.outcome, "failed");
    assert.equal(line.address, "/team");
    ok("a failed call records failed, the tool's error passes through, and the write goes to waitUntil");
  }

  // Contents, note text and edit text are never recorded.
  {
    const { drive, store } = fakeDrive();
    const defers: Promise<unknown>[] = [];
    const calls: [string, unknown][] = [
      ["write_library_file", { path: "private/a.md", content: SECRET }],
      ["append_library_file", { path: "private/log.md", text: SECRET }],
      ["edit_library_file", { path: "private/a.md", find: SECRET, replace: SECRET }],
      ["send_note_to_leader", { kind: "rule", about: SECRET, ruleOrDoc: SECRET, reason: SECRET, link: `https://x.example/${SECRET}` }],
      ["some_future_tool", { path: SECRET, content: SECRET }],
    ];
    for (const [tool, args] of calls)
      await withUsage(ON, "leader", "leader@example.com", tool, async () => `result ${SECRET}`, { drive, defer: (p) => void defers.push(p) })(args);
    await Promise.all(defers);
    const all = allText(store);
    assert.ok(!all.includes("SECRET"), `leaked: ${all}`);
    assert.ok(!store.files.some((f) => f.name.includes("SECRET")), "nor in a file name");
    assert.deepEqual(lines(all).map((l) => l.target).sort(), ["", "note:rule", "private/a.md", "private/a.md", "private/log.md"]);
    ok("file contents, appended text, edit text, note text and results are never recorded; an unknown tool records no target");
  }

  // Search words are cut to 100 characters; list records the folder; status records nothing.
  {
    const long = "word ".repeat(60);
    assert.equal(targetFor("search_library", { query: long, limit: 5 }).length <= SEARCH_MAX, true);
    assert.equal(targetFor("search_library", { query: "sponsor placement" }), "sponsor placement");
    assert.equal(targetFor("list_library", { folder: "skills" }), "skills");
    assert.equal(targetFor("list_library", {}), "");
    assert.equal(targetFor("library_status", { anything: SECRET }), "");
    assert.equal(targetFor("read_library_file", null), "");
    assert.equal(targetFor("search_library", { query: 42 }), "");
    ok("search words are cut to 100 characters; odd arguments give an empty target");
  }

  // Default addresses when the deploy sets none.
  {
    const e = usageEvent({} as Env, "evalbot", "bot@example.com", "list_library", { folder: "private" }, true);
    assert.equal(e.address, "/evalbot");
    assert.equal(e.target, "private");
    ok("the address comes from the deploy's settings, with the usual defaults");
  }

  // Off when USAGE_LOG is absent or anything other than "drive": no Drive call at all.
  {
    assert.equal(usageLogOn({} as Env), false);
    assert.equal(usageLogOn({ USAGE_LOG: "" } as unknown as Env), false);
    assert.equal(usageLogOn({ USAGE_LOG: "analytics" } as unknown as Env), false);
    assert.equal(usageLogOn(undefined), false);
    assert.equal(usageLogOn({ USAGE_LOG: " Drive " } as unknown as Env), true);
    const { drive, calls } = fakeDrive();
    const defers: Promise<unknown>[] = [];
    const off = {} as Env;
    assert.equal(await withUsage(off, "team", "a@b.example", "list_library", async () => 7, { drive, defer: (p) => void defers.push(p) })({}), 7);
    assert.equal(recordUsage(off, usageEvent(off, "team", "a@b.example", "list_library", {}, true), { drive }), undefined);
    recordUsage(undefined as unknown as Env, usageEvent(off, "team", "a@b.example", "list_library", {}, true), { drive });
    assert.equal(calls.length, 0);
    assert.equal(defers.length, 0);
    ok("with no USAGE_LOG = \"drive\", the tool runs and Drive is never called");
  }

  // A broken drive never breaks the tool call, whether it worked or failed, at any step.
  {
    for (const failOn of ["folder", "findFolder", "createFolder", "create"]) {
      const { drive } = fakeDrive({ failOn });
      const defers: Promise<unknown>[] = [];
      const deps = { drive, defer: (p: Promise<unknown>) => void defers.push(p) };
      assert.equal(await withUsage(ON, "leader", "l@example.com", "read_library_file", async () => "body", deps)({ path: "a.md" }), "body");
      await assert.rejects(
        withUsage(ON, "leader", "l@example.com", "read_library_file", async () => { throw new Error("real error"); }, deps)({ path: "a.md" }),
        /real error/,
      );
      await Promise.all(defers); // the background work settles quietly
    }
    // No private drive, no key, a bad path setting, a throwing waitUntil: all swallowed.
    const noDrive = { USAGE_LOG: "drive" } as unknown as Env;
    assert.equal(await withUsage(noDrive, "team", "a@b.example", "list_library", async () => "ok")({}), "ok");
    const badPaths = { USAGE_LOG: "drive", TEAM_PATH: "/Not Valid" } as unknown as Env;
    const { drive } = fakeDrive();
    assert.equal(await withUsage(badPaths, "team", "a@b.example", "list_library", async () => "ok", { drive })({}), "ok");
    const throwingDefer = () => { throw new Error("no ctx"); };
    assert.equal(await withUsage(ON, "team", "a@b.example", "list_library", async () => "ok", { drive, defer: throwingDefer })({}), "ok");
    // A drive that never answers doesn't hold the tool call up.
    const stuck: UsageDrive = { ...drive, folderId: () => new Promise<string>(() => {}) };
    const t0 = Date.now();
    const later: Promise<unknown>[] = [];
    assert.equal(await withUsage(ON, "team", "a@b.example", "list_library", async () => "fast", { drive: stuck, timeoutMs: 50, defer: (p) => void later.push(p) })({}), "fast");
    assert.ok(Date.now() - t0 < 40, "the tool call didn't wait for the drive");
    await Promise.all(later); // and the stuck write gives up after its time limit
    await recordUsage(ON, usageEvent(ON, "team", "a@b.example", "list_library", {}, true), { drive, now: NOW });
    ok("a failing, missing or stuck drive, or a failing waitUntil, never throws into or slows the tool call");
  }

  // The log's own folder is left out of private/ listings and search results.
  {
    const listing = [
      { path: "private/inbox", type: "folder" },
      { path: "private/usage-log", type: "folder" },
      { path: "private/usage-log-notes.md", type: "file" },
    ];
    assert.deepEqual(hideUsageLog(listing).map((e: { path: string }) => e.path), ["private/inbox", "private/usage-log-notes.md"]);
    const hits = [{ path: "private/usage-log/2026-12-11/10-00-00.000Z-a1b2c3d4e5f6.json" }, { path: "private/usage-log/2026-12-10.jsonl" }, { path: "skills/INDEX.md" }, { path: "Private/Usage-Log/x.jsonl" }];
    assert.deepEqual(hideUsageLog(hits).map((h: { path: string }) => h.path), ["skills/INDEX.md"]);
    assert.equal(hideUsageLog("not a list"), "not a list");
    ok("list and search for the leader and the eval bot skip private/usage-log/");
  }

  // The summary script: reads .jsonl files from a folder and prints per person.
  {
    const dir = mkdtempSync(join(tmpdir(), "usage-log-"));
    try {
      const ev = (time: string, email: string, address: string, tool: string, target: string, outcome = "ok") =>
        JSON.stringify({ time, email, address, role: "x", tool, target, outcome });
      writeFileSync(
        join(dir, "2026-12-10.jsonl"),
        [
          ev("2026-12-10T09:00:00.000Z", "ana@team.example", "/team", "read_library_file", "START_HERE.md"),
          ev("2026-12-10T09:01:00.000Z", "ana@team.example", "/team", "read_library_file", "START_HERE.md"),
          ev("2026-12-10T09:02:00.000Z", "ana@team.example", "/team", "read_library_file", "START_HERE.md"),
          "not json",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(dir, "2026-12-11.jsonl"),
        [
          ev("2026-12-11T10:00:00.000Z", "ana@team.example", "/team", "read_library_file", "skills/INDEX.md"),
          ev("2026-12-11T10:01:00.000Z", "ana@team.example", "/team", "read_library_file", "private/x.md", "failed"),
          ev("2026-12-11T11:00:00.000Z", "leader@example.com", "/marc", "write_library_file", "private/plan.md"),
        ].join("\n") + "\n",
      );
      // A same-name copy Drive made when two writes created the file at once.
      writeFileSync(join(dir, "2026-12-11 (1).jsonl"), ev("2026-12-11T11:05:00.000Z", "leader@example.com", "/marc", "write_library_file", "private/plan.md") + "\n");
      // The new layout: a folder per day, a file per event, beside the old day files.
      mkdirSync(join(dir, "2026-12-11"));
      writeFileSync(join(dir, "2026-12-11", "12-00-00.000Z-aaaaaaaaaaaa.json"), ev("2026-12-11T12:00:00.000Z", "ana@team.example", "/team", "read_library_file", "START_HERE.md") + "\n");
      writeFileSync(join(dir, "2026-12-11", "12-00-00.000Z-bbbbbbbbbbbb.json"), ev("2026-12-11T12:00:00.000Z", "leader@example.com", "/marc", "read_library_file", "ALWAYS.md") + "\n");
      writeFileSync(join(dir, "2026-12-11", ".DS_Store"), "x");
      writeFileSync(join(dir, "2026-12-11", "notes.txt"), "ignored");
      mkdirSync(join(dir, "2026-12-11 (1)"));
      writeFileSync(join(dir, "2026-12-11 (1)", "12-01-00.000Z-cccccccccccc.json"), ev("2026-12-11T12:01:00.000Z", "leader@example.com", "/marc", "library_status", "") + "\n");
      mkdirSync(join(dir, "2026-11-02"));
      writeFileSync(join(dir, "2026-11-02", "10-00-00.000Z-dddddddddddd.json"), ev("2026-11-02T10:00:00.000Z", "old@example.com", "/team", "list_library", "") + "\n");
      writeFileSync(join(dir, "2026-11-01.jsonl"), ev("2026-11-01T10:00:00.000Z", "old@example.com", "/team", "list_library", "") + "\n");
      writeFileSync(join(dir, "notes.txt"), "ignored");

      assert.equal(parseLines("not json\n{}\n").length, 0);
      const rows = rowsFromFolder(dir, 7, new Date("2026-12-11T12:00:00.000Z"));
      assert.equal(rows.length, 10);
      const text = summarise(rows, 7);
      assert.match(text, /^Library use, last 7 days: 10 calls from 2 people\./);
      assert.match(text, /ana@team\.example: 6 calls on 2 days \(\/team\), 1 didn't work\./);
      assert.match(text, /Top files read: START_HERE\.md \(4\), skills\/INDEX\.md \(1\)\./);
      assert.ok(!text.includes("private/x.md"), "a failed read isn't listed as a file read");
      assert.ok(!text.includes("old@example.com"), "older than N days is left out");
      assert.match(text, /leader@example\.com: 4 calls on 1 day \(\/marc\)\./);
      assert.match(text, /Files written: private\/plan\.md \(2\)\./);
      assert.equal(summarise([], 1), "No library tool calls in the last 1 day.");
      assert.throws(() => rowsFromFolder(join(dir, "missing"), 7), /No folder/);
      assert.throws(() => rowsFromFolder(dir, 0), /whole number/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    ok("the summary script reads old day files and new day folders alike and prints calls, days, top reads and writes per person");
  }

  console.log("all usage-log checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
