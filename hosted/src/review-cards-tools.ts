// Registers the review card and its tools on the leader's address. See review-cards.ts.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { RoleName } from "./roles";
import { withUsage, type Defer } from "./usage-log";
import { CARDS_HTML } from "./review-cards-html";
import { CARDS_MIME, CARDS_URI, REASON_MAX, chooseRound, finishRound, loadCards, saveCard, type CardsLibrary, type SaveInput } from "./review-cards";

const round = z.string().max(12).describe("Round id, e.g. KM1218");

export function registerReviewCards(server: McpServer, env: Env, role: RoleName, email: string, lib: () => CardsLibrary, defer?: Defer) {
  const run =
    <A,>(tool: string, fn: (args: A) => Promise<{ text: string; data: Record<string, unknown> }>) =>
    async (args: A) => {
      try {
        const out = await withUsage(env, role, email, tool, fn, { defer })(args);
        return { content: [{ type: "text" as const, text: out.text }], structuredContent: out.data };
      } catch (err) {
        return { isError: true, content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }] };
      }
    };
  const appOnly = { ui: { resourceUri: CARDS_URI, visibility: ["app"] } };
  const cardOnly = "Used by the review card itself when it's tapped. Never call this yourself.";

  server.registerResource("Review cards", CARDS_URI, { mimeType: CARDS_MIME, description: "Review cards, one at a time. Each answer saves as it's tapped." }, async () => ({
    contents: [
      {
        uri: CARDS_URI,
        mimeType: CARDS_MIME,
        text: CARDS_HTML,
        _meta: { ui: { prefersBorder: false, csp: { resourceDomains: ["https://fonts.googleapis.com", "https://fonts.gstatic.com"] } } },
      },
    ],
  }));

  server.registerTool(
    "show_review_cards",
    {
      title: "Show review cards",
      description:
        "Show the leader's open round of review cards as a tappable card in the chat. Each answer is saved to the answers drive as it's tapped. " +
        "Use it when the leader asks for their cards. Don't repeat the cards as text while the card is showing, and never suggest an answer.",
      inputSchema: z.object({ round: round.optional().describe("Leave empty for the newest open round") }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: CARDS_URI, visibility: ["model", "app"] }, "ui/resourceUri": CARDS_URI },
    },
    run("show_review_cards", async ({ round: asked }: { round?: string }) => {
      const picked = await chooseRound(lib(), asked || undefined);
      if (!picked) return { text: "No cards waiting.", data: { roundId: "", message: "No cards waiting." } };
      const { round: r, others } = picked;
      return {
        text:
          `Opened round ${r.roundId} (${r.cards.length} cards). Answers save as they're tapped.` +
          (others.length ? ` Also open: ${others.join(", ")}.` : "") +
          " If this app shows no card, say so and offer the cards as text.",
        data: { roundId: r.roundId, total: r.cards.length, brand: env.CARDS_BRAND ?? env.LIBRARY_NAME ?? "" },
      };
    }),
  );

  server.registerTool(
    "load_review_cards",
    { description: cardOnly, inputSchema: z.object({ round }), annotations: { readOnlyHint: true }, _meta: appOnly },
    run("load_review_cards", async (a: { round: string }) => ({ text: "Loaded.", data: await loadCards(lib(), a.round) })),
  );

  server.registerTool(
    "save_card_answer",
    {
      description: cardOnly,
      inputSchema: z.object({
        round,
        card: z.string().max(20),
        answer: z.string().max(20),
        reason: z.string().max(REASON_MAX),
        version: z.number().int().min(0),
        view: z.string().min(4).max(40),
        seq: z.number().int().min(1),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: appOnly,
    },
    run("save_card_answer", async (a: SaveInput) => ({ text: "Saved.", data: await saveCard(lib(), a) })),
  );

  server.registerTool(
    "finish_review_cards",
    {
      description: cardOnly,
      inputSchema: z.object({ round }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      _meta: appOnly,
    },
    run("finish_review_cards", async (a: { round: string }) => {
      const r = await finishRound(lib(), a.round);
      return { text: r.finished ? "Finished." : "Some cards aren't answered yet.", data: r };
    }),
  );
}
