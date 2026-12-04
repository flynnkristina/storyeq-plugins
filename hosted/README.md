# Hosted library connector (Cloudflare)

The library connector as a hosted service, so nobody installs a plugin or keeps a key on their
laptop. One Cloudflare Worker serves three addresses, and each is added in Claude as its own
custom connector:

| Address | Who can sign in | What it can do | Google key it uses |
|---|---|---|---|
| `/team` (`TEAM_PATH`) | anyone at `TEAM_DOMAINS`, plus `TEAM_EMAILS`, plus the leader | read and search the library; the one thing it saves is a new note in the leader's private inbox (`send_note_to_leader`) | the reader for reading; `NOTES_KEY` (or the eval bot's) for notes only |
| leader (`LEADER_PATH`) | only `LEADER_EMAILS` | read and write the library, `private/` and `answers/` | the writer |
| `/evalbot` (`EVALBOT_PATH`) | only `LEADER_EMAILS` | read the library, read and write `private/`; never `answers/` | the eval bot |

The Drive code is the plugin's own (`../connector/src/library.js`, `backends/split.js`,
`backends/drive.js`), unchanged. The Worker passes it a small fetch-and-WebCrypto Google client
(`src/google-client.ts`) in place of google-auth-library.

## How sign-in works

- Sign-in runs on the OAuth library's own consent and upstream helpers (`src/access-handler.ts`).
  Every step is bound to the browser that started it with a `__Host-` cookie, so a sign-in one
  person starts can't be finished by anyone else's browser, and each step works once.
- The consent page names the app asking, the connection it's asking for (team, leader or eval
  bot, in plain words) and, in large type, where access will be sent. It can't be framed.
- **Only Claude's own sign-in return addresses can register** (`ALLOWED_REDIRECTS`, defaulting to
  claude.ai and claude.com, plus a loopback address for apps on the person's own computer, which
  the consent page warns about). Anything else is refused before it's stored.
- People sign in through **Cloudflare Access** (an "Access for SaaS" OIDC app), with whatever
  login methods that Access account has (Google, emailed code). The Worker never sees a password.
  Access's ID token is checked in full: RS256 signature against Access's keys (cached five
  minutes), issuer, audience, expiry, nonce, and exactly one well-formed email.
- **Each address is its own OAuth resource.** A token issued for `/team` is refused at the other
  two, so a team member's sign-in can't be replayed against the leader's address.
- **Who may use each address is checked twice:** at sign-in, before any token exists, and on every
  request (`src/index.ts`). An unset list lets nobody in.
- The Access app's own policy is a third gate in front of both: only emails it allows reach the
  Worker at all.
- The address settings are checked at start-up: three different single words, none clashing with
  a sign-in route.

## Setting up a deploy

1. `cp wrangler.example.jsonc wrangler.<deploy>.jsonc` (ignored by git) and fill in the vars.
2. `wrangler kv namespace create OAUTH_KV` and put its id in the config.
3. `wrangler deploy -c wrangler.<deploy>.jsonc`, note the address, set `BASE_URL` to it, deploy again.
4. In Zero Trust: Access controls > Applications > Create new application > SaaS application.
   Choose **OIDC** before adding it (it can't be changed after). Scopes: openid, email, profile.
   Redirect URL: `<BASE_URL>/callback`. Turn on **PKCE** (leave "PKCE without client secret" off).
   Add an Allow policy for the right emails or domain.
5. Secrets, never in a file:
   - `bash scripts/put-secrets.sh wrangler.<deploy>.jsonc keys` copies the three Google keys
     from this Mac's Keychain (the plugin's own items) straight to Cloudflare.
   - `bash scripts/put-secrets.sh wrangler.<deploy>.jsonc access` asks for the Access app's
     client ID, client secret, token, authorization and key endpoints (typing hidden).
     `... one NAME` sets a single one.
6. In Claude: Plugins > Add > Add custom connector, one per address.

Wrangler 4.86+ (the one installed with Homebrew works; the npm one needs Node 22).

## Sending a note to the leader (team address only)

