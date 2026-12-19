// The hosted library connector. One Worker is both the sign-in server and three separate
// MCP addresses (team, leader, eval bot). Each address is its own OAuth "resource", so a token
// issued for one address is refused at the other two: a team member's sign-in can never be
// replayed against the leader's address. Who may use each address is checked at sign-in
// (access-handler.ts) and again on every request (here).
//
// Sign-in itself is Cloudflare Access (with Google, or whatever login methods the Access
// account has), reached through an "Access for SaaS" OIDC app. This Worker never sees a
// password. Google service-account keys live only as Worker secrets.

import { OAuthAuthorizationServer, OAuthResourceServer } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { waitUntil } from "cloudflare:workers";
import { handleAccessRequest } from "./access-handler";
import { createServer } from "./library-mcp";
import { allowedRedirect, baseUrl, checkPaths, mayUse, paths, resourceFor, type Props, type RoleName } from "./roles";

const ROLES: RoleName[] = ["team", "leader", "evalbot"];

type Built = {
  auth: OAuthAuthorizationServer<Env>;
  resources: { role: RoleName; path: string; server: OAuthResourceServer<Env, Props> }[];
};
let built: Built | undefined;

export function authServer(env: Env) {
  return build(env).auth;
}

function build(env: Env): Built {
  if (built) return built;
  checkPaths(env);
  const issuer = baseUrl(env);
  const auth = new OAuthAuthorizationServer<Env>({
    issuer,
    resources: ROLES.map((r) => resourceFor(env, r)),
    authorizeEndpoint: `${issuer}/authorize`,
    tokenEndpoint: `${issuer}/token`,
    clientRegistrationEndpoint: `${issuer}/register`,
    // Only Claude's own sign-in return addresses may register (plus a local one, for Claude Code
    // and similar apps on the person's own computer). Anything else is refused before it's stored.
    clientRegistrationCallback: ({ clientMetadata }) => {
      const uris = clientMetadata.redirect_uris;
      if (!Array.isArray(uris) || uris.length === 0 || !uris.every((u) => typeof u === "string" && allowedRedirect(env, u))) {
        return { description: "This connector only accepts sign-ins from Claude.", status: 403, code: "access_denied" };
      }
      const name = clientMetadata.client_name;
      if (name !== undefined && (typeof name !== "string" || name.length > 80)) {
        return { description: "client_name must be text of 80 characters or fewer." };
      }
    },
  });

  const resources = ROLES.map((role) => {
    const path = paths(env)[role];
    const mcp = createMcpHandler(
      () => {
        const props = getMcpAuthContext()?.props as Props | undefined;
        // waitUntil lets the usage log finish after the reply has gone, without delaying it.
        return createServer(env, role, props?.email ?? "", (work) => waitUntil(work));
      },
      { route: path },
    );
    const server = new OAuthResourceServer<Env, Props>({
      resourceMetadata: { resource: resourceFor(env, role), authorization_servers: [issuer] },
      validateToken: (e) => (resource, token) => auth.validateToken(resource, token, e),
      handler: {
        async fetch(request: Request, e: Env, ctx: any) {
          const email = (ctx.props as Props | undefined)?.email;
          if (!mayUse(e, role, email)) {
            return new Response("This account isn't allowed on this address.", { status: 403 });
          }
          // While REQUEST_TRACE is "on", the live log shows the kind of each request and how it
          // ended. Never arguments, file contents or who asked.
          if (e.REQUEST_TRACE !== "on" || request.method !== "POST") return mcp(request, e, ctx);
          const asked = request.clone().json().then(traceLine, () => "unreadable");
          const reply = await mcp(request, e, ctx);
          console.log(`mcp ${await asked} -> ${reply.status}`);
          return reply;
        },
      },
    });
    return { role, path, server };
  });

  built = { auth, resources };
  return built;
}

// The method, the tool name or ui:// address, and the client's name and format version.
function traceLine(body: any): string {
  const p = body?.params ?? {};
  const meta = p._meta ?? {};
  const what = typeof p.uri === "string" && p.uri.startsWith("ui://") ? p.uri : typeof p.name === "string" ? p.name : "";
  const client = p.clientInfo ?? meta["io.modelcontextprotocol/clientInfo"];
  const caps = p.capabilities ?? meta["io.modelcontextprotocol/clientCapabilities"];
  const draws = caps ? ` draws-cards=${!!caps.extensions?.["io.modelcontextprotocol/ui"]}` : "";
  return `${body?.method ?? "?"} ${what}`.trim().slice(0, 120) + (client?.name ? ` client=${String(client.name).slice(0, 40)}` : "") + draws;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    const { auth, resources } = build(env);

    // The sign-in pages this Worker owns: the consent screen and Access's return trip.
    if (pathname === "/authorize" || pathname === "/callback") {
      return handleAccessRequest(request, env, ctx);
    }

    // Each address, plus the metadata Claude reads to discover how to sign in to it.
    for (const { path, server } of resources) {
      if (
        pathname === path ||
        pathname.startsWith(`${path}/`) ||
        pathname === `/.well-known/oauth-protected-resource${path}`
      ) {
        return server.fetch(request, env, ctx);
      }
    }

    // Everything else that is OAuth's own: /token, /register, server metadata.
    return auth.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
