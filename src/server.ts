import Fastify from "fastify";
import { createPool } from "./db/pool";
import { registerAnalysisRoutes } from "./http/analysis-routes";

export function buildServer(pool = createPool()) {
  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });
  app.get("/health", async () => ({ status: "ok" }));
  registerAnalysisRoutes(app, pool);
  app.addHook("onClose", async () => { await pool.end(); });
  return app;
}

if (process.argv[1]?.endsWith("server.js")) {
  const app = buildServer();
  app.listen({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? "127.0.0.1" }).catch((error) => {
    app.log.error(error);
    process.exit(1);
  });
}
