/** Los instantes de importación y cobro usan UTC salvo selección explícita. */
export function operationDate(timeZone = "UTC") {
  const fmt = new Intl.DateTimeFormat("es-MX", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    timeZone, timeZoneName: "short",
  });
  return (value: string | null) => value ? fmt.format(new Date(value)) : "—";
}

export const batchDate = operationDate();
