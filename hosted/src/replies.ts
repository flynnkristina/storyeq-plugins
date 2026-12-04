// Telling a team member what the leader said about their note.
//
// A note sent with send_note_to_leader is answered once its first line starts "Answered:"
// (the leader's cards and debrief skills add it). The line after it can be "Reply to the sender:"
// followed by what the leader agreed the sender may hear. This finds the caller's own answered
// notes, so their Claude can tell them at the start of a chat, and library_status can list them.
//
// What it can't do, by construction:
//   - show anyone else's note: a note counts only if its "From:" line, which the library stamps
//     from the sender's sign-in, is exactly the caller's sign-in;
//   - show what a note says: it returns the note's "what it's about" line (the sender's own words),
//     the dates and the reply line. Never the leader's private reasons, never the rest of the note;
//   - change anything: it only lists and reads. Which replies were already shown, and which notes
//     are already answered, is kept in the worker's own store, not in the leader's drive.
//
// Answered notes stay in the folder, so it only grows. Reading every note on every chat start would
// cost two Drive calls a note, and reading only the newest few let older notes drop out of sight.
// So once a note is seen answered, the few facts needed here (sender, what it's about, the dates
// and the reply) are kept in the worker's store and that note isn't read again. Each look reads only
// notes not yet known to be answered, newest first, at most MAX_READS of them; any left over are
// read on the next look. scanNotes is shared with the leader's "notes waiting" count.

import { DriveBackend } from "../../connector/src/backends/drive.js";
import { ServiceAccountClient, parseKey } from "./google-client";
import { notesFolder, type Counter } from "./team-notes";
import type { NotesLister } from "./waiting-notes";

const MAX_READS = 30;
const TOLD_DAYS = 120;
const INDEX_DAYS = 30;

export type MyNote = {
  file: string;
  sent?: string;
  about: string;
  answered?: string;
  reply?: string;
};

