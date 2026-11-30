// Telling the leader that team notes are waiting.
//
// Notes sent with send_note_to_leader land in the private drive's notes folder. This counts the
// notes nobody has answered yet (a note is answered once its first line starts "Answered:", which
// the cards and debrief skills add), so the leader's own Claude can say so at the start of a chat.
// Answered notes stay in the folder; scanNotes (in replies.ts) remembers which ones are answered,
// so every waiting note is counted however many answered ones there are, without reading them all.
//
// Read only. It never changes, moves or deletes a note, and it only runs on the leader's address.

import { scanNotes } from "./replies";
import type { Counter } from "./team-notes";

export type NotesLister = {
  list(path: string): Promise<{ path: string; type: string }[]>;
  read(path: string): Promise<string>;
};

export type Waiting = { count: number; oldest?: string; checked: number; more: boolean };

export async function waitingTeamNotes(env: Env, lib: NotesLister, store: Pick<Counter, "get" | "put"> | undefined = env.OAUTH_KV): Promise<Waiting> {
  const scan = await scanNotes(env, lib, store);
  let count = 0;
  let oldest: string | undefined;
  for (const { note } of scan.notes) {
    if (note.answered) continue;
    count++;
    if (note.sent && (!oldest || note.sent < oldest)) oldest = note.sent;
  }
  return { count, oldest, checked: scan.notes.length, more: scan.unchecked > 0 };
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
