import type { Metadata } from "next";
import { getStorefrontBySlug } from "../../../modules/storefront/resolver";
import { notFound } from "next/navigation";

/**
 * The privacy policy and data-deletion page of a shop's own social media app.
 *
 * Every platform wants a public address for one before it lets an app go live,
 * and a small shop rarely has any. This says what Social Auto-Post does with
 * the account it is given, and nothing about the shop's other business, so it
 * must be kept true to `modules/social-posting/`.
 */

export const metadata: Metadata = { robots: { index: false }, title: "Social app privacy policy" };

type PageProps = { params: Promise<{ slug: string }> };

export default async function SocialAppPrivacyPage({ params }: PageProps) {
  const storefront = await getStorefrontBySlug((await params).slug);

  if (!storefront) {
    notFound();
  }

  const { name, setting } = storefront;
  const contact = [setting?.contactEmail, setting?.contactPhone].filter(Boolean).join(" or ");

  return (
    <main className="mx-auto grid max-w-2xl gap-4 px-5 py-12 text-[15px] leading-7 text-[#30313d]">
      <h1 className="m-0 text-2xl font-semibold text-[#20212a]">
        {name}: social app privacy policy
      </h1>
      <p className="m-0">
        {name} uses this app to post its own products to its own social media accounts. The app runs
        on StoreIM, the service that hosts the shop. Only the people who manage {name} sign in to
        it. Customers and followers never do.
      </p>

      <h2 className="m-0 mt-4 text-lg font-semibold text-[#20212a]">What it keeps</h2>
      <p className="m-0">
        For each account the shop connects: its name, username, profile picture address and ID, and
        the access token the platform issues, which is stored encrypted. It also keeps a list of the
        posts it made. It uses these only to publish the shop&apos;s products and show their status.
      </p>
      <p className="m-0">
        It does not collect information about followers, comments or messages, and it does not sell
        or share what it keeps.
      </p>

      <h2 className="m-0 mt-4 text-lg font-semibold text-[#20212a]" id="deletion">
        Deleting the data
      </h2>
      <p className="m-0">
        Someone who manages the shop can open Settings &gt; Social Auto-Post in StoreIM and
        disconnect the account. Its access token and profile details are deleted at once. The
        account&apos;s name stays in the shop&apos;s own list of past posts.
        {contact
          ? ` To have that removed too, or with any question, contact ${name} at ${contact}.`
          : ""}
      </p>
    </main>
  );
}
