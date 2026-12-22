"use client";
import { createContext, useContext, useMemo } from "react";

export const PaymentZone = createContext("UTC");

export function usePaymentDate() {
  const timeZone = useContext(PaymentZone);
  return useMemo(() => {
    const fmt = new Intl.DateTimeFormat("es-MX", {
      year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
      timeZone, timeZoneName: "short",
    });
    return (value: string | null) => value ? fmt.format(new Date(value)) : "—";
  }, [timeZone]);
}
