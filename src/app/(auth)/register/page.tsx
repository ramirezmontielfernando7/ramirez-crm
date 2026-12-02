import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isPublicSignupAllowed } from "@/server/auth/registration";
import { RegisterForm } from "./register-form";

export const dynamic = "force-dynamic";

/**
 * Codex V-REG-01: el formulario solo se muestra si el registro está abierto.
 * Si no, se explica cómo pedir acceso (el servidor igual rechaza el registro).
 */
export default async function RegisterPage() {
  const open = await isPublicSignupAllowed().catch(() => false);
  if (!open) {
    return (
      <Card className="shadow-md" data-testid="register-closed">
        <CardHeader>
          <CardTitle as="h2">El registro está cerrado</CardTitle>
          <CardDescription>
            Esta instancia ya tiene su organización. Pide acceso al propietario: te invitará por correo.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/login" className="text-sm font-medium underline">
            Ir a iniciar sesión
          </Link>
        </CardContent>
      </Card>
    );
  }
  return <RegisterForm />;
}
