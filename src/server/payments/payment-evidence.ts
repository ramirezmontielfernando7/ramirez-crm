/** Fechas remotas, en segundos Unix. Nunca sustituir por la hora del reintento. */
export function stripeDate(seconds: unknown): Date | null {
  if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds <= 0) return null;
  const result = new Date(seconds * 1000);
  return Number.isFinite(result.valueOf()) ? result : null;
}

export type ChargeBalance = {
  id?: string;
  amount?: number;
  created?: number;
  fee: number;
  net: number;
  available_on: number;
  currency: string;
  status: string;
};

/**
 * Una ficha OXXO o una orden pueden haberse creado mucho antes del pago.
 * Usar el asiento del cobro confirmado por Stripe o su aviso firmado de éxito.
 * Ignorar el cambio de divisa: los informes de Dashfort solo suman MXN.
 */
export function chargeEvidence(amount: number, tx?: ChargeBalance | null, confirmedAt?: Date | null) {
  if (!tx || tx.currency !== "mxn") {
    return { fee: null, net: null, availableAt: null, paidAt: confirmedAt ?? null };
  }
  if (!Number.isSafeInteger(amount) || amount <= 0 ||
      !Number.isSafeInteger(tx.fee) || !Number.isSafeInteger(tx.net) ||
      tx.fee < 0 || amount - tx.fee !== tx.net ||
      (tx.amount != null && tx.amount !== amount)) {
    throw new Error("El movimiento de Stripe no corresponde al importe del cobro.");
  }
  return {
    fee: tx.fee,
    net: tx.net,
    availableAt: stripeDate(tx.available_on),
    paidAt: stripeDate(tx.created) ?? confirmedAt ?? null,
  };
}
