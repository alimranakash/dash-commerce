import { prisma } from "@dash/db";
import type { Prisma } from "@dash/db";

const automationInclude = {
  audience: { select: { name: true, rules: true } },
  coupon: { select: { code: true } }
} as const;

export async function listAutomationsForStore(storeId: string) {
  return prisma.smsAutomation.findMany({
    where: { storeId },
    include: {
      ...automationInclude,
      _count: { select: { campaigns: true } }
    },
    orderBy: { createdAt: "desc" }
  });
}

export async function getAutomationByIdForStore(storeId: string, automationId: string) {
  return prisma.smsAutomation.findFirst({
    where: { id: automationId, storeId },
    include: automationInclude
  });
}

export async function createAutomationRecord(data: Prisma.SmsAutomationUncheckedCreateInput) {
  return prisma.smsAutomation.create({ data });
}

export async function updateAutomationRecord(
  storeId: string,
  automationId: string,
  data: Prisma.SmsAutomationUncheckedUpdateManyInput
) {
  // Store-scoped in the statement that writes, so ownership cannot change
  // between the check and the update.
  const result = await prisma.smsAutomation.updateMany({
    where: { id: automationId, storeId },
    data
  });

  return result.count === 0 ? null : getAutomationByIdForStore(storeId, automationId);
}

export async function deleteAutomationRecord(storeId: string, automationId: string) {
  return prisma.smsAutomation.deleteMany({ where: { id: automationId, storeId } });
}

/** The campaigns an automation has started, newest first. */
export async function getAutomationRuns(storeId: string, automationId: string, take = 20) {
  return prisma.campaign.findMany({
    where: { automationId, storeId },
    orderBy: { createdAt: "desc" },
    select: {
      createdAt: true,
      failedCount: true,
      id: true,
      name: true,
      sentCount: true,
      status: true,
      totalCount: true
    },
    take
  });
}

/* -------------------------------------------------------------------------- */
/*                             The scheduler's side                           */
/* -------------------------------------------------------------------------- */

/** Switched-on automations whose next run has come, oldest first, across every store. */
export async function findDueAutomations(now: Date, take: number) {
  return prisma.smsAutomation.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    include: {
      ...automationInclude,
      store: { select: { timezone: true } }
    },
    orderBy: { nextRunAt: "asc" },
    take
  });
}

/**
 * Takes one run of an automation by moving its `nextRunAt` on.
 *
 * The run's old `nextRunAt` sits in the update's own where-clause, so two
 * scheduler ticks that read the same due automation cannot both run it: the
 * second updates nothing and gets `false`. Switching the automation off
 * between the read and the claim also makes the claim miss.
 */
export async function claimAutomationRun(automationId: string, dueAt: Date, nextRunAt: Date) {
  const claimed = await prisma.smsAutomation.updateMany({
    where: { enabled: true, id: automationId, nextRunAt: dueAt },
    data: { nextRunAt }
  });

  return claimed.count === 1;
}

export async function recordAutomationRun(automationId: string, ranAt: Date, note: string) {
  await prisma.smsAutomation.update({
    where: { id: automationId },
    data: { lastRunAt: ranAt, lastRunNote: note.slice(0, 500) }
  });
}
