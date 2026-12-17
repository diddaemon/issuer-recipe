import { blake3 } from "@noble/hashes/blake3.js";

/** The `$id` placeholder while digesting: 44 `#`, the length of a Blake3-256 SAID. */
const DUMMY = "#".repeat(44);

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** The Blake3-256 SAID (CESR code `E`) of a JSON object whose `label` field holds its SAID. */
export function saidOf(value: Record<string, unknown>, label = "$id"): string {
  const json = JSON.stringify({ ...value, [label]: DUMMY });
  const digest = blake3(new TextEncoder().encode(json), { dkLen: 32 });
  const padded = new Uint8Array(33);
  padded.set(digest, 1);
  return `E${base64url(padded).slice(1)}`;
}

export interface SchemaCheck {
  said: string | null;
  schema: Record<string, unknown> | null;
  problems: string[];
}

/**
 * Check a SAIDified JSON schema: its `$id` must be the SAID of exactly these bytes, which must be
 * the compact serialization. Bytes are never reformatted, because the SAID digests them.
 */
export function checkSchema(raw: Uint8Array): SchemaCheck {
  const source = new TextDecoder().decode(raw);
  let schema: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(source);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    schema = parsed as Record<string, unknown>;
  } catch {
    return { said: null, schema: null, problems: ["not a JSON object"] };
  }
  const id = schema.$id;
  if (typeof id !== "string") return { said: null, schema, problems: ["no $id"] };
  const problems: string[] = [];
  const said = saidOf(schema);
  if (said !== id) problems.push(`$id ${id} is not the SAID of its contents (${said})`);
  if (JSON.stringify(schema) !== source) problems.push("bytes are not the compact serialization");
  return { said: problems.length ? null : said, schema, problems };
}
