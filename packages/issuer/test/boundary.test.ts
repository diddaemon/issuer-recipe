import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const src = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
const IMPORT = /(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s*["']([^"']+)["']/g;

/** Every module reachable from an entry, with the bare specifiers it imports. */
function graph(entry: string) {
  const seen = new Map<string, string[]>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    const bare: string[] = [];
    seen.set(file, bare);
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3]!;
      if (specifier.startsWith(".")) visit(resolve(dirname(file), specifier));
      else bare.push(specifier);
    }
  };
  visit(resolve(src, entry));
  return seen;
}

const BROWSER_PACKAGES = [/^react(\/jsx-runtime)?$/, /^@noble\/hashes\//];

for (const entry of ["react/index.ts", "core/index.ts"]) {
  test(`browser code from ${entry} reaches no Node module, no server code and no organization login`, () => {
    const modules = graph(entry);
    assert.ok(modules.size > 3, "the walk found the modules");
    for (const [file, bare] of modules) {
      const name = file.slice(src.length + 1);
      assert.ok(!name.startsWith("server/"), `${name} is server code, reached from ${entry}`);
      for (const specifier of bare)
        assert.ok(BROWSER_PACKAGES.some((allowed) => allowed.test(specifier)), `${name} imports ${specifier}`);
      const text = readFileSync(file, "utf8");
      assert.doesNotMatch(text, /createIssuerClient|connectDiddaemon|DiddaemonLogin|process\.env/, `${name} mentions the organization login`);
    }
  });
}

test("the server's organization login is only in server code", () => {
  const modules = graph("server/index.ts");
  assert.ok([...modules.keys()].some((file) => file.endsWith("server/connect.ts")));
});
