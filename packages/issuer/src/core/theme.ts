import { THEME_TOKENS, type IssuerDefinition } from "./definition.ts";

/** The theme as CSS custom properties on :root. Values were checked by the definition's validation. */
export function themeCss(definition: IssuerDefinition): string {
  return `:root{${THEME_TOKENS.map((token) => `--issuer-${token.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${definition.theme[token]}`).join(";")}}`;
}
