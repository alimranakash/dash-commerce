export type MessageChannel = "EMAIL" | "SMS";
export type MessageDeliveryStatus = "BLOCKED" | "FAILED" | "SENT" | "SKIPPED";

/**
 * Every kind of message the platform can send. Adding one means adding a
 * template beside it — the key is what the delivery log is searched by when
 * someone asks "did the invite go out".
 */
export type MessageTemplateKey =
  /** A marketing campaign send. The only key here a shopper can opt out of. */
  | "campaign"
  | "order_confirmation"
  | "order_custom"
  | "otp_code"
  /** A counter sale's receipt, sent when the sale is completed. */
  | "sale_complete"
  /** A payment taken later on a sale that still owed. */
  | "sale_payment";

export type MessageDeliveryOutcome = {
  provider: string;
  providerMessageId: string | null;
  /** `SKIPPED` means nothing was configured and the message went to the log. */
  status: MessageDeliveryStatus;
};
