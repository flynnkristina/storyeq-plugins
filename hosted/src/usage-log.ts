// A usage log: one event per library tool call, saved as its own small file,
// usage-log/<YYYY-MM-DD>/<HH-MM-SS.mmmZ>-<random>.json (UTC), in the private drive. Each event is when, who (sign-in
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
// Each event is a new file, never an edit to a shared one, so calls made at the same moment can't
// overwrite each other. (Until 0.8.0 events were appended to one usage-log/<date>.jsonl a day by
// read-then-write, and parallel calls lost lines. Those old files stay; the summary reads both.)
// Two instances making the day's folder at the same moment can leave two folders with the same
// name: each event is still saved in one of them, later events go to the older one, and readers
// read every folder whose name starts with the date.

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
  show_review_cards: (a) => str(a?.round, 20),
  load_review_cards: (a) => str(a?.round, 20),
  save_card_answer: (a) => str(a?.card, 20),
  finish_review_cards: (a) => str(a?.round, 20),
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

// The day's folder name, by the UTC date.
export function dayFolderName(now: Date): string {
  return now.toISOString().slice(0, 10);
}

// One event's file name: the UTC time, then random characters so two events in the same
// millisecond still get different names. Sorts by time within the day's folder.
export function eventFileName(now: Date, random: string = crypto.randomUUID().replace(/-/g, "").slice(0, 12)): string {
  return `${now.toISOString().slice(11, 23).replace(/:/g, "-")}Z-${random}.json`;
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
  findFolder(parentId: string, name: string): Promise<string | undefined>; // the oldest, if several
  createFolder(parentId: string, name: string): Promise<string>;
  create(folderId: string, name: string, text: string): Promise<void>;
};

const FOLDER_MIME = "application/vnd.google-apps.folder";
const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

function driveFor(backend: DriveBackend): UsageDrive {
  const b = backend as any;
  return {
    folderId: () => b.ensureFolder([LOG_FOLDER]),
    async findFolder(parentId, name) {
      const data = await b.http({
        url: `${API}/files`,
        params: b.driveParams({
          q: `${quote(parentId)} in parents and name = ${quote(name)} and mimeType = '${FOLDER_MIME}' and trashed=false`,
          fields: "files(id)",
          orderBy: "createdTime",
          pageSize: 1,
        }),
      });
      return data?.files?.[0]?.id;
    },
    async createFolder(parentId, name) {
      const data = await b.http({
        url: `${API}/files`,
        method: "POST",
        params: { supportsAllDrives: true, fields: "id" },
        data: { name, mimeType: FOLDER_MIME, parents: [parentId] },
      });
      return data.id;
    },
    async create(folderId, name, text) {
      const boundary = `usage-${crypto.randomUUID()}`;
      const body =
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
        JSON.stringify({ name, parents: [folderId], mimeType: "application/json" }) +
        `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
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

// The day's folder id, per drive (one per Worker instance) and per date. Calls in this instance
// share one lookup, so they never make the folder twice between them. A failed lookup isn't kept.
const dayFolders = new WeakMap<UsageDrive, Map<string, Promise<string>>>();
function dayFolder(drive: UsageDrive, day: string): Promise<string> {
  let byDay = dayFolders.get(drive);
  if (!byDay) dayFolders.set(drive, (byDay = new Map()));
  const known = byDay.get(day);
  if (known) return known;
  const lookup = (async () => {
    const parent = await drive.folderId();
    const found = await drive.findFolder(parent, day);
    if (found) return found;
    const made = await drive.createFolder(parent, day);
    // Another instance may have made one at the same moment: use the older, so later events agree.
    return (await drive.findFolder(parent, day)) ?? made;
  })();
  if (byDay.size > 3) byDay.clear();
  byDay.set(day, lookup);
  lookup.catch(() => byDay!.get(day) === lookup && byDay!.delete(day));
  return lookup;
}

// A busy or briefly failing Drive gets a few more tries, spaced out with some randomness.
const RETRIES = 4;
const isBusy = (e: unknown) => /error (429|5\d\d)\b/.test(String((e as Error)?.message ?? e));
const isGone = (e: unknown) => /error 404\b/.test(String((e as Error)?.message ?? e));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Saves one event as its own new file in the day's folder.
export async function saveEvent(drive: UsageDrive, now: Date, line: string, opts: { backoffMs?: number } = {}): Promise<void> {
  const name = eventFileName(now);
  const base = opts.backoffMs ?? 250;
  const day = dayFolderName(now);
  for (let attempt = 0; ; attempt++) {
    try {
      return await drive.create(await dayFolder(drive, day), name, line);
    } catch (e) {
      // The day's folder was deleted or moved since this instance found it: look it up again, once.
      if (attempt === 0 && isGone(e)) {
        dayFolders.get(drive)?.delete(day);
        continue;
      }
      if (attempt >= RETRIES || !isBusy(e)) throw e;
      await pause(base * 2 ** attempt * (0.5 + Math.random()));
    }
  }
}

export const SAVE_TIMEOUT_MS = 20_000;

// A stuck Drive call must not keep the background work alive forever, so each save gets a limit.
function limited(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([work, stop]).finally(() => clearTimeout(timer));
}

type Deps = { drive?: UsageDrive; now?: Date; defer?: Defer; timeoutMs?: number; backoffMs?: number };

// Records one event in the background. Never throws, never waits.
export function recordUsage(env: Env, event: UsageEvent, deps: Deps = {}): Promise<void> | undefined {
  try {
    if (!usageLogOn(env)) return undefined;
    const now = deps.now ?? new Date();
    const line = eventLine(event, now);
    const drive = deps.drive ?? usageDrive(env);
    const run = limited(saveEvent(drive, now, line, { backoffMs: deps.backoffMs }), deps.timeoutMs ?? SAVE_TIMEOUT_MS).catch(() => {});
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
