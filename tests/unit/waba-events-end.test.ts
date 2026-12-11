import { describe, expect, it } from "vitest";
import { endsConnection } from "@/server/whatsapp/waba-events";

describe("account_update que corta la conexión", () => {
  it.each(["PARTNER_REMOVED", "partner_removed", " ACCOUNT_OFFBOARDED "])("%s corta", (event) => {
    expect(endsConnection({ event })).toBe(true);
  });
  it.each(["PARTNER_ADDED", "ACCOUNT_RECONNECTED", "", undefined])("%s no corta", (event) => {
    expect(endsConnection({ event })).toBe(false);
  });
});
