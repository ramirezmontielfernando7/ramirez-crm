/** Plazo fijo compartido por la ejecución local y la recuperación en otras réplicas. */
export const RUN_TIMEOUT_MS = 10 * 60 * 1000;
/** Deja que el proceso propietario cierre primero y registre el motivo. */
export const RUN_RECOVERY_GRACE_MS = 30_000;