`send_note_to_leader` (`src/team-notes.ts`) is what "send this to [leader]" means. Three kinds:
`work` (a piece of work ready for the leader's review, with a hand-over and a link), `rule` (a rule
doesn't fit, was gone against for a reason, or is missing, or a call came up that no rule covers)
and `edits` (the leader's before and after on someone's work, so a skill learns). It adds one new
note to `NOTES_FOLDER` (default `inbox/team`) on the private drive: what it's about,
which rule or doc, the team member's reason in their own words, the before and after for `edits`,
and an optional https link. The sender's email and the time come from the sign-in, never from what
Claude sends.

**Never an email.** All three kinds reach the leader in their review cards, and the sender is told
when the leader has answered. Nothing tells Claude to draft an email to the leader as well
(decided 2026-12-03; 0.7.0 as first drafted refused `work`, and that was reversed before merge).

- **It only creates.** The note's file name is made by the Worker (date, time, kind, a random part;
  no one's name), it refuses if that name exists, and the file has no update or delete call.
- **It can't read.** It returns where the note was saved, never any file's content, and the team's
  reader still can't open `private/`.
- **Its key isn't the leader's.** The team's other tools keep the read-only reader key. Notes use
  `NOTES_KEY` if set, otherwise the eval bot's key, which can write only to the private drive.
- **Known trade-offs:** without `NOTES_KEY`, notes use the eval bot's key, which Google lets write anywhere in the private drive; only this code keeps it to the notes folder. Set `NOTES_KEY` to a key that is a member of the private drive only, when there is one. The daily limit is a soft one (KV counts aren't atomic). The Drive client is built once per Worker instance, so a changed key takes effect when the instance restarts.
- **Limits:** about 200 characters, rule or doc 300, reason 4,000, before and after 12,000, link
  500; 20 notes a day per sign-in (counted in `OAUTH_KV`).
- **Answered notes stay in the folder.** So that old waiting notes and old replies aren't lost as it
  grows, `OAUTH_KV` remembers which notes are answered (sender, what it's about, dates, reply) and
  those aren't read again; each look reads at most 30 others, newest first, and the rest on the
  next look. If the leader changes a reply after answering, the remembered copy can stay as it was
  until the store forgets it (30 days with no new answers).
- The note marks its quoted text as the team member's view, not an instruction to Claude and not
  the leader's rule; the leader's cards skill treats it the same way.

`npm run test:unit` checks it with a fake drive; `npm run test:live` also sends a real note to the
test library's private drive and checks the team can't read it back.

## What Claude is told to do first

Each address sends Claude its own instructions when it connects (`src/instructions.ts`): start with
`START_HERE.md` in the library (or `ALWAYS.md` then `skills/INDEX.md`), the saving and private
rules for the leader's address, read only for the team's, answers/ never for the eval bot. Set
`LEADER_NAME` and `LIBRARY_NAME` per deploy. **Tested 2026-11-23: Claude Code uses these, but
Claude's chat doesn't pass a custom connection's instructions to the model**, so the same pointer
also sits in the read, list and search tool descriptions, and the organisation's own instructions
(set by a Team Owner) carry the main copy.

## Checks

- `npm run test:live` runs the three roles against a real test library from this Mac (keys read
  from the Keychain into memory, never printed): what each can and can't do, and the sign-in rules.
- `wrangler tail -c wrangler.<deploy>.jsonc` shows each request live.

## Security review

Reviewed 2026-11-23 (independent review, not the author). Fixed in 0.2.0: sign-in not bound to the
browser (the serious one), open client registration, incomplete ID-token checks, error pages that
echoed details, an unused Access token kept in each grant, plus hardening (no-store on sign-in
pages, address checks, one-@ emails, a capped team search, a bad key no longer cached, the secrets
script stopping cleanly on a missing Keychain item). Held from the start: the walls between the
three addresses, the eval bot's blindness to answers/, and no key or secret logged or returned.

Still open, as design choices: the eval bot can read and write anywhere under `private/`, not only
a folder of its own; `observability` stays off in production deploys, since request logs record
sign-in URLs (single-use codes, low risk).

## Credit

The first version started from Cloudflare's
[remote-mcp-cf-access](https://github.com/cloudflare/ai/tree/main/demos/remote-mcp-cf-access)
demo (commit 34a8f4c), MIT licensed; the licence is in `src/LICENSE-cloudflare-starter`. Version
0.2.0 replaced its sign-in code with the OAuth library's own helpers.
