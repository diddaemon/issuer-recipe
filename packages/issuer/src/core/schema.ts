import type { Offering } from "./definition.ts";

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;

/** ACDC fields the issuing agent fills; a definition never supplies them. */
const AGENT_FIELDS = new Set(["d", "i", "dt", "u"]);

/** The attribute block's object form: `properties.a`, or its object branch of `oneOf`. */
function attributeBlock(schema: Json): Json | null {
  const a = object(object(schema.properties)?.a);
  if (!a) return null;
  if (a.type === "object") return a;
  const branches = Array.isArray(a.oneOf) ? a.oneOf : Array.isArray(a.anyOf) ? a.anyOf : [];
  return branches.map(object).find((branch) => branch?.type === "object") ?? null;
}

/** The string leaves of an object schema: their dotted paths, and which are required. */
function leaves(node: Json, prefix: string, required: boolean, out: Map<string, boolean>, top: boolean) {
  const properties = object(node.properties) ?? {};
  const needed = new Set(Array.isArray(node.required) ? node.required : []);
  for (const [name, value] of Object.entries(properties)) {
    if (top && AGENT_FIELDS.has(name)) continue;
    const child = object(value);
    if (!child) continue;
    const path = prefix ? `${prefix}.${name}` : name;
    const isRequired = required && needed.has(name);
    if (child.type === "object") leaves(child, path, isRequired, out, false);
    else if (child.type === "string") out.set(path, isRequired);
  }
}

/** Problems between an offering's fields and its schema's attribute block. */
export function schemaFieldProblems(offering: Offering, schema: Json): string[] {
  const block = attributeBlock(schema);
  if (!block) return [`offering ${offering.id}: schema has no attribute object`];
  const paths = new Map<string, boolean>();
  leaves(block, "", true, paths, true);
  const out: string[] = [];
  const keys = new Set(offering.fields.map((field) => field.key));
  for (const key of keys)
    if (!paths.has(key)) out.push(`offering ${offering.id}: field ${key} is not a string attribute of the schema`);
  for (const [path, required] of paths)
    if (required && !keys.has(path)) out.push(`offering ${offering.id}: schema requires ${path}, which no field supplies`);
  return out;
}
