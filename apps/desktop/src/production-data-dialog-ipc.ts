import { z } from "zod";

export const BB_DESKTOP_PRODUCTION_DATA_DIALOG_CHOOSE_CHANNEL =
  "bb-desktop:production-data-dialog:choose";

export const PRODUCTION_DATA_DIALOG_CHOICES = [
  "import",
  "blank",
  "cancel",
] as const;

export const productionDataDialogChooseRequestSchema = z
  .object({
    choice: z.enum(PRODUCTION_DATA_DIALOG_CHOICES),
  })
  .strict();

export type ProductionDataDialogChooseRequest = z.infer<
  typeof productionDataDialogChooseRequestSchema
>;
