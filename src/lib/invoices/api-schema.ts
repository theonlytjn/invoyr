import { z } from "zod";
import { apiClientSchema } from "@/lib/clients/find-or-create";
import { composeSchema } from "./send-invoice-email";

/** The most a numeric(12,2) column holds. */
const MAX_AMOUNT = 9_999_999_999.99;

/** Rejects what the column would silently round, so totals always match their lines. */
const decimals = (places: number) => (n: number) => Number(n.toFixed(places)) === n;

const money = z.number().min(0).max(MAX_AMOUNT).refine(decimals(2), "Amounts can have at most 2 decimal places");

const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));

const optionalText = (max: number) => z.string().trim().max(max).optional();

export const apiInvoiceSchema = z
  .object({
    client_id: z.uuid().optional(),
    client: apiClientSchema.optional(),
    items: z
      .array(
        z.object({
          description: z.string().trim().min(1, "Each item needs a description").max(2000),
          quantity: z.number().positive().max(1_000_000).refine(decimals(4), "Quantities can have at most 4 decimal places"),
          unit_price: money,
          vat_rate: z.number().min(0).max(100).refine(decimals(2), "VAT rates can have at most 2 decimal places").default(0),
        })
      )
      .min(1, "Add at least one item")
      .max(100),
    issue_date: z.iso.date().optional(),
    due_date: z.iso.date().nullish(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .refine((v) => CURRENCIES.has(v), "Unknown currency code")
      .default("GBP"),
    po_number: optionalText(100),
    notes: optionalText(5000),
    terms: optionalText(5000),
    discount: money.default(0),
    external_ref: z.string().trim().min(1).max(200).optional(),
    send: z.boolean().default(false),
    compose: composeSchema.optional(),
  })
  .refine((v) => Boolean(v.client_id) !== Boolean(v.client), "Give either client_id or client, not both");

export type ApiInvoiceInput = z.infer<typeof apiInvoiceSchema>;
