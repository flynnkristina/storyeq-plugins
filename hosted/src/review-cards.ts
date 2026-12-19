// Review cards shown inside the chat, saving each answer as it's tapped.
//
// show_review_cards opens the card (an MCP App). The card then loads its round and saves every
// answer by calling the app-only tools below, so an answer never depends on the message box.
// Leader address only, and off unless the deploy sets REVIEW_CARDS = "on".
//
// Files, all in the answers drive:
//   answers/cards/<round>_card_<nn>.json   one per card, written as it's answered
//   answers/cards/<round>.md               the finished round, written by "send". Its existence is
//                                          what marks a round as answered, so nothing else writes it.
// The show tool never returns answers to the model; only the card loads them.

export const CARDS_URI = "ui://library/review-cards-v1.html";
export const CARDS_MIME = "text/html;profile=mcp-app";
export const ANSWERS = ["Yes", "Mostly", "No", "Correct it", "Not sure", "Skip"];
const NEEDS_WORDS = new Set(["Mostly", "Correct it"]);
const ROUND = /^[A-Z]{1,4}\d{1,6}$/;
const MADE_BY = "<!-- written by the in-chat review card -->";
export const REASON_MAX = 8000;

export type CardsLibrary = {
  list(path: string): Promise<{ path: string; type: string }[]>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<unknown>;
};
type Round = { round: string; roundId: string; topic?: string; titles: string[]; cards: [string, string][]; ids?: string[]; answers?: string[] };
export type Saved = { card: string; answer: string; reason: string; at: string; version: number; view: string; seq: number; earlier?: { answer: string; reason: string; at: string }[] };

const missing = (e: unknown) => /^No (file|folder) at/.test((e as Error)?.message ?? "");
const name = (p: string) => p.split("/").pop() ?? "";
const roundFile = (id: string) => `private/cards/${id}.md`;
const doneFile = (id: string) => `answers/cards/${id}.md`;
const cardFile = (round: string, card: string) => `answers/cards/${round}_card_${card.slice(round.length + 1)}.json`;

export const isDone = (a: { answer: string; reason: string }) => !!a.answer && !(NEEDS_WORDS.has(a.answer) && !a.reason.trim());

function checkRound(id: string) {
  if (!ROUND.test(id)) throw new Error("That isn't a round id.");
  return id;
}

