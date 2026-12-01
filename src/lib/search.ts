/**
 * Coincidencia de búsqueda tolerante, compartida por Bandeja y Contactos.
 *
 * Dos reglas nacidas de uso real:
 * 1. Sin acentos ni mayúsculas — "jose" encuentra a "José".
 * 2. El teléfono se compara por DÍGITOS: la UI lo pinta "+52 462 134 9768" y
 *    la BD lo guarda "524621349768", así que teclear el número tal como se ve
 *    (o pegarlo con espacios/guiones/paréntesis) no encontraba nada.
 */

const DIACRITICS = /[̀-ͯ]/g;

export function normalizeText(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(DIACRITICS, "");
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * Los dígitos con que se busca un teléfono (V-INB-06 / V-CON-02). Un número
 * COMPLETO se compara por sus últimos 10 dígitos (el número nacional): así
 * «+52 998…», «+52 1 998…», «521998…» y «998…» encuentran la misma ficha
 * aunque la columna lo guarde con o sin el «1» histórico. Un fragmento
 * (menos de 10 dígitos, o con letras) se busca tal cual.
 */
export function phoneSearchDigits(query: string): string {
  const digits = digitsOnly(query);
  const q = query.trim();
  const shape = /^[\d\s\-().+]+$/.test(q);
  return shape && digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Mínimo de dígitos para tratar la consulta como teléfono: un "1" suelto
 * emparejaría con medio directorio.
 */
const MIN_PHONE_DIGITS = 3;

export function matchesQuery(
  query: string,
  fields: { text?: (string | null | undefined)[]; phone?: string | null }
): boolean {
  const q = normalizeText(query.trim());
  if (!q) return true;

  const inText = (fields.text ?? []).some(
    (value) => value != null && normalizeText(value).includes(q)
  );
  if (inText) return true;

  const queryDigits = phoneSearchDigits(query);
  if (queryDigits.length < MIN_PHONE_DIGITS || !fields.phone) return false;
  return digitsOnly(fields.phone).includes(queryDigits);
}
