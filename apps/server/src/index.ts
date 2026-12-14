import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadEnv } from "./lib/env.js";

let env;
try {
  env = loadEnv();
} catch (err) {
  console.error(
    err instanceof Error ? err.message : "Invalid server environment configuration",
  );
  process.exit(1);
}

const app = createApp();

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`Server listening on http://localhost:${info.port}`);
});

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down HTTP server`);
  server.close((err) => {
    if (err) {
      console.error("Error while closing HTTP server", err);
      process.exit(1);
    }
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
