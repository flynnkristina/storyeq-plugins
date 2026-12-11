// Unit checks for the usage log (src/usage-log.ts). Fake Analytics Engine binding, no network.
//   npm run test:unit
import { strict as assert } from "node:assert";
import { recordUsage, targetFor, usageEvent, withUsage, SEARCH_MAX } from "../src/usage-log";
// @ts-ignore plain JavaScript script, no types
import { buildQuery, summarise } from "../scripts/usage_summary.mjs";

const ok = (what: string) => console.log(`ok   ${what}`);

type Point = { indexes?: string[]; blobs?: string[]; doubles?: number[] };
function fakeEnv(vars: Partial<Env> = {}) {
  const points: Point[] = [];
  const env = { LEADER_PATH: "/marc", USAGE: { writeDataPoint: (p: Point) => void points.push(p) }, ...vars } as Env;
  return { env, points };
}

const SECRET = "SECRET-BODY-should-never-be-logged";

async function main() {
  // A successful read: one event, every field in its place.
  {
    const { env, points } = fakeEnv();
    const run = withUsage(env, "leader", " Leader@Example.com ", "read_library_file", async (a: { path: string }) => `body of ${a.path}`);
    assert.equal(await run({ path: "skills/INDEX.md" }), "body of skills/INDEX.md");
    assert.equal(points.length, 1);
    assert.deepEqual(points[0], {
      indexes: ["leader@example.com"],
      blobs: ["leader@example.com", "/marc", "leader", "read_library_file", "skills/INDEX.md", "ok"],
      doubles: [1],
    });
    ok("a read records email, address, role, tool, path and ok");
  }

  // A failing call: the error still reaches the caller, and the event says failed.
  {
    const { env, points } = fakeEnv();
    const run = withUsage(env, "team", "ana@team.example", "read_library_file", async () => {
      throw new Error("No file at that path");
    });
    await assert.rejects(run({ path: "private/x.md" }), /No file at that path/);
    assert.equal(points.length, 1);
    assert.equal(points[0].blobs![5], "failed");
    assert.deepEqual(points[0].doubles, [0]);
    assert.equal(points[0].blobs![1], "/team");
    ok("a failed call records failed and the tool's error passes through unchanged");
  }

  // Contents, note text and edit text are never recorded.
  {
    const { env, points } = fakeEnv();
    const calls: [string, unknown][] = [
      ["write_library_file", { path: "private/a.md", content: SECRET }],
      ["append_library_file", { path: "private/log.md", text: SECRET }],
      ["edit_library_file", { path: "private/a.md", find: SECRET, replace: SECRET }],
      ["send_note_to_leader", { kind: "rule", about: SECRET, ruleOrDoc: SECRET, reason: SECRET, link: `https://x.example/${SECRET}` }],
      ["some_future_tool", { path: SECRET, content: SECRET }],
    ];
    for (const [tool, args] of calls) await withUsage(env, "leader", "leader@example.com", tool, async () => "done")(args);
    assert.equal(points.length, calls.length);
    for (const p of points) assert.ok(!JSON.stringify(p).includes("SECRET"), `leaked: ${JSON.stringify(p)}`);
    assert.deepEqual(points.map((p) => p.blobs![4]), ["private/a.md", "private/log.md", "private/a.md", "note:rule", ""]);
    ok("file contents, appended text, edit text and note text are never recorded; an unknown tool records no target");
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

  // No binding: nothing happens, nothing throws.
  {
    const env = {} as Env;
    recordUsage(env, usageEvent(env, "team", "a@b.example", "list_library", {}, true));
    assert.equal(await withUsage(env, "team", "a@b.example", "list_library", async () => 7)({}), 7);
    recordUsage(undefined as unknown as Env, usageEvent(env, "team", "a@b.example", "list_library", {}, true));
    ok("with no USAGE binding, the tool runs and nothing is recorded");
  }

  // A broken binding never breaks the tool call, whether it worked or failed.
  {
    const env = { USAGE: { writeDataPoint: () => { throw new Error("Analytics Engine is down"); } } } as unknown as Env;
    assert.equal(await withUsage(env, "leader", "l@example.com", "read_library_file", async () => "body")({ path: "a.md" }), "body");
    await assert.rejects(
      withUsage(env, "leader", "l@example.com", "read_library_file", async () => { throw new Error("real error"); })({ path: "a.md" }),
      /real error/,
    );
    const weird = { USAGE: { writeDataPoint: "not a function" } } as unknown as Env;
    assert.equal(await withUsage(weird, "team", "a@b.example", "list_library", async () => "ok")({}), "ok");
    const badPaths = { TEAM_PATH: "/Not Valid", USAGE: { writeDataPoint: () => {} } } as unknown as Env;
    assert.equal(await withUsage(badPaths, "team", "a@b.example", "list_library", async () => "ok")({}), "ok");
    ok("a failing or malformed binding never throws into the tool call");
  }

  // The summary script: a safe query, and a plain per-person summary.
  {
    assert.match(buildQuery("library_usage", 7), /INTERVAL '7' DAY/);
    assert.throws(() => buildQuery("x; DROP", 7));
    assert.throws(() => buildQuery("library_usage", 0));
    assert.throws(() => buildQuery("library_usage", 1.5));
    assert.throws(() => buildQuery("library_usage", 93));
    const rows = [
      { email: "ana@team.example", address: "/team", tool: "read_library_file", target: "START_HERE.md", outcome: "ok", day: "2026-12-10 00:00:00", calls: 3 },
      { email: "ana@team.example", address: "/team", tool: "read_library_file", target: "skills/INDEX.md", outcome: "ok", day: "2026-12-11 00:00:00", calls: 1 },
      { email: "ana@team.example", address: "/team", tool: "read_library_file", target: "private/x.md", outcome: "failed", day: "2026-12-11 00:00:00", calls: 1 },
      { email: "leader@example.com", address: "/marc", tool: "write_library_file", target: "private/plan.md", outcome: "ok", day: "2026-12-11 00:00:00", calls: 2 },
    ];
    const text = summarise(rows, 7);
    assert.match(text, /^Library use, last 7 days: 7 calls from 2 people\./);
    assert.match(text, /ana@team\.example: 5 calls on 2 days \(\/team\), 1 didn't work\./);
    assert.match(text, /Top files read: START_HERE\.md \(3\), skills\/INDEX\.md \(1\)\./);
    assert.ok(!text.includes("private/x.md"), "a failed read isn't listed as a file read");
    assert.match(text, /leader@example\.com: 2 calls on 1 day \(\/marc\)\./);
    assert.match(text, /Files written: private\/plan\.md \(2\)\./);
    assert.equal(summarise([], 1), "No library tool calls in the last 1 day.");
    ok("the summary script builds a safe query and prints calls, days, top reads and writes per person");
  }

  console.log("all usage-log checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
