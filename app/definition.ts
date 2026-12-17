import { readFileSync } from "node:fs";
import type { IssuerDefinition } from "@diddaemon/issuer/core";

const schema = (name: string) => readFileSync(new URL(`./schemas/${name}.json`, import.meta.url));
export const schemas = [schema("resident"), schema("library"), schema("parking")];
const said = (raw: Uint8Array) => (JSON.parse(new TextDecoder().decode(raw)) as { $id: string }).$id;

/** The stock issuer: a neutral, fictional "Example State". */
export const definition: IssuerDefinition = {
  id: "example-state",
  brand: {
    name: "Example State",
    tagline: "Credentials from your state, delivered to your own wallet.",
    logo: { src: "/logo.svg", alt: "Example State" },
    hero: { src: "/hero.svg", alt: "" },
    notice: "A demonstration issuer for a fictional state. Every person and record here is made up.",
  },
  theme: {
    brand: "#1b4d3e",
    brandText: "#ffffff",
    accent: "#4f7f6b",
    accentText: "#ffffff",
    page: "#f6f5f1",
    surface: "#ffffff",
    text: "#1d1d1b",
    muted: "#55554f",
    border: "#d9d6cc",
    card: "#1b4d3e",
    cardText: "#ffffff",
    footer: "#33332f",
    footerText: "#ffffff",
    danger: "#a4262c",
    success: "#1e7b34",
    focus: "#e0a100",
    radius: "10px",
    font: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    headingFont: "Georgia, 'Times New Roman', serif",
  },
  categories: [
    { id: "residents", title: "Residents", icon: "id-card", blurb: "Proof of who you are and where you live.", departments: ["records"] },
    { id: "community", title: "Community", icon: "people", blurb: "Libraries, parking and neighborhood services.", departments: ["library", "parking"] },
    { id: "health", title: "Health", icon: "heart", blurb: "Clinics and public health.", departments: [] },
    { id: "outdoors", title: "Outdoors", icon: "leaf", blurb: "Parks, trails and permits for the outdoors.", departments: [] },
    { id: "business", title: "Business", icon: "briefcase", blurb: "Starting and running a business.", departments: [] },
    { id: "taxes", title: "Taxes", icon: "scales", blurb: "Filing, refunds and payments.", departments: [] },
  ],
  departments: [
    { id: "records", name: "Office of Records", blurb: "Issues the resident credential.", offerings: ["resident"] },
    { id: "library", name: "Public Library", blurb: "Issues library cards.", offerings: ["library"] },
    { id: "parking", name: "Parking Services", blurb: "Issues residential parking permits.", offerings: ["parking"] },
  ],
  offerings: [
    {
      id: "resident",
      title: "Resident Credential",
      schema: said(schemas[0]!),
      summary: "Your legal name, date of birth and home address.",
      fields: [
        { key: "givenName", label: "Given name" },
        { key: "familyName", label: "Family name" },
        { key: "dateOfBirth", label: "Date of birth", format: "date" },
        { key: "homeAddress.streetAddress", label: "Street address" },
        { key: "homeAddress.addressLocality", label: "City" },
        { key: "homeAddress.postalCode", label: "Postal code" },
      ],
    },
    {
      id: "library",
      title: "Library Card",
      schema: said(schemas[1]!),
      summary: "Membership of the public library.",
      fields: [
        { key: "memberName", label: "Member" },
        { key: "cardNumber", label: "Card number", format: "masked" },
        { key: "branch", label: "Home branch" },
        { key: "expires", label: "Expires", format: "date" },
      ],
    },
    {
      id: "parking",
      title: "Parking Permit",
      schema: said(schemas[2]!),
      summary: "A residential parking permit for one vehicle.",
      fields: [
        { key: "holderName", label: "Permit holder" },
        { key: "plateNumber", label: "Plate" },
        { key: "zone", label: "Zone" },
        { key: "validUntil", label: "Valid until", format: "date" },
      ],
    },
  ],
  sets: [
    {
      id: "starter-kit",
      title: "Get all three credentials",
      summary: "Your resident credential, library card and parking permit, sent to your wallet with one click.",
      offerings: ["resident", "library", "parking"],
    },
  ],
};
