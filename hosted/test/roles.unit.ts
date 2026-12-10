// Unit checks for who may use each address (mayUse). No network.
//   npm run test:unit
import { strict as assert } from "node:assert";
import { mayUse } from "../src/roles";

const ok = (what: string) => console.log(`ok   ${what}`);
const env = (vars: Partial<Env>) => ({ LEADER_EMAILS: "leader@lead.example", TEAM_DOMAINS: "team.example", TEAM_EMAILS: "guest@other.example", ...vars }) as Env;

const LEADER = "leader@lead.example";
const BUILDER = "builder@build.example";

// Unset or empty EVALBOT_EMAILS: exactly the old behaviour.
for (const [label, e] of [["unset", env({})], ["empty", env({ EVALBOT_EMAILS: "" })], ["blank", env({ EVALBOT_EMAILS: " , ," })]] as const) {
  assert.equal(mayUse(e, "evalbot", LEADER), true);
  assert.equal(mayUse(e, "evalbot", " Leader@Lead.Example "), true);
  assert.equal(mayUse(e, "evalbot", BUILDER), false);
  assert.equal(mayUse(e, "evalbot", "ana@team.example"), false);
  assert.equal(mayUse(e, "evalbot", "guest@other.example"), false);
  assert.equal(mayUse(e, "leader", LEADER), true);
  assert.equal(mayUse(e, "leader", BUILDER), false);
  assert.equal(mayUse(e, "team", LEADER), true);
  assert.equal(mayUse(e, "team", "ana@team.example"), true);
  assert.equal(mayUse(e, "team", "guest@other.example"), true);
  assert.equal(mayUse(e, "team", BUILDER), false);
  ok(`EVALBOT_EMAILS ${label}: the eval bot address is the leader's only, as before`);
}

// A builder listed in EVALBOT_EMAILS: the eval bot address only.
{
  const e = env({ EVALBOT_EMAILS: `${BUILDER}, Second@Build.Example` });
  assert.equal(mayUse(e, "evalbot", BUILDER), true);
  assert.equal(mayUse(e, "evalbot", "BUILDER@build.example"), true);
  assert.equal(mayUse(e, "evalbot", "second@build.example"), true);
  assert.equal(mayUse(e, "leader", BUILDER), false);
  assert.equal(mayUse(e, "leader", "second@build.example"), false);
  assert.equal(mayUse(e, "team", BUILDER), false);
  ok("a builder in EVALBOT_EMAILS may use the eval bot address, never leader or team");

  // The list replaces the leader for this address; it does not add to anyone else's rights.
  assert.equal(mayUse(e, "evalbot", LEADER), false);
  assert.equal(mayUse(e, "leader", LEADER), true);
  assert.equal(mayUse(e, "team", LEADER), true);
  ok("when EVALBOT_EMAILS is set, only the people in it may use the eval bot address");

  // A listed builder at a team domain gets team through the team rule, not through EVALBOT_EMAILS.
  const t = env({ EVALBOT_EMAILS: "bot@team.example" });
  assert.equal(mayUse(t, "team", "bot@team.example"), true);
  assert.equal(mayUse(t, "leader", "bot@team.example"), false);
  ok("team access still comes only from the team rules");

  // Leader and builder both listed, as on the test deploy.
  const both = env({ EVALBOT_EMAILS: `${LEADER},${BUILDER}` });
  assert.equal(mayUse(both, "evalbot", LEADER), true);
  assert.equal(mayUse(both, "evalbot", BUILDER), true);
  assert.equal(mayUse(both, "leader", BUILDER), false);
  ok("leader and builder both listed: both may use the eval bot address");
}

// Not listed, or not an email at all: refused.
{
  const e = env({ EVALBOT_EMAILS: BUILDER });
  for (const bad of ["stranger@build.example", "builder@build.example.evil", "xbuilder@build.example", "ana@team.example"]) {
    assert.equal(mayUse(e, "evalbot", bad), false, bad);
  }
  ok("an email not listed is refused on the eval bot address");

  for (const bad of [undefined, "", "   ", "builder", "builder@build.example@build.example", "@", `${BUILDER},${LEADER}`]) {
    for (const role of ["evalbot", "leader", "team"] as const) assert.equal(mayUse(e, role, bad as string | undefined), false, `${role} ${bad}`);
  }
  ok("malformed or missing emails are refused on every address");

  const badList = env({ EVALBOT_EMAILS: "builder", LEADER_EMAILS: "" });
  assert.equal(mayUse(badList, "evalbot", "builder"), false);
  assert.equal(mayUse(badList, "evalbot", BUILDER), false);
  ok("a malformed entry in EVALBOT_EMAILS lets nobody in");
}

// Fails closed: no lists at all lets nobody in.
{
  const e = { } as Env;
  for (const role of ["evalbot", "leader", "team"] as const) {
    assert.equal(mayUse(e, role, LEADER), false);
    assert.equal(mayUse(e, role, BUILDER), false);
  }
  ok("with no lists set, nobody may use any address");
}

console.log("all roles checks passed");
