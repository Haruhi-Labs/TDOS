import { existsSync } from "node:fs";

if (existsSync(new URL("./server-main.ts", import.meta.url))) {
  await import("tsx/esm");
}

await import("./server-main.js");