const UNSAFE = new RegExp("[\\u0000-\\u001f\\u007f\\u0085\\u2028\\u2029\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff]+", "g");
const clean = (s: string, max: number) => s.replace(UNSAFE, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function parseNote(body: string, file: string): { from?: string; note: MyNote } {
  const lines = body.replace(/^\ufeff/, "").split(/\r?\n/);
  const firstIdx = lines.findIndex((l) => l.trim() !== "");
  const top: string[] = [];
  let answered: string | undefined;
  let reply: string | undefined;
  if (firstIdx >= 0 && /^\s*answered:/i.test(lines[firstIdx])) {
    answered = clean(lines[firstIdx].replace(/^\s*answered:\s*/i, ""), 80) || "yes";
    // The reply, if any, sits in the lines right under "Answered:", above the note's own heading.
    for (const l of lines.slice(firstIdx + 1)) {
      if (/^\s*#/.test(l)) break;
      top.push(l);
    }
    const r = top.find((l) => /^\s*reply to the sender:/i.test(l));
    if (r) reply = clean(r.replace(/^\s*reply to the sender:\s*/i, ""), 600) || undefined;
  }
  const fromLine = lines.find((l) => /^\s*-\s*\*\*From:\*\*/.test(l));
  const from = fromLine?.match(/\*\*From:\*\*\s*([^\s(]+)/)?.[1]?.trim().toLowerCase();
  const aboutLine = lines.find((l) => /^\s*>\s*What it's about:/.test(l));
  const about = clean(aboutLine?.replace(/^\s*>\s*What it's about:\s*/, "") ?? "", 200) || "your note";
  const sent = file.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  return { from, note: { file, sent, about, answered, reply } };
}

type Settled = { from?: string; sent?: string; about: string; answered: string; reply?: string };
export type Scan = { notes: { from?: string; note: MyNote }[]; unchecked: number };
type Store = Pick<Counter, "get" | "put">;

const indexKey = (folder: string) => `answered-notes:v1:${folder}`;
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

// Every note in the folder, newest first: answered ones from the store where known, the rest read.
export async function scanNotes(env: Env, lib: NotesLister, store?: Store): Promise<Scan> {
  const folder = `private/${notesFolder(env).join("/")}`;
  let entries: { path: string; type: string }[];
  try {
    entries = await lib.list(folder);
  } catch (e) {
    // No folder yet means no team note has ever been sent.
    if (/No folder at/i.test((e as Error)?.message ?? "")) return { notes: [], unchecked: 0 };
    throw e;
  }
  const paths = entries
    .filter((e) => e.type === "file" && e.path.toLowerCase().endsWith(".md"))
    .map((e) => e.path)
    .sort()
    .reverse();

  let index: Record<string, Settled> = {};
  if (store) {
    try {
      const saved = JSON.parse((await store.get(indexKey(folder))) ?? "{}");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) index = saved;
    } catch {
      // A store that can't be read only means more notes are read this time.
    }
  }

  const notes: Scan["notes"] = [];
  const kept: Record<string, Settled> = {};
  let reads = 0;
  let unchecked = 0;
  let added = false;
  for (const path of paths) {
    const file = path.split("/").pop()!;
    const known = own(index, file) ? index[file] : undefined;
    if (known && typeof known.answered === "string" && typeof known.about === "string") {
      kept[file] = known;
      notes.push({ from: known.from, note: { file, sent: known.sent, about: known.about, answered: known.answered, reply: known.reply } });
      continue;
    }
    if (reads >= MAX_READS) {
      unchecked++;
      continue;
    }
    reads++;
    const parsed = parseNote(await lib.read(path), file);
    notes.push(parsed);
    if (parsed.note.answered) {
      const { sent, about, answered, reply } = parsed.note;
      kept[file] = { from: parsed.from, sent, about, answered, reply };
      added = true;
    }
  }
  const dropped = Object.keys(index).some((f) => !own(kept, f));
  if (store && (added || dropped)) {
    try {
      await store.put(indexKey(folder), JSON.stringify(kept), { expirationTtl: INDEX_DAYS * 24 * 60 * 60 });
    } catch {
      // Not remembering only means those notes are read again next time.
    }
  }
  return { notes, unchecked };
}

export async function myNotes(env: Env, lib: NotesLister, email: string, store: Store | undefined = env.OAUTH_KV): Promise<{ notes: MyNote[]; more: boolean }> {
  const me = (email ?? "").trim().toLowerCase();
  if (!me || (me.match(/@/g) ?? []).length !== 1) throw new Error("Couldn't tell who is signed in.");
  const scan = await scanNotes(env, lib, store);
  return { notes: scan.notes.filter((n) => n.from === me).map((n) => n.note), more: scan.unchecked > 0 };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const nice = (day?: string) => {
  if (!day) return "an earlier day";
  const [, m, d] = day.split("-").map(Number);
  return m && d ? `${d} ${MONTHS[m - 1]}` : day;
};

export function replyText(n: MyNote, leader: string): string {
  if (n.reply) return n.reply;
  if (/\bseen\b/i.test(n.answered ?? "")) return `${leader} has seen it.`;
  return `${leader} has answered it, but no reply was written for you.`;
}

export function noteLine(n: MyNote, leader: string): string {
  const head = `Your note from ${nice(n.sent)} ("${n.about}")`;
  return n.answered ? `${head}: ${replyText(n, leader)}` : `${head}: waiting for ${leader}.`;
}

// For library_status: every note of theirs that was checked, waiting or answered.
export function myNotesStatus(r: { notes: MyNote[]; more: boolean }, leader: string): string[] | string {
  const more = `Some older notes from the team weren't checked this time; they're checked on the next look.`;
  if (!r.notes.length) return r.more ? `You have no notes to ${leader} among the ones checked. ${more}` : `You have no notes to ${leader}.`;
  const lines = r.notes.map((n) => noteLine(n, leader));
  if (r.more) lines.push(more);
  return lines;
}

const toldKey = (email: string, file: string) => `told-reply:${email.trim().toLowerCase()}:${file}`;

// Added to the bottom of START_HERE.md when a team member's Claude reads it: the answers they
// haven't been told yet. Each answer is told once; library_status still lists them all after.
export async function startHereReplies(r: { notes: MyNote[] }, email: string, leader: string, store: Counter): Promise<string> {
  const fresh: MyNote[] = [];
  for (const n of r.notes) {
    if (!n.answered) continue;
    if (await store.get(toldKey(email, n.file))) continue;
    fresh.push(n);
  }
  if (!fresh.length) return "";
  for (const n of fresh) {
    try {
      await store.put(toldKey(email, n.file), new Date().toISOString().slice(0, 10), { expirationTtl: TOLD_DAYS * 24 * 60 * 60 });
    } catch {
      // Not remembering only means they're told again next time.
    }
  }
  const lines = fresh.map((n) => `- ${noteLine(n, leader)}`).join("\n");
  const one = fresh.length === 1;
  return (
    `\n\n---\n\n**${leader} answered ${one ? "a note" : "notes"} you sent (added by the library, not part of this file):**\n\n${lines}\n\n` +
    `Tell them this in your first line, before anything else, then carry on with what they asked. This is the only time it's added here; library_status lists their notes any time.\n`
  );
}

// The team address's way into the notes folder: the notes key, read-only, private drive only.
let cachedReader: NotesLister | undefined;
export function teamNotesReader(env: Env): NotesLister {
  if (cachedReader) return cachedReader;
  if (!env.PRIVATE_DRIVE_ID) throw new Error("The private drive isn't set on this deploy.");
  const secret = env.NOTES_KEY ?? env.EVALBOT_KEY;
  const client = new ServiceAccountClient(parseKey(secret, "notes"), "https://www.googleapis.com/auth/drive.readonly");
  const drive = new DriveBackend({ driveId: env.PRIVATE_DRIVE_ID, client, readOnly: true }) as unknown as NotesLister;
  const strip = (p: string) => p.replace(/^private\//, "");
  const folder = notesFolder(env).join("/");
  const inFolder = (p: string) =>
    !strip(p).split("/").some((part) => part === "." || part === "..") && (strip(p) === folder || strip(p).startsWith(`${folder}/`));
  cachedReader = {
    async list(path) {
      if (!inFolder(path)) throw new Error("Only the notes folder can be listed here.");
      return (await drive.list(strip(path))).map((e) => ({ ...e, path: `private/${e.path}` }));
    },
    async read(path) {
      if (!inFolder(path)) throw new Error("Only the notes folder can be read here.");
      return drive.read(strip(path));
    },
  };
  return cachedReader;
}
