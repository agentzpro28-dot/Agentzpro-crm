import { z } from "zod";
import {
  cleanUnitType, FACING_MAX, FLOOR_MAX, FLOOR_MIN, IMPORT_ROWS_MAX, LOCATION_MAX, PRICE_MAX, PRICE_MIN, PROJECT_NAME_MAX, PROJECT_TYPES,
  RERA_MAX, ROW_LABEL_MAX, SIZE_MAX, TOWER_NAME_MAX, TOWERS_MAX, UNIT_NUMBER_MAX, UNIT_STATUSES, UNIT_TYPE_MAX,
} from "@/features/projects/project-options";
import { AppError } from "@/lib/server/app-error";

const required = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => z.string().trim().max(max).nullable().transform((value) => value || null);

export const seenAt = z.iso.datetime({ offset: true });
export const unitStatus = z.enum(UNIT_STATUSES);

export const projectFields = z.object({
  name: required(PROJECT_NAME_MAX), type: z.enum(PROJECT_TYPES), location: optional(LOCATION_MAX), reraNumber: optional(RERA_MAX),
  towers: z.array(z.object({ id: z.uuid().nullable(), name: required(TOWER_NAME_MAX) }).strict()).max(TOWERS_MAX),
}).strict();

const unitBase = {
  floor: z.number().int().min(FLOOR_MIN).max(FLOOR_MAX).nullable(), rowLabel: optional(ROW_LABEL_MAX), number: required(UNIT_NUMBER_MAX),
  type: required(UNIT_TYPE_MAX).transform(cleanUnitType), sizeSqft: z.number().positive().max(SIZE_MAX).nullable(), facing: optional(FACING_MAX),
  price: z.number().int().min(PRICE_MIN).max(PRICE_MAX),
};
const onePlace = (unit: { floor: number | null; rowLabel: string | null }) => (unit.floor === null) !== (unit.rowLabel === null);

export const unitFields = z.object({ ...unitBase, towerId: z.uuid().nullable() }).strict().refine(onePlace);

export const importBody = z.object({
  importId: z.uuid(), fileName: required(200), checkOnly: z.boolean(),
  rows: z.array(z.object({ ...unitBase, row: z.number().int().positive(), tower: optional(TOWER_NAME_MAX), status: unitStatus }).strict().refine(onePlace))
    .min(1).max(IMPORT_ROWS_MAX),
}).strict();

export function requireId(id: string | null): string {
  if (!z.uuid().safeParse(id).success) throw new AppError("Request data is invalid.", { status: 400, code: "INVALID_REQUEST" });
  return id!;
}
