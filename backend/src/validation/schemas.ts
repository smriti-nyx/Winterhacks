import { z } from "zod";
import type {
  AssessJourneyRequest,
  Journey,
  JourneyLeg,
  Transfer
} from "@winterhacks/shared/contracts";
import { VALID_SIMULATOR_SCENARIOS } from "../config/env.js";
import { ValidationError } from "../utils/errors.js";

const isoTimestampSchema = z
  .string()
  .min(10)
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: "Must be a valid ISO-8601 timestamp."
  });

export const journeyIdSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(
    /^[a-zA-Z0-9_-]+$/,
    "journeyId must contain only alphanumeric characters, hyphens, or underscores."
  );

export const simulatorScenarioSchema = z.enum(VALID_SIMULATOR_SCENARIOS);
export const riskLevelSchema = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export const dataStatusSchema = z.enum(["LIVE", "SIMULATED", "STALE", "MISSING"]);

export const dataProvenanceSchema = z.object({
  source: z.string().min(1).max(100),
  status: dataStatusSchema,
  isSimulated: z.boolean(),
  fetchedAt: isoTimestampSchema,
  sourceTimestamp: isoTimestampSchema.nullable().optional(),
  note: z.string().max(500).optional()
});

const journeyLegObjectSchema = z.object({
  legId: z.string().min(1).max(64),
  trainNumber: z.string().min(1).max(32),
  trainName: z.string().min(1).max(120).optional(),
  originStation: z.string().min(2).max(16),
  destinationStation: z.string().min(2).max(16),
  scheduledDeparture: isoTimestampSchema,
  scheduledArrival: isoTimestampSchema,
  expectedDeparture: isoTimestampSchema.nullable(),
  expectedArrival: isoTimestampSchema.nullable(),
  delayMinutes: z.number().int().min(-120).max(2880).nullable(),
  provenance: dataProvenanceSchema
});

export const journeyLegSchema: z.ZodType<JourneyLeg> = journeyLegObjectSchema;

const transferObjectSchema = z.object({
  transferId: z.string().min(1).max(64),
  stationCode: z.string().min(2).max(16),
  fromLegId: z.string().min(1).max(64),
  toLegId: z.string().min(1).max(64),
  scheduledBufferMinutes: z.number().int().min(-1440).max(2880),
  effectiveBufferMinutes: z.number().int().min(-1440).max(2880).nullable(),
  minimumRequiredMinutes: z.number().int().min(0).max(240),
  riskLevel: riskLevelSchema
});

export const transferSchema: z.ZodType<Transfer> = transferObjectSchema;

interface TopologyLeg {
  legId: string;
  originStation: string;
  destinationStation: string;
  scheduledDeparture: string;
  scheduledArrival: string;
}

interface TopologyTransfer {
  transferId?: string;
  stationCode?: string;
  fromLegId: string;
  toLegId: string;
}

