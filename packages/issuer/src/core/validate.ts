import {
  ICONS,
  THEME_TOKENS,
  type Field,
  type IssuerDefinition,
} from "./definition.ts";

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SAID = /^E[A-Za-z0-9_-]{43}$/;
const KEY = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/;
/** A theme value may not end its declaration or open another rule. */
const UNSAFE_CSS = /[;{}<>\\]|\/\*|url\s*\(|expression\s*\(/i;
const FORMATS = new Set(["text", "date", "money", "masked"]);

export class DefinitionError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`The issuer definition is not valid:\n- ${problems.join("\n- ")}`);
    this.name = "DefinitionError";
    this.problems = problems;
  }
}

const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function assetProblems(where: string, value: unknown): string[] {
  if (value === undefined) return [];
  if (!value || typeof value !== "object") return [`${where} must be {src, alt}`];
  const { src, alt } = value as Record<string, unknown>;
  const out: string[] = [];
  if (typeof alt !== "string") out.push(`${where}.alt must be a string (empty for decoration)`);
  if (!text(src)) out.push(`${where}.src is required`);
  else if (!/^(\/(?!\/)|https:\/\/)/.test(src)) out.push(`${where}.src must be a path on this origin or an https URL`);
  return out;
}

/**
 * Every problem with a definition's shape and references. Empty means valid. Schema bytes are
 * checked separately, by the server, which holds them.
 */
export function definitionProblems(definition: IssuerDefinition): string[] {
  const out: string[] = [];
  const d = definition as Partial<IssuerDefinition>;
  if (!text(d.id) || !ID.test(d.id)) out.push("id must be lowercase letters, digits and dashes");

  const brand = d.brand;
  if (!brand || typeof brand !== "object") out.push("brand is required");
  else {
    if (!text(brand.name)) out.push("brand.name is required");
    if (!text(brand.notice)) out.push("brand.notice is required: say plainly what this site is");
    out.push(...assetProblems("brand.logo", brand.logo), ...assetProblems("brand.hero", brand.hero));
  }

  const theme = (d.theme ?? {}) as Record<string, unknown>;
  for (const token of THEME_TOKENS) {
    const value = theme[token];
    if (!text(value)) out.push(`theme.${token} is required`);
    else if (UNSAFE_CSS.test(value)) out.push(`theme.${token} is not a plain CSS value`);
  }
  for (const token of Object.keys(theme))
    if (!(THEME_TOKENS as readonly string[]).includes(token)) out.push(`theme.${token} is not a theme token`);

  const ids = (kind: string, list: { id: string }[] | undefined) => {
    const seen = new Set<string>();
    for (const item of list ?? []) {
      if (!text(item?.id) || !ID.test(item.id)) out.push(`${kind} id ${JSON.stringify(item?.id)} is not valid`);
      else if (seen.has(item.id)) out.push(`${kind} ${item.id} appears twice`);
      seen.add(item?.id);
    }
    return seen;
  };
  const offerings = ids("offering", d.offerings);
  const departments = ids("department", d.departments);
  ids("category", d.categories);
  ids("set", d.sets);
  if (!d.offerings?.length) out.push("at least one offering is required");

  for (const offering of d.offerings ?? []) {
    const at = `offering ${offering.id}`;
    if (!text(offering.title)) out.push(`${at} needs a title`);
    if (!text(offering.summary)) out.push(`${at} needs a summary`);
    if (!text(offering.schema) || !SAID.test(offering.schema)) out.push(`${at} schema must be a SAID`);
    if (!offering.fields?.length) out.push(`${at} needs fields`);
    const keys = new Set<string>();
    for (const field of offering.fields ?? []) out.push(...fieldProblems(at, field, keys));
  }
  const schemas = new Set<string>();
  for (const offering of d.offerings ?? []) {
    if (schemas.has(offering.schema)) out.push(`schema ${offering.schema} is used by two offerings`);
    schemas.add(offering.schema);
  }

  const issuedBy = new Set<string>();
  for (const department of d.departments ?? []) {
    const at = `department ${department.id}`;
    if (!text(department.name)) out.push(`${at} needs a name`);
    if (!text(department.blurb)) out.push(`${at} needs a blurb`);
    if (!department.offerings?.length) out.push(`${at} issues nothing`);
    for (const id of department.offerings ?? []) {
      if (!offerings.has(id)) out.push(`${at} names unknown offering ${id}`);
      issuedBy.add(id);
    }
  }
  for (const id of offerings) if (!issuedBy.has(id)) out.push(`offering ${id} belongs to no department`);

  const placed = new Set<string>();
  for (const category of d.categories ?? []) {
    const at = `category ${category.id}`;
    if (!text(category.title)) out.push(`${at} needs a title`);
    if (!text(category.blurb)) out.push(`${at} needs a blurb`);
    if (!(ICONS as readonly string[]).includes(category.icon)) out.push(`${at} icon ${category.icon} is not known`);
    for (const id of category.departments ?? []) {
      if (!departments.has(id)) out.push(`${at} names unknown department ${id}`);
      if (placed.has(id)) out.push(`department ${id} is in two categories`);
      placed.add(id);
    }
  }
  for (const id of departments) if (!placed.has(id)) out.push(`department ${id} is in no category`);

  for (const set of d.sets ?? []) {
    const at = `set ${set.id}`;
    if (!text(set.title)) out.push(`${at} needs a title`);
    if (!text(set.summary)) out.push(`${at} needs a summary`);
    if (!set.offerings?.length) out.push(`${at} is empty`);
    if (new Set(set.offerings).size !== set.offerings?.length) out.push(`${at} names an offering twice`);
    for (const id of set.offerings ?? []) if (!offerings.has(id)) out.push(`${at} names unknown offering ${id}`);
    if (offerings.has(set.id)) out.push(`${at} has the same id as an offering`);
  }
  return out;
}

function fieldProblems(at: string, field: Field, keys: Set<string>): string[] {
  const out: string[] = [];
  if (!text(field?.key) || !KEY.test(field.key)) out.push(`${at} field key ${JSON.stringify(field?.key)} is not valid`);
  else if (keys.has(field.key)) out.push(`${at} field ${field.key} appears twice`);
  else keys.add(field.key);
  if (!text(field?.label)) out.push(`${at} field ${field?.key} needs a label`);
  if (field?.format !== undefined && !FORMATS.has(field.format)) out.push(`${at} field ${field.key} format is not known`);
  return out;
}

/** Throws {@link DefinitionError} listing every problem. */
export function assertDefinition(definition: IssuerDefinition): IssuerDefinition {
  const problems = definitionProblems(definition);
  if (problems.length) throw new DefinitionError(problems);
  return definition;
}

/** The offerings a set or a single offering id stands for; null when the id names neither. */
export function offeringsFor(definition: IssuerDefinition, id: string): string[] | null {
  const set = definition.sets.find((item) => item.id === id);
  if (set) return [...set.offerings];
  return definition.offerings.some((item) => item.id === id) ? [id] : null;
}

/** Build a credential's attributes from a record's flat `key: value` strings. */
export function attributesFrom(fields: Field[], record: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { key } of fields) {
    const parts = key.split(".");
    let node = out;
    for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
    node[parts.at(-1)!] = record[key] ?? "";
  }
  return out;
}
