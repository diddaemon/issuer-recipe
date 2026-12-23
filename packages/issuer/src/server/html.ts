import { createHash } from "node:crypto";
import type { IssuerDefinition } from "../core/definition.ts";
import { themeCss } from "../core/theme.ts";

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/**
 * Shows that the passcode is being checked: the button says so and takes no second submission, a
 * status line announces it, and a slow answer is named. The form posts the same without it.
 */
const GATE_SCRIPT = `(function(){
var form=document.querySelector("form"),button=form.querySelector("button"),status=document.getElementById("gate-status"),label=button.textContent,sent=false,slow=0;
form.addEventListener("submit",function(event){
if(sent){event.preventDefault();return}
sent=true;
button.setAttribute("aria-disabled","true");
button.textContent="Checking\u2026";
status.textContent="Checking your passcode\u2026";
slow=setTimeout(function(){status.textContent="Still checking. This is taking longer than usual."},8000);
});
window.addEventListener("pageshow",function(){
sent=false;clearTimeout(slow);
button.removeAttribute("aria-disabled");
button.textContent=label;
status.textContent="";
});
})();`;

/** The `script-src` source that allows the gate's one inline script and nothing else. */
export const GATE_SCRIPT_SOURCE = `'sha256-${createHash("sha256").update(GATE_SCRIPT).digest("base64")}'`;

/**
 * The passcode gate, rendered by the server so that nothing of the portal is served before the
 * passcode. A plain form: it works without scripts.
 */
export function gatePage(definition: IssuerDefinition, options: { action: string; next: string; error?: string }): string {
  const { brand } = definition;
  const error = options.error
    ? `<p class="error" role="alert" id="gate-error">${escapeHtml(options.error)}</p>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(brand.name)}: passcode</title>
<style>${themeCss(definition)}
*{box-sizing:border-box}body{margin:0;font-family:var(--issuer-font);background:var(--issuer-page);color:var(--issuer-text);min-height:100vh;display:flex;flex-direction:column}
.notice{background:var(--issuer-surface);border-bottom:1px solid var(--issuer-border);font-size:.8125rem;padding:.4rem 1rem;color:var(--issuer-muted)}
main{flex:1;display:grid;place-items:center;padding:2rem 1rem}
form{background:var(--issuer-surface);border:1px solid var(--issuer-border);border-radius:var(--issuer-radius);padding:2rem;max-width:26rem;width:100%}
h1{font-family:var(--issuer-heading-font);margin:0 0 .5rem;font-size:1.5rem}
p{line-height:1.5}label{display:block;font-weight:600;margin:1.25rem 0 .4rem}
input{width:100%;font:inherit;padding:.7rem .8rem;border:1px solid var(--issuer-muted);border-radius:.4rem;background:#fff;color:#111}
button{margin-top:1.25rem;min-width:9.5rem;font:inherit;font-weight:700;padding:.7rem 1.6rem;border:0;border-radius:999px;background:var(--issuer-brand);color:var(--issuer-brand-text);cursor:pointer}
:focus-visible{outline:3px solid var(--issuer-focus);outline-offset:2px}
button[aria-disabled="true"]{opacity:.55;cursor:progress}
.error{color:var(--issuer-danger);font-weight:600}
.status{min-height:1.5em;margin:.75rem 0 0;color:var(--issuer-muted)}
</style></head><body>
<div class="notice" role="note">${escapeHtml(brand.notice)}</div>
<main><form method="post" action="${escapeHtml(options.action)}">
<h1>${escapeHtml(brand.name)}</h1>
<p>This demonstration is open to invited guests. Enter the passcode you were given.</p>
${error}
<label for="passcode">Passcode</label>
<input id="passcode" name="passcode" type="password" autocomplete="off" required autofocus${options.error ? ' aria-describedby="gate-error"' : ""}>
<input type="hidden" name="next" value="${escapeHtml(options.next)}">
<button type="submit">Continue</button>
<p class="status" role="status" id="gate-status"></p>
</form></main><script>${GATE_SCRIPT}</script></body></html>`;
}