function validateJourneyTopology(
  legs: TopologyLeg[],
  transfers: TopologyTransfer[],
  ctx: z.RefinementCtx,
  allowAutoDeriveTransfers: boolean
): void {
  const legIds = new Set<string>();
  const legMap = new Map<string, TopologyLeg>();

  for (const [index, leg] of legs.entries()) {
    if (legIds.has(leg.legId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate legId: ${leg.legId}`,
        path: ["legs", index, "legId"]
      });
    } else {
      legIds.add(leg.legId);
      legMap.set(leg.legId, leg);
    }

    const depMs = Date.parse(leg.scheduledDeparture);
    const arrMs = Date.parse(leg.scheduledArrival);
    if (arrMs <= depMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "scheduledArrival must be after scheduledDeparture.",
        path: ["legs", index, "scheduledArrival"]
      });
    }

    if (leg.originStation.trim().toUpperCase() === leg.destinationStation.trim().toUpperCase()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "originStation and destinationStation must differ.",
        path: ["legs", index, "destinationStation"]
      });
    }
  }

  // Validate consecutive leg continuity & chronological order.
  for (let i = 0; i < legs.length - 1; i += 1) {
    const prev = legs[i]!;
    const next = legs[i + 1]!;
    if (
      prev.destinationStation.trim().toUpperCase() !== next.originStation.trim().toUpperCase()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Station discontinuity between ${prev.legId} (${prev.destinationStation}) and ${next.legId} (${next.originStation}).`,
        path: ["legs", i + 1, "originStation"]
      });
    }
    if (Date.parse(next.scheduledDeparture) < Date.parse(prev.scheduledArrival)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Consecutive leg ${next.legId} departs before ${prev.legId} arrives.`,
        path: ["legs", i + 1, "scheduledDeparture"]
      });
    }
  }

  // When transfers are explicitly provided, validate uniqueness, references, continuity, chronology & coverage.
  const shouldCheckTransfers = transfers.length > 0 || !allowAutoDeriveTransfers;
  if (shouldCheckTransfers) {
    const consecutivePairs = new Set<string>();
    for (let i = 0; i < legs.length - 1; i += 1) {
      consecutivePairs.add(`${legs[i]!.legId}->${legs[i + 1]!.legId}`);
    }

    const transferIds = new Set<string>();
    const pairKeys = new Set<string>();

    for (const [index, transfer] of transfers.entries()) {
      if (transfer.transferId) {
        if (transferIds.has(transfer.transferId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate transferId: ${transfer.transferId}`,
            path: ["transfers", index, "transferId"]
          });
        }
        transferIds.add(transfer.transferId);
      }

      if (transfer.fromLegId === transfer.toLegId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Transfer fromLegId and toLegId must differ.",
          path: ["transfers", index]
        });
        continue;
      }

      const fromLeg = legMap.get(transfer.fromLegId);
      const toLeg = legMap.get(transfer.toLegId);
      if (!fromLeg) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer references unknown fromLegId: ${transfer.fromLegId}`,
          path: ["transfers", index, "fromLegId"]
        });
      }
      if (!toLeg) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer references unknown toLegId: ${transfer.toLegId}`,
          path: ["transfers", index, "toLegId"]
        });
      }
      if (!fromLeg || !toLeg) continue;

      const pairKey = `${transfer.fromLegId}->${transfer.toLegId}`;
      if (!consecutivePairs.has(pairKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer ${pairKey} does not connect consecutive legs.`,
          path: ["transfers", index]
        });
      }
      if (pairKeys.has(pairKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate transfer for leg pair ${pairKey}.`,
          path: ["transfers", index]
        });
      }
      pairKeys.add(pairKey);

      const fromDest = fromLeg.destinationStation.trim().toUpperCase();
      const toOrigin = toLeg.originStation.trim().toUpperCase();
      if (fromDest !== toOrigin) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer station mismatch: ${fromLeg.legId} arrives at ${fromDest} but ${toLeg.legId} departs from ${toOrigin}.`,
          path: ["transfers", index, "stationCode"]
        });
      }
      if (transfer.stationCode && transfer.stationCode.trim().toUpperCase() !== fromDest) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer stationCode (${transfer.stationCode}) does not match connecting station (${fromDest}).`,
          path: ["transfers", index, "stationCode"]
        });
      }
      if (Date.parse(toLeg.scheduledDeparture) < Date.parse(fromLeg.scheduledArrival)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer ${pairKey} has connecting departure before incoming arrival.`,
          path: ["transfers", index]
        });
      }
    }

    if (legs.length > 1) {
      for (let i = 0; i < legs.length - 1; i += 1) {
        const expectedPair = `${legs[i]!.legId}->${legs[i + 1]!.legId}`;
        if (!pairKeys.has(expectedPair)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Missing transfer connecting consecutive legs ${expectedPair}.`,
            path: ["transfers"]
          });
        }
      }
    }
  }
}

export const journeySchema: z.ZodType<Journey> = z
  .object({
    journeyId: journeyIdSchema,
    legs: z.array(journeyLegObjectSchema).min(1).max(10),
    transfers: z.array(transferObjectSchema).max(9),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema
  })
  .superRefine((journey, ctx) => {
    validateJourneyTopology(journey.legs, journey.transfers, ctx, false);
  });

export const createJourneyInputSchema = z
  .object({
    journeyId: journeyIdSchema.optional(),
    userId: z.string().min(1).max(100).optional(),
    status: z.enum(["draft", "active", "completed", "cancelled"]).default("active"),
    legs: z
      .array(
        journeyLegObjectSchema.partial({
          expectedDeparture: true,
          expectedArrival: true,
          delayMinutes: true,
          provenance: true
        })
      )
      .min(1)
      .max(10),
    transfers: z
      .array(
        transferObjectSchema.partial({
          scheduledBufferMinutes: true,
          effectiveBufferMinutes: true,
          riskLevel: true
        })
      )
      .max(9)
      .default([]),
    notificationPreferences: z
      .object({
        snsEnabled: z.boolean().default(true),
        minRiskLevel: riskLevelSchema.default("HIGH")
      })
      .default({ snsEnabled: true, minRiskLevel: "HIGH" }),
    scenario: simulatorScenarioSchema.optional()
  })
  .superRefine((input, ctx) => {
    validateJourneyTopology(input.legs, input.transfers, ctx, true);
  });

export type CreateJourneyInput = z.infer<typeof createJourneyInputSchema>;

export const assessJourneyRequestSchema: z.ZodType<AssessJourneyRequest> = z.object({
  journey: journeySchema
});

export const assessJourneyBodySchema = z
  .object({
    journey: journeySchema.optional(),
    scenario: simulatorScenarioSchema.optional(),
    forceRefresh: z.boolean().optional()
  })
  .strict();

export type AssessJourneyBody = z.infer<typeof assessJourneyBodySchema>;

export function parseWithSchema<S extends z.ZodType>(
  schema: S,
  input: unknown,
  label: string
): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
      .join("; ");
    throw new ValidationError(`Invalid ${label}: ${issues}`, result.error.issues);
  }
  return result.data;
}
