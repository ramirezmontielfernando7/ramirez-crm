# Cómo contribuir

¡Gracias por interesarte! Este proyecto es un fork de
[Vocero CRM](https://github.com/kevinrivm/vocero-crm) (MIT) y se mantiene con
specs, pruebas y CI.

## Antes de abrir un PR

1. Abre un issue o comenta uno existente para alinear la idea.
2. Lee [CLAUDE.md](CLAUDE.md) y [docs/mapa-del-codigo.md](docs/mapa-del-codigo.md):
   explican la arquitectura, el multi-tenancy (RLS) y las reglas de permisos.
3. Instala y corre localmente: ver [docs/getting-started.md](docs/getting-started.md).

## Checklist del PR

```bash
pnpm typecheck && pnpm lint && pnpm build && pnpm test
```

- Todo input externo se valida con Zod.
- Tablas nuevas con `organization_id` llevan la política RLS en su migración.
- Una migración por PR.
- Describe qué cambió, qué no probaste y cómo revertir.

## Código de conducta

Sé respetuoso. Las críticas van al código, no a las personas.
