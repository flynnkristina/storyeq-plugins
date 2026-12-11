// Unit checks for the usage log (src/usage-log.ts). Fake Drive, no network.
//   npm run test:unit
import { strict as assert } from "node:assert";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendLine,
  eventLine,
  hideUsageLog,
  logFileName,
  recordUsage,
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

// A fake private drive: one folder, files by name, plus a record of every call.
function fakeDrive(opts: { failOn?: string } = {}) {
  const files = new Map<string, { id: string; text: string }>();
  const calls: string[] = [];
  let n = 0;
  const fail = (op: string) => {
    calls.push(op);
    if (opts.failOn === op) throw new Error(`Drive is down (${op})`);
  };
  const drive: UsageDrive = {
    async folderId() {
      fail("folder");
      return "F";
    },
    async find(_folder, name) {
      fail("find");
      return files.get(name)?.id;
    },
    async read(id) {
      fail("read");
      return [...files.values()].find((f) => f.id === id)!.text;
    },
    async update(id, text) {
      fail("update");
      [...files.values()].find((f) => f.id === id)!.text = text;
    },
    async create(_folder, name, text) {
      fail("create");
      files.set(name, { id: `id${++n}`, text });
    },
  };
  return { drive, files, calls };
}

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

  // The file is named by the UTC date, whatever the local time.
  {
    assert.equal(logFileName(NOW), "2026-12-11.jsonl");
    assert.equal(logFileName(new Date("2026-12-12T00:00:01.000Z")), "2026-12-12.jsonl");
    assert.equal(logFileName(new Date("2026-12-11T20:30:00-05:00")), "2026-12-12.jsonl");
    ok("the day's file is usage-log/<UTC date>.jsonl");
  }

  // A successful read is appended to the day's file, created if missing; the next call appends.
  {
    const { drive, files } = fakeDrive();
    const run = withUsage(ON, "leader", "leader@example.com", "read_library_file", async (a: { path: string }) => `body of ${a.path}`, { drive });
    assert.equal(await run({ path: "skills/INDEX.md" }), "body of skills/INDEX.md");
    await recordUsage(ON, usageEvent(ON, "team", "ana@team.example", "list_library", { folder: "skills" }, true), { drive, now: NOW });
    const today = files.get(logFileName(new Date()))!;
    assert.ok(today, "today's file was created");
    if (logFileName(new Date()) === logFileName(NOW)) {
      assert.equal(lines(today.text).length, 2);
    } else {
      assert.equal(lines(files.get(logFileName(NOW))!.text)[0].tool, "list_library");
    }
    assert.equal(lines(today.text)[0].target, "skills/INDEX.md");
    ok("a call creates the day's file if missing, and later calls append to it");
  }

  // appendLine adds a missing newline before appending.
  {
    const { drive, files } = fakeDrive();
    await drive.create("F", "2026-12-11.jsonl", '{"a":1}');
    await appendLine(drive, "2026-12-11.jsonl", '{"b":2}\n');
    assert.equal(files.get("2026-12-11.jsonl")!.text, '{"a":1}\n{"b":2}\n');
    ok("an append to a file missing its last newline still gives one event per line");
  }

  // A failing call: the error still reaches the caller, and the event says failed.
  {
    const { drive, files } = fakeDrive();
    const defers: Promise<unknown>[] = [];
    const run = withUsage(ON, "team", "ana@team.example", "read_library_file", async () => {
      throw new Error("No file at that path");
    }, { drive, defer: (p) => void defers.push(p) });
    await assert.rejects(run({ path: "private/x.md" }), /No file at that path/);
    assert.equal(defers.length, 1, "the write is handed to waitUntil");
    await Promise.all(defers);
    const [line] = lines([...files.values()][0].text);
    assert.equal(line.outcome, "failed");
    assert.equal(line.address, "/team");
    ok("a failed call records failed, the tool's error passes through, and the write goes to waitUntil");
  }

  // Contents, note text and edit text are never recorded.
  {
    const { drive, files } = fakeDrive();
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
    const all = [...files.values()].map((f) => f.text).join("");
    assert.ok(!all.includes("SECRET"), `leaked: ${all}`);
    assert.deepEqual(lines(all).map((l) => l.target), ["private/a.md", "private/log.md", "private/a.md", "note:rule", ""]);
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
    for (const failOn of ["folder", "find", "read", "update", "create"]) {
      const { drive, files } = fakeDrive({ failOn });
      if (failOn === "read" || failOn === "update") files.set(logFileName(new Date()), { id: "x", text: "" });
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
    await Promise.all(later); // and the stuck write gives up after its time limit, freeing the queue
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
    const hits = [{ path: "private/usage-log/2026-12-11.jsonl" }, { path: "skills/INDEX.md" }, { path: "Private/Usage-Log/x.jsonl" }];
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
      writeFileSync(join(dir, "2026-11-01.jsonl"), ev("2026-11-01T10:00:00.000Z", "old@example.com", "/team", "list_library", "") + "\n");
      writeFileSync(join(dir, "notes.txt"), "ignored");

      assert.equal(parseLines("not json\n{}\n").length, 0);
      const rows = rowsFromFolder(dir, 7, new Date("2026-12-11T12:00:00.000Z"));
      assert.equal(rows.length, 7);
      const text = summarise(rows, 7);
      assert.match(text, /^Library use, last 7 days: 7 calls from 2 people\./);
      assert.match(text, /ana@team\.example: 5 calls on 2 days \(\/team\), 1 didn't work\./);
      assert.match(text, /Top files read: START_HERE\.md \(3\), skills\/INDEX\.md \(1\)\./);
      assert.ok(!text.includes("private/x.md"), "a failed read isn't listed as a file read");
      assert.ok(!text.includes("old@example.com"), "older than N days is left out");
      assert.match(text, /leader@example\.com: 2 calls on 1 day \(\/marc\)\./);
      assert.match(text, /Files written: private\/plan\.md \(2\)\./);
      assert.equal(summarise([], 1), "No library tool calls in the last 1 day.");
      assert.throws(() => rowsFromFolder(join(dir, "missing"), 7), /No folder/);
      assert.throws(() => rowsFromFolder(dir, 0), /whole number/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    ok("the summary script reads the day files from a folder and prints calls, days, top reads and writes per person");
  }

  console.log("all usage-log checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
