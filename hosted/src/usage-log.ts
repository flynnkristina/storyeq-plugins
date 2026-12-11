// A usage log: one event per library tool call, saved as one JSON line appended to
// usage-log/<YYYY-MM-DD>.jsonl (UTC date) in the private drive. Each event is when, who (sign-in
// email), which address, which tool, which library path (or the first 100 characters of a
// search), and whether it worked. Never file contents, edit text, note text, or anything else
// Claude sends or gets back.
//
// Off unless the deploy's vars say USAGE_LOG = "drive". It writes with the same private-drive key
// the team notes use (NOTES_KEY, or the eval bot's key), never the caller's, so a /team, leader or
// /evalbot call is logged the same way and the team's reader key never touches the private drive.
//
// Recording can't break, slow or change a tool call: it starts after the tool has run, runs in
// the background (ctx.waitUntil, passed in as `defer`), and every error is swallowed.
//
// Appends are read-then-write. Appends from one Worker instance are queued one after another,
// but two instances appending to the same file at the same moment can lose one of the two lines,
// and two instances creating the day's file at once can make two files with the same name (the
// next append goes to the older one; the summary script reads both). A lost line is accepted.

import { DriveBackend } from "../../connector/src/backends/drive.js";
import { ServiceAccountClient, parseKey } from "./google-client";
import { paths, type RoleName } from "./roles";

export const SEARCH_MAX = 100;
export const LOG_FOLDER = "usage-log";
const PATH_MAX = 300;
const EMAIL_MAX = 96;
const SCOPE_WRITE = "https://www.googleapis.com/auth/drive";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

export type UsageEvent = {
  email: string;
  address: string;
  role: RoleName;
  tool: string;
  target: string;
  ok: boolean;
};

export type Defer = (work: Promise<unknown>) => void;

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

// The log's own folder is left out of list and search results, so it doesn't clutter the
// leader's or the eval bot's view of private/. It can still be opened by its path.
const LOG_PATH = `private/${LOG_FOLDER}`;
const isLogPath = (p: unknown) => {
  const s = String(p ?? "").replace(/^\/+/, "").toLowerCase();
  return s === LOG_PATH || s.startsWith(`${LOG_PATH}/`);
};
export function hideUsageLog<T>(items: T): T {
  return (Array.isArray(items) ? items.filter((e) => !isLogPath(e?.path)) : items) as T;
}

export function usageLogOn(env: Env | undefined): boolean {
  try {
    return typeof env?.USAGE_LOG === "string" && env.USAGE_LOG.trim().toLowerCase() === "drive";
  } catch {
    return false;
  }
}

// The day's file name, by the UTC date.
export function logFileName(now: Date): string {
  return `${now.toISOString().slice(0, 10)}.jsonl`;
}

// One event as one line of JSON, newline included. Field order is fixed.
export function eventLine(event: UsageEvent, now: Date): string {
  return (
    JSON.stringify({
      time: now.toISOString(),
      email: event.email,
      address: event.address,
      role: event.role,
      tool: event.tool,
      target: event.target,
      outcome: event.ok ? "ok" : "failed",
    }) + "\n"
  );
}

// The small part of Drive the log needs. A fake stands in for it in the unit tests.
export type UsageDrive = {
  folderId(): Promise<string>;
  find(folderId: string, name: string): Promise<string | undefined>;
  read(fileId: string): Promise<string>;
  update(fileId: string, text: string): Promise<void>;
  create(folderId: string, name: string, text: string): Promise<void>;
};

const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

function driveFor(backend: DriveBackend): UsageDrive {
  const b = backend as any;
  return {
    folderId: () => b.ensureFolder([LOG_FOLDER]),
    async find(folderId, name) {
      const data = await b.http({
        url: `${API}/files`,
        params: b.driveParams({
          q: `${quote(folderId)} in parents and name = ${quote(name)} and trashed=false`,
          fields: "files(id)",
          orderBy: "createdTime",
          pageSize: 1,
        }),
      });
      return data?.files?.[0]?.id;
    },
    async read(fileId) {
      return String(await b.http({ url: `${API}/files/${fileId}`, params: { alt: "media", supportsAllDrives: true }, responseType: "text" }));
    },
    async update(fileId, text) {
      await b.http({
        url: `${UPLOAD}/files/${fileId}`,
        method: "PATCH",
        params: { uploadType: "media", supportsAllDrives: true },
        headers: { "Content-Type": "text/plain" },
        data: text,
      });
    },
    async create(folderId, name, text) {
      const boundary = `usage-${crypto.randomUUID()}`;
      const body =
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
        JSON.stringify({ name, parents: [folderId], mimeType: "text/plain" }) +
        `\r\n--${boundary}\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--${boundary}--`;
      await b.http({
        url: `${UPLOAD}/files`,
        method: "POST",
        params: { uploadType: "multipart", supportsAllDrives: true, fields: "id" },
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        data: body,
      });
    },
  };
}

let cachedDrive: UsageDrive | undefined;
function usageDrive(env: Env): UsageDrive {
  if (cachedDrive) return cachedDrive;
  if (!env.PRIVATE_DRIVE_ID) throw new Error("no private drive");
  const client = new ServiceAccountClient(parseKey(env.NOTES_KEY ?? env.EVALBOT_KEY, "usage log"), SCOPE_WRITE);
  cachedDrive = driveFor(new DriveBackend({ driveId: env.PRIVATE_DRIVE_ID, client, readOnly: false }));
  return cachedDrive;
}

export async function appendLine(drive: UsageDrive, name: string, line: string): Promise<void> {
  const folderId = await drive.folderId();
  const fileId = await drive.find(folderId, name);
  if (!fileId) return drive.create(folderId, name, line);
  const current = await drive.read(fileId);
  await drive.update(fileId, current && !current.endsWith("\n") ? `${current}\n${line}` : current + line);
}

let queue: Promise<void> = Promise.resolve();
export const APPEND_TIMEOUT_MS = 20_000;

// A stuck Drive call must not hold up the queue behind it, so each append gets a time limit.
function limited(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([work, stop]).finally(() => clearTimeout(timer));
}

type Deps = { drive?: UsageDrive; now?: Date; defer?: Defer; timeoutMs?: number };

// Records one event in the background. Never throws, never waits.
export function recordUsage(env: Env, event: UsageEvent, deps: Deps = {}): Promise<void> | undefined {
  try {
    if (!usageLogOn(env)) return undefined;
    const now = deps.now ?? new Date();
    const line = eventLine(event, now);
    const name = logFileName(now);
    const run = queue.then(() => limited(appendLine(deps.drive ?? usageDrive(env), name, line), deps.timeoutMs ?? APPEND_TIMEOUT_MS)).catch(() => {});
    queue = run;
    try {
      deps.defer?.(run);
    } catch {}
    return run;
  } catch {
    return undefined;
  }
}

// Runs a tool and records one event for it. The tool's result or error passes through
// untouched; the record is started after, in the background, and never throws.
export function withUsage<A, R>(
  env: Env,
  role: RoleName,
  email: string,
  tool: string,
  fn: (args: A) => Promise<R>,
  deps: Omit<Deps, "now"> = {},
) {
  return async (args: A): Promise<R> => {
    let ok = false;
    try {
      const result = await fn(args);
      ok = true;
      return result;
    } finally {
      try {
        recordUsage(env, usageEvent(env, role, email, tool, args, ok), deps);
      } catch {}
    }
  };
}
