import { prisma } from "@dash/db";
import { hasPlanFeature } from "../billing/subscription-limits";
import { moneyCents, outstandingSaleWhere } from "../campaigns/campaign-due";
import { normalizeBangladeshPhone } from "../courier/courier-phone";
import { errorForLog } from "../notifications/notifications.redact";
import { sendSms } from "../notifications/notifications.service";
import {
  getStoreSaleCompleteMessage,
  getStoreSaleSmsSwitches
} from "../notifications/store-messaging.service";
import { salePaymentSms, saleReceiptSms, saleSmsPriceCents } from "./sale-sms";

/**
 * Texting a counter customer about their sale, after the sale has committed.
 *
 * Both senders read the sale back from the database rather than taking figures
 * from the form, so the text says exactly what was saved. Both are silent about
 * every failure, as the order texts are: the sale is already recorded by the
 * time they run, and a gateway that is down must never turn a completed sale or
 * a taken payment into an error at the till.
 *
 * Neither is a marketing message, so a customer's campaign opt-out does not
 * stop them — this is their own purchase. The master switch, the seller's
 * switch for each text, the plan and the monthly allowance all still do.
 */

type SaleSmsStore = { currency: string; id: string; name: string };

/**
 * Whether the sale form and the payment box should offer each text. The plan is
 * re-read here rather than trusted from the switch, which a store may have
 * turned on before its plan lapsed.
 */
export async function getSaleSmsOffer(storeId: string) {
  const switches = await getStoreSaleSmsSwitches(storeId);

  if (!switches.complete && !switches.payment) {
    return switches;
  }

  return (await hasPlanFeature(storeId, "sms_notifications"))
    ? switches
    : { complete: false, payment: false };
}

/** The receipt, once a sale has just been completed. */
export async function sendSaleCompleteSms(store: SaleSmsStore, saleId: string) {
  try {
    if (!(await getSaleSmsOffer(store.id)).complete) {
      return;
    }

    const sale = await readSaleForSms(store.id, saleId);

    if (!sale || sale.status !== "COMPLETED") {
      return;
    }

    const recipient = await saleRecipient(store.id, sale);

    if (!recipient) {
      return;
    }

    await sendSms({
      message: saleReceiptSms({
        ...saleSmsPriceCents(
          moneyCents(sale.discount),
          sale.items.map((item) => ({
            discountCents: moneyCents(item.discount),
            quantity: item.quantity,
            unitPriceCents: moneyCents(item.unitPrice)
          }))
        ),
        currency: store.currency,
        customerDueCents: recipient.customerDueCents,
        customerName: sale.customer?.name ?? "",
        dueCents: moneyCents(sale.dueAmount),
        message: await getStoreSaleCompleteMessage(store.id),
        paidCents: moneyCents(sale.paidAmount),
        storeName: store.name,
        totalCents: moneyCents(sale.total)
      }),
      storeId: store.id,
      template: "sale_complete",
      to: recipient.phone
    });
  } catch (error) {
    console.error(`[sales] completion SMS failed for sale ${saleId}: ${errorForLog(error)}`);
  }
}

/** A payment taken on a sale that owed: what came in, and what is left. */
export async function sendSalePaymentSms(store: SaleSmsStore, saleId: string, amountCents: number) {
  try {
    if (amountCents <= 0 || !(await getSaleSmsOffer(store.id)).payment) {
      return;
    }

    const sale = await readSaleForSms(store.id, saleId);

    if (!sale || (sale.status !== "COMPLETED" && sale.status !== "RETURNED")) {
      return;
    }

    const recipient = await saleRecipient(store.id, sale);

    if (!recipient) {
      return;
    }

    await sendSms({
      message: salePaymentSms({
        amountCents,
        currency: store.currency,
        customerDueCents: recipient.customerDueCents,
        dueCents: moneyCents(sale.dueAmount),
        saleNumber: sale.saleNumber,
        storeName: store.name
      }),
      storeId: store.id,
      template: "sale_payment",
      to: recipient.phone
    });
  } catch (error) {
    console.error(`[sales] payment SMS failed for sale ${saleId}: ${errorForLog(error)}`);
  }
}

function readSaleForSms(storeId: string, saleId: string) {
  return prisma.sale.findFirst({
    select: {
      customer: { select: { name: true, phone: true } },
      customerId: true,
      discount: true,
      dueAmount: true,
      items: { select: { discount: true, quantity: true, unitPrice: true } },
      paidAmount: true,
      saleNumber: true,
      status: true,
      total: true
    },
    where: { id: saleId, storeId }
  });
}

/**
 * Who the text goes to, and what they owe across every sale. A walk-in sale
 * names nobody, and a number that is not a Bangladesh mobile is not texted.
 */
async function saleRecipient(
  storeId: string,
  sale: { customer: { phone: string } | null; customerId: string | null }
) {
  const phone = normalizeBangladeshPhone(sale.customer?.phone);

  if (!sale.customerId || !phone) {
    return null;
  }

  const owed = await prisma.sale.aggregate({
    _sum: { dueAmount: true },
    where: { ...outstandingSaleWhere(storeId), customerId: sale.customerId }
  });

  return { customerDueCents: moneyCents(owed._sum.dueAmount), phone };
}
