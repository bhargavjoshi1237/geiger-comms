import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import rbacConfig from "../../geiger-rbac.config.js";

const SQL = readFileSync(new URL("../../supabase/migrations/20261222210221_role_permission_seeding.sql", import.meta.url), "utf8");

// The `values` rows of comms.rbac_system_roles(): ('key', 'name', 'description', 'color', sort, array[...]).
function rolesFromSql() {
  const body = SQL.split("create or replace function comms.rbac_system_roles()")[1].split("$$")[1];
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
