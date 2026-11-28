// Telling the leader that team notes are waiting.
//
// Notes sent with "send this to <leader>" land in the private drive's notes folder. Until now the
// leader only found out when they ran their cards or debrief. This counts the notes nobody has
// answered yet (a note is answered once its first line starts "Answered:", which the cards and
// debrief skills add), so the leader's own Claude can say so at the start of a chat.
//
// Read only. It never changes, moves or deletes a note, and it only runs on the leader's address.

import { notesFolder } from "./team-notes";

export type NotesLister = {
  list(path: string): Promise<{ path: string; type: string }[]>;
  read(path: string): Promise<string>;
};

export type Waiting = { count: number; oldest?: string; checked: number; more: boolean };

const MAX_CHECKED = 30;

const isAnswered = (body: string) => {
  const first = body.replace(/^﻿/, "").split(/\r?\n/).find((l) => l.trim() !== "");
  return !!first && /^\s*answered:/i.test(first);
};

export async function waitingTeamNotes(env: Env, lib: NotesLister): Promise<Waiting> {
  const folder = `private/${notesFolder(env).join("/")}`;
  let entries: { path: string; type: string }[];
  try {
    entries = await lib.list(folder);
  } catch (e) {
    // No folder yet means no team note has ever been sent.
    if (/No folder at/i.test((e as Error)?.message ?? "")) return { count: 0, checked: 0, more: false };
    throw e;
  }
  const notes = entries
    .filter((e) => e.type === "file" && e.path.toLowerCase().endsWith(".md"))
    .map((e) => e.path)
    .sort()
    .reverse();
  const toCheck = notes.slice(0, MAX_CHECKED);
  let count = 0;
  let oldest: string | undefined;
  for (const path of toCheck) {
    if (isAnswered(await lib.read(path))) continue;
    count++;
    const day = path.split("/").pop()!.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
    if (day && (!oldest || day < oldest)) oldest = day;
  }
  return { count, oldest, checked: toCheck.length, more: notes.length > MAX_CHECKED };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const nice = (day: string) => {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
};

export function waitingLine(w: Waiting, leader: string): string {
  if (!w.count) return "";
  const n = w.count === 1 ? "1 note from the team is" : `${w.count} notes from the team are`;
  const since = w.oldest ? ` (the oldest from ${nice(w.oldest)})` : "";
  const more = w.more ? " There may be older ones too." : "";
  return `${n} waiting for ${leader}${since}. Saying "cards" shows them.${more}`;
}

// Added to the bottom of START_HERE.md when the leader's Claude reads it, so the notice reaches
// every chat that starts the library, without relying on Claude remembering to check.
export function startHereNotice(w: Waiting, leader: string): string {
  const line = waitingLine(w, leader);
  if (!line) return "";
  return `\n\n---\n\n**Waiting for ${leader} (added by the library, not part of this file):** ${line} Tell ${leader} this in your first line, before anything else, then carry on with what they asked.\n`;
}
