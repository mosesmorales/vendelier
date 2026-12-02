// `next dev` that honours VENDELIER_HOST / VENDELIER_PORT and the root .env (see run-next.mjs).
import { runNext } from "./run-next.mjs";

runNext("dev", ["--turbopack"]);
