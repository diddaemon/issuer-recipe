/**
 * Write a SAIDified schema for a draft: node scripts/schema.ts <draft.json> <out.json>
 * The draft's `$id` is replaced by the SAID of the compact bytes, which are never reformatted.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { saidOf } from "@diddaemon/issuer/core";

const [draft, out] = process.argv.slice(2);
if (!draft || !out) {
  console.error("Usage: node scripts/schema.ts <draft.json> <out.json>");
  process.exit(2);
}
const schema = JSON.parse(readFileSync(draft, "utf8")) as Record<string, unknown>;
const said = saidOf({ ...schema, $id: "" });
writeFileSync(out, JSON.stringify({ ...schema, $id: said }));
console.log(said);
