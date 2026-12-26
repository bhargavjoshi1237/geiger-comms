import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import rbacConfig from "../../geiger-rbac.config.js";

const MIGRATIONS = new URL("../../supabase/migrations/", import.meta.url);
const DEFINITION = "create or replace function comms.rbac_system_roles()";

// The newest migration that defines the function is the one in force; its @down section holds the version before it.
const SQL = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(new URL(name, MIGRATIONS), "utf8").split(/^-- @down/m)[0])
  .findLast((up) => up.includes(DEFINITION));

// The `values` rows of comms.rbac_system_roles(): ('key', 'name', 'description', 'color', sort, array[...]).
function rolesFromSql() {
  const body = SQL.split(DEFINITION)[1].split("$$")[1];
  const row = /\('([a-z]+)', '((?:[^']|'')*)', '((?:[^']|'')*)', '([a-z]+)', (\d+), array\[([^\]]*)\]\)/g;
  return [...body.matchAll(row)].map(([, key, name, description, color, sort, permissions]) => ({
    key,
    name: name.replaceAll("''", "'"),
    description: description.replaceAll("''", "'"),
    color,
    sort: Number(sort),
    permissions: [...permissions.matchAll(/'([^']+)'/g)].map((m) => m[1]),
  }));
}

test("comms.rbac_system_roles() matches geiger-rbac.config.js", () => {
  const expected = rbacConfig.systemRoles.map(({ key, name, description, color, sort, permissions }) => ({
    key, name, description, color, sort, permissions: [...permissions],
  }));
  assert.deepEqual(rolesFromSql(), expected);
});
