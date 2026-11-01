import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { inTransaction } from "../db/pool";
import { AnalysisInput, reproducibilityHashes, validateAnalysisInput } from "../domain/analysis-contract";
import { AnalysisRepository, PostgresAnalysisRepository } from "../db/repositories/analysis-repository";

export function registerAnalysisRoutes(app: FastifyInstance, pool: Pool, repository: AnalysisRepository = new PostgresAnalysisRepository(pool)) {
  app.post("/v1/analysis-runs", async (request, reply) => {
    try {
      const input = validateAnalysisInput(request.body);
      const result = await repository.createOrGet(input);
      return reply.code(result.created ? 201 : 200).send(result.run);
    } catch (error: any) {
      if (error?.code === "IDEMPOTENCY_CONFLICT") return reply.code(409).send({ error: "idempotency key already contains different evidence" });
      if (error?.name === "ZodError") return reply.code(400).send({ error: "invalid analysis contract", issues: error.issues });
      request.log.error({ err: error }, "analysis persistence failed");
      return reply.code(500).send({ error: "analysis persistence failed" });
    }
  });
  app.get("/v1/analysis-runs/:id", async (request, reply) => {
    const run = await repository.getById((request.params as { id: string }).id);
    return run ? reply.send(run) : reply.code(404).send({ error: "analysis run not found" });
  });
  app.get("/v1/repositories/:repositoryId/commits/:sha/analysis-runs", async (request) => {
    const params = request.params as { repositoryId: string; sha: string };
    return repository.listByCommit(Number(params.repositoryId), params.sha);
  });
}
