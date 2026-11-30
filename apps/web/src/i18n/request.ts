import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { enMessages } from "../messages/en";

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const rawLocale = cookieStore.get("NEXT_LOCALE")?.value ?? "en";
  const locale = ["en", "hi", "gu", "mr", "pa", "ta", "te", "ml", "bn", "kn"].includes(rawLocale)
    ? rawLocale
    : "en";
  return {
    locale,
    messages: enMessages
  };
});
