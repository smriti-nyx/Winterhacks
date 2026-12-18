import { z } from "zod";
import type {
  AssessJourneyRequest,
  Journey,
  JourneyLeg,
  Transfer
} from "@winterhacks/shared/contracts";
import { ValidationError } from "../utils/errors.js";

const isoTimestampSchema = z
  .string()
  .min(10)
  .refine((val) => !Number.isNaN(Date.parse(val)), {
    message: "Must be a valid ISO-8601 timestamp."
  });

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

export const journeySchema: z.ZodType<Journey> = z
  .object({
    journeyId: z.string().min(1).max(100),
    legs: z.array(journeyLegSchema).min(1).max(10),
    transfers: z.array(transferSchema).max(9),
    createdAt: isoTimestampSchema,
    updatedAt: isoTimestampSchema
  })
  .superRefine((journey, ctx) => {
    const legIds = new Set(journey.legs.map((leg) => leg.legId));
    if (legIds.size !== journey.legs.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Each leg must have a unique legId.",
        path: ["legs"]
      });
    }

    for (const [index, leg] of journey.legs.entries()) {
      if (Date.parse(leg.scheduledArrival) <= Date.parse(leg.scheduledDeparture)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "scheduledArrival must be after scheduledDeparture.",
          path: ["legs", index, "scheduledArrival"]
        });
      }
    }

    for (const [index, transfer] of journey.transfers.entries()) {
      if (!legIds.has(transfer.fromLegId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer references unknown fromLegId: ${transfer.fromLegId}`,
          path: ["transfers", index, "fromLegId"]
        });
      }
      if (!legIds.has(transfer.toLegId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Transfer references unknown toLegId: ${transfer.toLegId}`,
          path: ["transfers", index, "toLegId"]
        });
      }
      if (transfer.fromLegId === transfer.toLegId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Transfer fromLegId and toLegId must differ.",
          path: ["transfers", index]
        });
      }
    }
  });

export const createJourneyInputSchema = z
  .object({
    journeyId: z.string().min(1).max(100).optional(),
    userId: z.string().min(1).max(100).default("anonymous"),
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
    scenario: z.string().min(1).max(64).optional()
  })
  .superRefine((input, ctx) => {
    const legIds = new Set<string>();
    for (const [index, leg] of input.legs.entries()) {
      if (!leg.legId || !leg.trainNumber || !leg.originStation || !leg.destinationStation || !leg.scheduledDeparture || !leg.scheduledArrival) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Leg is missing required scheduling fields.",
          path: ["legs", index]
        });
        continue;
      }
      if (legIds.has(leg.legId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate legId: ${leg.legId}`,
          path: ["legs", index, "legId"]
        });
      }
      legIds.add(leg.legId);

      if (Date.parse(leg.scheduledArrival) <= Date.parse(leg.scheduledDeparture)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "scheduledArrival must be after scheduledDeparture.",
          path: ["legs", index, "scheduledArrival"]
        });
      }
    }

    for (const [index, transfer] of input.transfers.entries()) {
      if (!transfer.fromLegId || !transfer.toLegId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Transfer must specify fromLegId and toLegId.",
          path: ["transfers", index]
        });
        continue;
      }
      if (!legIds.has(transfer.fromLegId) || !legIds.has(transfer.toLegId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Transfer references an unknown legId.",
          path: ["transfers", index]
        });
      }
      if (transfer.fromLegId === transfer.toLegId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Transfer fromLegId and toLegId must differ.",
          path: ["transfers", index]
        });
      }
    }
  });

export type CreateJourneyInput = z.infer<typeof createJourneyInputSchema>;

export const assessJourneyRequestSchema: z.ZodType<AssessJourneyRequest> = z.object({
  journey: journeySchema
});

export const assessJourneyBodySchema = z
  .object({
    journey: journeySchema.optional(),
    scenario: z.string().min(1).max(64).optional(),
    forceRefresh: z.boolean().optional()
  })
  .strict();

export type AssessJourneyBody = z.infer<typeof assessJourneyBodySchema>;

export const journeyIdSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_-]+$/, "journeyId must contain only alphanumeric characters, hyphens, or underscores.");


export function parseWithSchema<S extends z.ZodType>(
  schema: S,
  input: unknown,
  label: string
): z.output<S> {
  const result = schema.safeParse(input);

  if (!result.success) {
    const issues = result.error.issues
      .map(
        (issue) =>
          `${issue.path.join(".") || "root"}: ${issue.message}`
      )
      .join("; ");

    throw new ValidationError(
      `Invalid ${label}: ${issues}`,
      result.error.issues
    );
  }

  return result.data;
}
