import { SOCIAL_PLATFORM_DEFINITIONS, type SocialPlatform } from "../social-platforms";

/** The platform's initial on its own colour. The name is always written beside it. */
export function SocialPlatformBadge({
  platform,
  size = "md"
}: {
  platform: SocialPlatform;
  size?: "md" | "sm";
}) {
  const { color, short } = SOCIAL_PLATFORM_DEFINITIONS[platform];

  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center rounded-lg font-bold text-white ${size === "sm" ? "h-6 w-6 text-[10px]" : "h-10 w-10 text-sm"}`}
      style={{ backgroundColor: color }}
    >
      {short}
    </span>
  );
}
