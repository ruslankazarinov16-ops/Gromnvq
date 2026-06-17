import { eq } from "drizzle-orm";
import { db, schema } from "./db";

const DEFAULTS: Record<string, string> = {
  news_link_1: "https://t.me/GromVMagic",
  news_link_2: "https://t.me/MagicVgromV2",
  reviews_link: "https://t.me/otzivmagich",
  howto_link: "https://t.me/YRSinf",
};

export async function getSetting(key: string): Promise<string> {
  const row = await db
    .select()
    .from(schema.settingsTable)
    .where(eq(schema.settingsTable.key, key))
    .limit(1);
  return row[0]?.value ?? DEFAULTS[key] ?? "";
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db
    .insert(schema.settingsTable)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settingsTable.key, set: { value } });
}
