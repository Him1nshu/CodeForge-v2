import { createHash } from "node:crypto";
import { z } from "zod";

export const runStatuses = ["queued", "running", "completed", "failed", "skipped"] as const;
export const dependencyOperations = ["added", "removed"] as const;

const boundedString = (max: number) => z.string().trim().min(1).max(max);
const jsonValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([z.null(), z.boolean(), z.number().finite(), z.string().max(10000), z.array(jsonValue).max(1000), z.record(jsonValue)])
);

export const metricSchema = z.object({
  category: boundedString(100),
  name: boundedString(150),
  unit: boundedString(50),
  value: jsonValue,
  normalizedValue: z.number().finite().optional()
});

export const dependencyChangeSchema = z.object({
  operation: z.enum(dependencyOperations),
  source: boundedString(500),
  target: boundedString(500),
  edgeType: boundedString(100)
});

export const rawArtifactSchema = z.object({
  kind: boundedString(100),
  uri: boundedString(2000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i)
});

export const analysisInputSchema = z.object({
  repository: z.object({
    provider: z.literal("github"),
    owner: boundedString(100),
    name: boundedString(100),
    externalId: boundedString(200).optional()
  }),
  commit: z.object({
    sha: z.string().regex(/^[a-f0-9]{40}$/i),
    branch: boundedString(255)
  }),
  status: z.enum(runStatuses),
  reason: z.string().trim().max(1000).optional(),
  contractVersion: z.string().regex(/^v\d+$/),
  collectorVersion: boundedString(100),
  toolInputs: z.record(jsonValue),
  normalizedMetrics: z.array(metricSchema).max(10000),
  dependencyChanges: z.array(dependencyChangeSchema).max(10000),
  scoringInputs: z.record(jsonValue),
  rawArtifacts: z.array(rawArtifactSchema).max(1000),
  startedAt: z.string().datetime({ offset: true }).optional(),
  finishedAt: z.string().datetime({ offset: true }).optional()
}).superRefine((value, ctx) => {
  if ((value.status === "failed" || value.status === "skipped") && !value.reason) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["reason"], message: "reason is required for failed or skipped runs" });
  }
});

export type AnalysisInput = z.infer<typeof analysisInputSchema>;
export type RunStatus = typeof runStatuses[number];
export type DependencyChange = z.infer<typeof dependencyChangeSchema>;
export type Metric = z.infer<typeof metricSchema>;

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function sha256(value: unknown): string {
  return createHash("sha256").update(typeof value === "string" ? value : canonicalJson(value)).digest("hex");
}

export function reproducibilityHashes(input: AnalysisInput) {
  return {
    inputHash: sha256({ contractVersion: input.contractVersion, collectorVersion: input.collectorVersion, toolInputs: input.toolInputs }),
    payloadHash: sha256({ normalizedMetrics: input.normalizedMetrics, dependencyChanges: input.dependencyChanges }),
    scoringInputHash: sha256(input.scoringInputs)
  };
}

export function validateAnalysisInput(input: unknown): AnalysisInput {
  return analysisInputSchema.parse(input);
}
