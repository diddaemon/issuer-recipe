import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attributesFrom,
  checkSchema,
  definitionProblems,
  offeringsFor,
  progressText,
  countStates,
  saidOf,
} from "../src/core/index.ts";
import { bootProblems } from "../src/server/issuer.ts";
import { definition, PEOPLE, SCHEMAS, schemaBytes, store } from "./fixtures.ts";

test("a complete definition has no problems", () => {
  assert.deepEqual(definitionProblems(definition()), []);
});

test("broken references, ids, theme values and assets are each named", () => {
  const d = definition();
  d.departments[0]!.offerings.push("nope");
  d.sets[0]!.offerings.push("ghost");
  d.categories.push({ id: "permits", title: "Again", icon: "home", blurb: "x", departments: [] });
  d.theme.brand = "red; background: url(https://evil.test/x)";
  d.brand.logo = { src: "javascript:alert(1)", alt: "" };
  d.brand.notice = " ";
  d.departments.push({ id: "orphan", name: "Orphan", blurb: "x", offerings: ["permit"] });
  const problems = definitionProblems(d);
  for (const expected of [
    "department permits-office names unknown offering nope",
    "set everything names unknown offering ghost",
    "category permits appears twice",
    "theme.brand is not a plain CSS value",
    "brand.logo.src must be a path on this origin or an https URL",
    "brand.notice is required: say plainly what this site is",
    "department orphan is in no category",
  ])
    assert.ok(problems.includes(expected), `missing: ${expected}\n${problems.join("\n")}`);
});

test("a set id expands to its offerings and an offering id to itself", () => {
  const d = definition();
  assert.deepEqual(offeringsFor(d, "everything"), ["permit", "residence", "license"]);
  assert.deepEqual(offeringsFor(d, "license"), ["license"]);
  assert.equal(offeringsFor(d, "parks"), null);
});

test("dotted field keys build nested attributes", () => {
  const residence = definition().offerings[1]!;
  assert.deepEqual(attributesFrom(residence.fields, PEOPLE[0]!.records.residence!), {
    holderName: "Ana Example",
    address: { street: "1 Main St", city: "Springfield" },
  });
});

test("a schema's SAID is recomputed from its bytes", () => {
  assert.deepEqual(checkSchema(SCHEMAS.permit).problems, []);
  const tampered = new TextDecoder().decode(SCHEMAS.permit).replace('"title":"Permit"', '"title":"Permit!"');
  assert.match(checkSchema(new TextEncoder().encode(tampered)).problems[0]!, /not the SAID/);
  const reformatted = JSON.stringify(JSON.parse(new TextDecoder().decode(SCHEMAS.permit)), null, 2);
  assert.ok(checkSchema(new TextEncoder().encode(reformatted)).problems.includes("bytes are not the compact serialization"));
});

test("a known KERI schema SAID is reproduced", () => {
  // keri-ts 2.2.11's Schemer gives this SAID for this schema.
  const schema = { $id: "", $schema: "http://json-schema.org/draft-07/schema#", title: "Example", type: "object", properties: { a: { type: "string" } } };
  assert.equal(saidOf(schema), "EFQyujoXilnc4STFF6oVRXclCwcEgntFnWPRiaoPnpCL");
});

test("boot fails when fields and schema disagree, a schema is missing, or a record is incomplete", () => {
  const d = definition();
  d.offerings[0]!.fields.push({ key: "notInSchema", label: "Nope" });
  d.offerings[2]!.fields = d.offerings[2]!.fields.filter((field) => field.key !== "licenseClass");
  const db = store();
  db.importPeople([{ id: "cy", email: "cy@example.test", displayName: "Cy", records: { permit: { holderName: "Cy", permitNumber: "" } } }]);
  const { problems } = bootProblems(d, [SCHEMAS.permit, SCHEMAS.license], db);
  for (const expected of [
    "offering permit: field notInSchema is not a string attribute of the schema",
    "offering license: schema requires licenseClass, which no field supplies",
    `offering residence: no schema bytes with SAID ${d.offerings[1]!.schema}`,
    "person cy: permit.permitNumber is empty",
  ])
    assert.ok(problems.includes(expected), `missing: ${expected}\n${problems.join("\n")}`);
  assert.equal(bootProblems(definition(), Object.values(SCHEMAS), store()).problems.length, 0);
  void schemaBytes;
});

test("progress reads as a count of issued credentials", () => {
  assert.equal(progressText(countStates(["issued", "issued", "failed"])), "2 of 3 issued");
  assert.equal(progressText(countStates(["pending"])), "Waiting for your wallet");
});
