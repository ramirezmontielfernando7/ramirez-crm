# Política de seguridad

## Reportar una vulnerabilidad

Si encuentras una vulnerabilidad, **no abras un issue público**. Usa el
[reporte privado de GitHub](https://github.com/ramirezmontielfernando7/ramirez-crm/security/advisories/new)
(pestaña *Security* → *Report a vulnerability*).

Incluye: qué encontraste, cómo reproducirlo y qué impacto crees que tiene.
Respondemos lo antes posible; es un proyecto mantenido por una persona, así que
pueden pasar algunos días.

## Qué cubre

La última versión de la rama `main`. Los secretos (token de WhatsApp, llaves de
IA) se guardan cifrados en reposo (AES-256-GCM) y nunca se envían al cliente;
cada organización está aislada con RLS en PostgreSQL. Más detalle en
[docs/rls.md](docs/rls.md) y [docs/seguridad-dependencias.md](docs/seguridad-dependencias.md).
