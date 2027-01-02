import { after, NextResponse, type NextRequest } from "next/server";
import { hasPlanFeature } from "../../../../modules/billing/subscription-limits";
import { previewReel } from "../../../../modules/social-posting/social-reels.service";
import { requireStore } from "../../../../modules/stores/queries";

/**
 * `POST /api/social/reel` — the reel of one product, for the person about to
 * share it. Starts making it if there is none, and says whether it is ready.
 *
 * A route and not a server action because the page asks again every few seconds,
 * and actions queue behind each other.
 */

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const store = await requireStore();
  const body = (await request.json().catch(() => null)) as { productId?: unknown } | null;
  const productId = body?.productId;

  if (typeof productId !== "string" || !productId) {
    return NextResponse.json({ message: "Choose a product.", status: "failed" }, { status: 400 });
  }

  if (!(await hasPlanFeature(store.id, "social_auto_post"))) {
    return NextResponse.json({ lockedFeature: "social_auto_post", message: "", status: "failed" });
  }

  return NextResponse.json(
    await previewReel(store, productId, (work) => {
      after(() => work);
    })
  );
}
