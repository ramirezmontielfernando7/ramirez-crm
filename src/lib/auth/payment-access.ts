import type { Access } from "@/lib/db/tenant";
import type { PaymentPermission } from "./permissions";

/** El ajuste para abrir más chats nunca amplía el alcance financiero de un asesor. */
export function paymentAccess(access: Access): Access {
  return { ...access, chatView: "own" };
}

export const paymentProfiles = {
  "Administrador": ["payments.read", "payments.create", "payments.reconcile", "payments.manage", "payments.reports"],
  "Supervisor": ["payments.read", "payments.reports"],
  "Asesor": ["payments.read", "payments.create"],
  "Solo consulta": ["payments.read"],
  "Sin acceso": [],
} satisfies Record<string, PaymentPermission[]>;

export type PaymentMember = {
  memberId: string;
  name: string;
  role: "coordinador" | "asesor";
  permissions: PaymentPermission[];
  revision: number;
};