async function listing(lib: CardsLibrary, folder: string) {
  try {
    return (await lib.list(folder)).filter((e) => e.type === "file").map((e) => name(e.path));
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

export async function openRounds(lib: CardsLibrary): Promise<string[]> {
  const [rounds, answered] = await Promise.all([listing(lib, "private/cards"), listing(lib, "answers/cards")]);
  const done = new Set(answered);
  return rounds
    .filter((f) => f.endsWith(".md") && ROUND.test(f.slice(0, -3)) && !done.has(f))
    .map((f) => f.slice(0, -3))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
}

export async function readRound(lib: CardsLibrary, id: string) {
  const body = await lib.read(roundFile(checkRound(id)));
  const m = body.match(/##\s*cards-json\s*```json\s*([\s\S]*?)```/);
  if (!m) throw new Error(`Round ${id} has no cards-json block.`);
  const r = JSON.parse(m[1]) as Round;
  if (r.roundId !== id) throw new Error(`Round ${id}'s file says it is ${r.roundId}.`);
  if (!Array.isArray(r.cards) || !r.cards.length || r.titles?.length !== r.cards.length) throw new Error(`Round ${id}'s cards and titles don't match up.`);
  const ids = r.ids ?? r.cards.map((_, i) => `${id}-${String(i + 1).padStart(2, "0")}`);
  if (ids.length !== r.cards.length || new Set(ids).size !== ids.length || !ids.every((c) => new RegExp(`^${id}-\\d{2,3}$`).test(c))) {
    throw new Error(`Round ${id}'s card ids aren't usable.`);
  }
  return { ...r, ids };
}

async function savedCard(lib: CardsLibrary, round: string, card: string): Promise<Saved | null> {
  try {
    return JSON.parse(await lib.read(cardFile(round, card))) as Saved;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

async function savedCards(lib: CardsLibrary, round: string, ids: string[]) {
  const files = new Set(await listing(lib, "answers/cards"));
  const there = ids.filter((c) => files.has(name(cardFile(round, c))));
  return (await Promise.all(there.map((c) => savedCard(lib, round, c)))).filter((s): s is Saved => !!s);
}

export async function chooseRound(lib: CardsLibrary, asked?: string) {
  if (asked) {
    const r = await readRound(lib, asked);
    return { round: r, others: [] as string[] };
  }
  const open = await openRounds(lib);
  if (!open.length) return null;
  return { round: await readRound(lib, open[0]), others: open.slice(1) };
}

export async function loadCards(lib: CardsLibrary, id: string) {
  const r = await readRound(lib, id);
  const saved = await savedCards(lib, id, r.ids);
  return {
    roundId: id,
    topic: r.topic ?? "Methodology",
    answers: r.answers ?? ANSWERS,
    cards: r.cards.map(([situation, question], i) => ({ id: r.ids[i], title: r.titles[i], situation, question })),
    saved: saved.map(({ card, answer, reason, version }) => ({ card, answer, reason, version })),
  };
}

export type SaveInput = { round: string; card: string; answer: string; reason: string; version: number; view: string; seq: number };

// Saves one card. A late retry from the same open card (lower seq) never overwrites a newer
// answer, and an answer given meanwhile on another device is kept under "earlier", not lost.
export async function saveCard(lib: CardsLibrary, input: SaveInput, now = new Date()) {
  const r = await readRound(lib, input.round);
  if (!r.ids.includes(input.card)) throw new Error(`${input.card} isn't a card in round ${input.round}.`);
  if (input.answer && !(r.answers ?? ANSWERS).includes(input.answer)) throw new Error("That isn't one of the answers on the card.");
  const prev = await savedCard(lib, input.round, input.card);
  if (prev && prev.view === input.view && prev.seq >= input.seq) {
    return { card: input.card, saved: true, version: prev.version, seq: prev.seq };
  }
  const next: Saved = {
    card: input.card,
    answer: input.answer,
    reason: input.reason,
    at: now.toISOString(),
    version: (prev?.version ?? 0) + 1,
    view: input.view,
    seq: input.seq,
  };
  const earlier = [...(prev?.earlier ?? [])];
  if (prev && prev.version !== input.version && (prev.answer !== input.answer || prev.reason !== input.reason)) {
    earlier.push({ answer: prev.answer, reason: prev.reason, at: prev.at });
  }
  if (earlier.length) next.earlier = earlier;
  const body = JSON.stringify(next, null, 2) + "\n";
  const path = cardFile(input.round, input.card);
  await lib.write(path, body);
  if ((await lib.read(path)) !== body) throw new Error("The saved copy didn't match. Not counted as saved.");
  return { card: input.card, saved: true, version: next.version, seq: next.seq };
}

const cell = (s: string) => s.trim().replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");

export async function finishRound(lib: CardsLibrary, id: string, now = new Date()) {
  const r = await readRound(lib, id);
  const saved = new Map((await savedCards(lib, id, r.ids)).map((s) => [s.card, s]));
  const left = r.ids.filter((c) => !saved.has(c) || !isDone(saved.get(c)!));
  if (left.length) return { finished: false, left };
  let existing = "";
  try {
    existing = await lib.read(doneFile(id));
  } catch (e) {
    if (!missing(e)) throw e;
  }
  if (existing && !existing.startsWith(MADE_BY)) throw new Error(`Round ${id} already has an answers file made another way. It was left as it is.`);
  // The scoring program reads the card id from column one and the answer from column two.
  const rows = r.ids.map((c, i) => {
    const s = saved.get(c)!;
    return `| ${c} | ${s.answer} | ${cell(s.reason)} | ${cell(r.titles[i])} |`;
  });
  const body =
    `${MADE_BY}\n# Card answers, round ${id}\n\nFinished: ${now.toISOString()}\n\n` +
    `| Card | Answer | Reason, in their words | Title |\n|---|---|---|---|\n${rows.join("\n")}\n\n` +
    `Shown as: card in the chat, from the library connection (each answer saved as it was tapped)\n`;
  await lib.write(doneFile(id), body);
  if ((await lib.read(doneFile(id))) !== body) throw new Error("The finished round didn't save properly. Every answer is still saved on its own.");
  return { finished: true, left: [] as string[] };
}
