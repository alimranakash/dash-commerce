import Link from "next/link";
import { needsCoupon, READY_MESSAGES } from "../campaign-ready-messages";

/** The ready messages on the Templates page, each opening a new campaign draft. */
export function ReadyMessageList() {
  return (
    <section className="grid gap-4 rounded-xl border border-[#ececf5] bg-white px-6 py-6 shadow-[0_8px_24px_rgba(62,54,114,0.04)]">
      <div className="grid gap-1">
        <h2 className="m-0 text-base font-semibold text-[#20212a]">Ready messages</h2>
        <p className="m-0 text-sm leading-6 text-[#85869a]">
          Pick one to start a campaign. It opens as a draft you can edit, and nothing is sent until
          you send it.
        </p>
      </div>
      <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
        {READY_MESSAGES.map((message) => (
          <li
            className="flex flex-col gap-3 rounded-lg border border-[#ececf5] bg-[#fafaff] p-4"
            key={message.id}
          >
            <div>
              <h3 className="m-0 text-sm font-semibold text-[#20212a]">{message.label}</h3>
              <p className="m-0 mt-1 text-xs text-[#85869a]">
                {message.when}
                {needsCoupon(message.text.bn) ? " · needs a coupon" : ""}
              </p>
            </div>
            <p className="m-0 text-sm leading-6 text-[#30313d]" lang="bn">
              {message.text.bn}
            </p>
            <p className="m-0 text-xs leading-5 text-[#555762]" lang="en">
              {message.text.en}
            </p>
            <div className="mt-auto flex flex-wrap gap-2">
              {(["bn", "en"] as const).map((language) => (
                <Link
                  className="inline-flex items-center rounded-lg border border-[#7c3aed] bg-white px-3 py-2 text-xs font-medium text-[#6d3cf5] hover:bg-[#f7f3ff]"
                  href={`/dashboard/marketing/campaigns/new?ready=${message.id}&lang=${language}`}
                  key={language}
                >
                  {language === "bn" ? "Use in বাংলা" : "Use in English"}
                </Link>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
