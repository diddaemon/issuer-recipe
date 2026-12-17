import { main } from "effection";
import { runIssuerApp } from "@diddaemon/issuer/server";
import { definition, schemas } from "./definition.ts";

await main(() => runIssuerApp({ definition, schemas, staticDir: new URL("./dist", import.meta.url).pathname }));
