#!/usr/bin/env node
// Prints a plain-English summary of the usage log for the last N days, one section per person:
// calls, days active, top files read, files written. Reads the usage-log folder on this computer,
// e.g. the private drive as Google Drive for desktop shows it, in either layout:
//   usage-log/<date>/<time>-<random>.json   one file per event (from 0.9.0)
//   usage-log/<date>.jsonl                  one file per day, one event per line (0.7.0 to 0.8.0)
//
//   node scripts/usage_summary.mjs "<folder>" [days]
//
// folder  the usage-log folder (Google Drive for desktop shows shared drives under
//         ~/Library/CloudStorage/GoogleDrive-<account>/Shared drives/). Or set USAGE_LOG_FOLDER.
// days    how far back to look, a whole number from 1 to 366, default 7.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const WRITE_TOOLS = new Set(["write_library_file", "append_library_file", "edit_library_file"]);
const DAY_MS = 24 * 60 * 60 * 1000;

// One event per line; anything that isn't a whole event is skipped.
export function parseLines(text) {
  const events = [];
  for (const line of String(text).split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e.time === "string" && typeof e.tool === "string" && !Number.isNaN(Date.parse(e.time))) events.push(e);
    } catch {}
  }
  return events;
}

// The files that hold one day's events: the old day file, and every file in the day's folder.
// A same-name copy Drive makes ("2026-12-11 (1).jsonl", or a second "2026-12-11" folder shown with
// a suffix) is read too, since its name still starts with the date.
function dayFiles(folder, name) {
  const path = join(folder, name);
  const stat = statSync(path);
  if (stat.isFile()) return name.endsWith(".jsonl") ? [path] : [];
  if (!stat.isDirectory()) return [];
  return readdirSync(path)
    .filter((f) => !f.startsWith(".") && /\.jsonl?$/.test(f))
    .sort()
    .map((f) => join(path, f))
    .filter((f) => statSync(f).isFile());
}

// The rows summarise() reads, from every day file or day folder with events in the last `days` days.
export function rowsFromFolder(folder, days, now = new Date()) {
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new Error("Days must be a whole number from 1 to 366.");
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`No folder at "${folder}".`);
  const since = now.getTime() - days * DAY_MS;
  const firstDay = new Date(since).toISOString().slice(0, 10);
  const rows = [];
  for (const name of readdirSync(folder).sort()) {
    const day = /^(\d{4}-\d{2}-\d{2})/.exec(name)?.[1];
    if (!day || day < firstDay) continue;
    for (const file of dayFiles(folder, name)) {
      for (const e of parseLines(readFileSync(file, "utf8"))) {
        if (Date.parse(e.time) < since) continue;
        rows.push({ email: e.email, address: e.address, tool: e.tool, target: e.target, outcome: e.outcome, day: e.time.slice(0, 10), calls: 1 });
      }
    }
  }
  return rows;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const top = (map, n) => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);

// rows: { email, address, tool, target, outcome, day, calls }. Returns the summary as text.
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

function main() {
  const args = process.argv.slice(2);
  let folder = process.env.USAGE_LOG_FOLDER ?? "";
  let days = 7;
  if (args.length && !/^\d+$/.test(args[0])) folder = args.shift();
  if (args.length) days = Number(args[0]);
  if (!folder) throw new Error('Give the usage-log folder: node scripts/usage_summary.mjs "<folder>" [days]');
  folder = folder.replace(/^~(?=\/|$)/, homedir());
  console.log(summarise(rowsFromFolder(folder, days), days));
}

// Runs only when called as a script, not when the tests import it.
if (/usage_summary\.mjs$/.test(process.argv[1] ?? "")) {
  try {
    main();
  } catch (e) {
    console.error(`Couldn't read the usage log: ${e?.message ?? e}`);
    process.exit(1);
  }
}
