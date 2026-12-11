// A usage log: one event per library tool call, written to Workers Analytics Engine (binding
// USAGE). Each event is who (sign-in email), which address, which tool, which library path (or
// the first 100 characters of a search), and whether it worked. Never file contents, note text,
// or anything else Claude sends. If the binding isn't set, nothing is recorded. Recording can't
// break or slow a tool call: writeDataPoint doesn't wait on the network, and every error is
// swallowed.
//
// Columns, in this order (the SQL in scripts/usage_summary.mjs reads them by position):
//   index1  email
//   blob1   email      blob2  address (e.g. /team)   blob3  role (team, leader, evalbot)
//   blob4   tool       blob5  target (path, folder, search words, or note kind)
//   blob6   outcome ("ok" or "failed")
//   double1 1 if it worked, 0 if not
// The time is Analytics Engine's own `timestamp` column.

import { paths, type RoleName } from "./roles";

export const SEARCH_MAX = 100;
const PATH_MAX = 300;
const EMAIL_MAX = 96; // Analytics Engine's limit for an index

export type UsageEvent = {
  email: string;
  address: string;
  role: RoleName;
  tool: string;
  target: string;
  ok: boolean;
};

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

// What each tool's target is. Only these named fields are ever read; a tool not listed here
// records no target at all, so a new tool can't leak its arguments by accident.
const TARGETS: Record<string, (args: any) => string> = {
  library_status: () => "",
  list_library: (a) => str(a?.folder, PATH_MAX),
  read_library_file: (a) => str(a?.path, PATH_MAX),
  search_library: (a) => str(a?.query, SEARCH_MAX),
  write_library_file: (a) => str(a?.path, PATH_MAX),
  append_library_file: (a) => str(a?.path, PATH_MAX),
  edit_library_file: (a) => str(a?.path, PATH_MAX),
  send_note_to_leader: (a) => (a?.kind === "rule" || a?.kind === "work" ? `note:${a.kind}` : "note"),
};

export function targetFor(tool: string, args: unknown): string {
  try {
    return TARGETS[tool]?.(args) ?? "";
  } catch {
    return "";
  }
}

export function usageEvent(env: Env, role: RoleName, email: string, tool: string, args: unknown, ok: boolean): UsageEvent {
  let address = "";
  try {
    address = paths(env)[role];
  } catch {}
  return {
    email: str(email, EMAIL_MAX).toLowerCase(),
    address,
    role,
    tool,
    target: targetFor(tool, args),
    ok,
  };
}

export function recordUsage(env: Env, event: UsageEvent): void {
  try {
    const ds = env?.USAGE;
    if (!ds || typeof ds.writeDataPoint !== "function") return;
    ds.writeDataPoint({
      indexes: [event.email],
      blobs: [event.email, event.address, event.role, event.tool, event.target, event.ok ? "ok" : "failed"],
      doubles: [event.ok ? 1 : 0],
    });
  } catch {}
}

// Runs a tool and records one event for it. The tool's result or error passes through
// untouched; the record is made after, and never throws.
export function withUsage<A, R>(env: Env, role: RoleName, email: string, tool: string, fn: (args: A) => Promise<R>) {
  return async (args: A): Promise<R> => {
    let ok = false;
    try {
      const result = await fn(args);
      ok = true;
      return result;
    } finally {
      try {
        recordUsage(env, usageEvent(env, role, email, tool, args, ok));
      } catch {}
    }
  };
}
