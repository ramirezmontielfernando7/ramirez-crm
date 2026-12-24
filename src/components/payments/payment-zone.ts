"use client";
import { operationDate } from "@/lib/operation-date";
import { createContext, useContext, useMemo } from "react";

export const PaymentZone = createContext("UTC");

export function usePaymentDate() {
  const timeZone = useContext(PaymentZone);
  return useMemo(() => operationDate(timeZone), [timeZone]);
}
