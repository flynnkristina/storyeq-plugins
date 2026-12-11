#!/usr/bin/env node
// Prints a plain-English summary of the usage log for the last N days, one section per person:
// calls, days active, top files read, files written. Reads the log from Workers Analytics Engine
// through Cloudflare's SQL API.
//
//   CF_ACCOUNT_ID=... CF_USAGE_TOKEN=... node scripts/usage_summary.mjs [days]
//
// Settings come from the environment only (see README.md, "Usage log"):
//   CF_ACCOUNT_ID    the Cloudflare account the deploy runs in
//   CF_USAGE_TOKEN   an API token with "Account Analytics: Read" on that account. Never printed.
//   USAGE_DATASET    the dataset name in the deploy's wrangler config (default library_usage)
// days defaults to 7; Analytics Engine keeps about three months.

const WRITE_TOOLS = new Set(["write_library_file", "append_library_file", "edit_library_file"]);

export function buildQuery(dataset, days) {
  if (!/^[A-Za-z0-9_]+$/.test(dataset)) throw new Error("USAGE_DATASET must be letters, numbers and underscores only.");
  if (!Number.isInteger(days) || days < 1 || days > 92) throw new Error("Days must be a whole number from 1 to 92.");
  return `SELECT blob1 AS email, blob2 AS address, blob4 AS tool, blob5 AS target, blob6 AS outcome,
  toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, SUM(_sample_interval) AS calls
FROM ${dataset}
WHERE timestamp > NOW() - INTERVAL '${days}' DAY
GROUP BY email, address, tool, target, outcome, day
FORMAT JSON`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const top = (map, n) => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);

// rows: what the SQL above returns. Returns the summary as text.
export function summarise(rows, days) {
  const people = new Map();
  for (const r of rows) {
    const email = r.email || "(no email)";
    const calls = Number(r.calls) || 0;
    const p = people.get(email) ?? { calls: 0, failed: 0, days: new Set(), addresses: new Map(), tools: new Map(), reads: new Map(), writes: new Map() };
    people.set(email, p);
    p.calls += calls;
    if (r.outcome === "failed") p.failed += calls;
    p.days.add(String(r.day).slice(0, 10));
    p.addresses.set(r.address, (p.addresses.get(r.address) ?? 0) + calls);
    p.tools.set(r.tool, (p.tools.get(r.tool) ?? 0) + calls);
    if (r.tool === "read_library_file" && r.target && r.outcome === "ok") p.reads.set(r.target, (p.reads.get(r.target) ?? 0) + calls);
    if (WRITE_TOOLS.has(r.tool) && r.target && r.outcome === "ok") p.writes.set(r.target, (p.writes.get(r.target) ?? 0) + calls);
  }

  const span = plural(days, "day");
  if (people.size === 0) return `No library tool calls in the last ${span}.`;

  const total = [...people.values()].reduce((s, p) => s + p.calls, 0);
  const out = [`Library use, last ${span}: ${plural(total, "call")} from ${plural(people.size, "person", "people")}.`, ""];
  for (const [email, p] of [...people.entries()].sort((a, b) => b[1].calls - a[1].calls || a[0].localeCompare(b[0]))) {
    const where = top(p.addresses, 3).map(([a]) => a).join(", ");
    const failed = p.failed ? `, ${p.failed} didn't work` : "";
    out.push(`${email}: ${plural(p.calls, "call")} on ${plural(p.days.size, "day")} (${where})${failed}.`);
    out.push(`  Tools: ${top(p.tools, 8).map(([t, n]) => `${t} ${n}`).join(", ")}.`);
    out.push(p.reads.size ? `  Top files read: ${top(p.reads, 5).map(([f, n]) => `${f} (${n})`).join(", ")}.` : "  Read no files.");
    out.push(p.writes.size ? `  Files written: ${top(p.writes, 10).map(([f, n]) => `${f} (${n})`).join(", ")}.` : "  Wrote no files.");
    out.push("");
  }
  return out.join("\n").trimEnd();
}

async function main() {
  const account = process.env.CF_ACCOUNT_ID;
  const token = process.env.CF_USAGE_TOKEN;
  const dataset = process.env.USAGE_DATASET || "library_usage";
  const days = process.argv[2] === undefined ? 7 : Number(process.argv[2]);
  if (!account || !token) {
    console.error("Set CF_ACCOUNT_ID and CF_USAGE_TOKEN first (see README.md, \"Usage log\").");
    process.exit(2);
  }
  if (!/^[a-f0-9]{32}$/.test(account)) {
    console.error("CF_ACCOUNT_ID doesn't look like a Cloudflare account id (32 letters and numbers).");
    process.exit(2);
  }
  const query = buildQuery(dataset, days);
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: query,
  });
  const body = await res.text();
  if (!res.ok) {
    const said = body.replaceAll(token, "[token]").slice(0, 500);
    console.error(`Cloudflare refused the query (HTTP ${res.status}): ${said}`);
    process.exit(1);
  }
  let rows;
  try {
    rows = JSON.parse(body).data ?? [];
  } catch {
    console.error("Cloudflare's answer wasn't the expected JSON.");
    process.exit(1);
  }
  console.log(summarise(rows, days));
}

// Runs only when called as a script, not when the tests import it.
if (/usage_summary\.mjs$/.test(process.argv[1] ?? "")) {
  main().catch((e) => {
    console.error(`Couldn't read the usage log: ${e?.message ?? e}`);
    process.exit(1);
  });
}
