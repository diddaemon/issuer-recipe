/**
 * An issuer's white label, as data. One definition describes the brand, the theme, the
 * categories and departments a resident browses, the credentials ("offerings") each
 * department issues, and the one-click sets that issue several at once.
 *
 * The definition is public: the server sends it to the browser. It holds no secrets.
 */

/** Theme tokens; each becomes the CSS variable `--issuer-<token>`. */
export const THEME_TOKENS = [
  "brand",
  "brandText",
  "accent",
  "accentText",
  "page",
  "surface",
  "text",
  "muted",
  "border",
  "card",
  "cardText",
  "footer",
  "footerText",
  "danger",
  "success",
  "focus",
  "radius",
  "font",
  "headingFont",
] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number];

/** The icons the React package draws for categories. */
export const ICONS = [
  "id-card",
  "briefcase",
  "car",
  "home",
  "heart",
  "school",
  "leaf",
  "scales",
  "people",
  "building",
  "map",
  "document",
] as const;
export type IconName = (typeof ICONS)[number];

/** An image the app serves: a path on the app's own origin, or an https URL. */
export interface AssetRef {
  src: string;
  /** Empty for a decorative image. */
  alt: string;
}

export interface Brand {
  name: string;
  tagline?: string;
  /** A mark shown beside the brand's name, which is set as text. */
  logo?: AssetRef;
  hero?: AssetRef;
  /** The strip above the header, on every page. Say plainly what this site is. */
  notice: string;
  /** The footer's statement; defaults to the notice. */
  footer?: string;
}

export interface Category {
  id: string;
  title: string;
  icon: IconName;
  blurb: string;
  /** Department ids. A category with none is shown, with nothing to request. */
  departments: string[];
}

export interface Department {
  id: string;
  name: string;
  blurb: string;
  /** Offering ids this department issues. */
  offerings: string[];
}

export type FieldFormat = "text" | "date" | "money" | "masked";

/**
 * One attribute of an offering. `key` is the attribute's path in the credential, with dots
 * for nested objects: `homeAddress.postalCode`. A record supplies a string for each key.
 */
export interface Field {
  key: string;
  label: string;
  format?: FieldFormat;
}

export interface Offering {
  id: string;
  title: string;
  /** The schema's SAID. The server checks it against the schema's bytes at startup. */
  schema: string;
  summary: string;
  fields: Field[];
}

/** Offerings issued together by one click. Each still becomes its own credential. */
export interface OfferingSet {
  id: string;
  title: string;
  summary: string;
  offerings: string[];
}

export interface IssuerDefinition {
  id: string;
  brand: Brand;
  theme: Record<ThemeToken, string>;
  categories: Category[];
  departments: Department[];
  offerings: Offering[];
  sets: OfferingSet[];
}
