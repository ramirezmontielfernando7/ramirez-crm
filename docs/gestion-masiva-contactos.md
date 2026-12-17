# Deshacer una carga y gestionar prospectos

En **Contactos → Gestión masiva**, el propietario puede aplicar cambios reversibles. No hay purga física de personas ni eliminación de conversaciones, cobros o consentimientos.

## Elegir a quiénes cambiar

- **Carga:** selecciona el archivo por nombre, fecha e identificador. Solo se modifican las altas exclusivas de ese lote. Si el contacto ya existía al importarlo o también figura en otra carga registrada, queda protegido. No se revierten ediciones, etiquetas ni cambios de consentimiento de contactos preexistentes.
- **Etiqueta:** afecta a todos los elegibles de una etiqueta manual, incluso en otras páginas y cargas. No hereda el filtro de búsqueda. Úsala únicamente cuando quieras cambiar a todo ese grupo. No se ofrecen etiquetas automáticas como sustituto del historial de cargas.
- **Selección:** marca los contactos específicos que quieres gestionar (máximo 500 identificadores por solicitud).
- **Recuperar:** elige una operación previa. Solo revierte las marcas de esa operación; otra pausa, archivo, baja o revocación de consentimiento se conserva.

Las cargas de antes de esta versión no tienen trazabilidad suficiente: **no se infiere un lote por nombre del archivo, fecha ni etiqueta compartida**. Para esos casos usa una selección o una etiqueta manual que hayas comprobado.

## Elegir la acción

1. **Deshabilitar prospectos** (predeterminada): pausa el seguimiento, retira del embudo y excluye de campañas; mantiene el contacto.
2. **Eliminar prospectos:** envía las fichas de prospecto a la papelera, sin quitar los contactos. También quedan fuera de campañas.
3. **Eliminar contactos y sus fichas:** los retira de Contactos, del embudo y de las campañas. El historial necesario se conserva.

Revisa los números, las exclusiones y la muestra antes de escribir el verbo y la cantidad exacta. Una confirmación vencida (10 minutos), repetida o cuya selección haya cambiado exige volver a revisar. La acción no dispara campañas ni envíos. No revoca mensajes que ya hubieran salido a un proveedor; al recuperar, los contactos vuelven a estar sujetos a la elegibilidad y a los consentimientos vigentes.

## Operación y seguridad

- Permiso `contacts.bulk` exclusivo del propietario; aislamiento de empresa, sin números personales, laboratorios ni grupos. Máximo 50,000 candidatos por revisión.
- `contact_import_batch` y `contact_import_member` registran la procedencia en la misma transacción que la importación, no otra copia del CSV. El vencimiento del recibo temporal no rompe la recuperación.
- `contact_bulk_action` registra autor, selección descriptiva, operación, fecha y cantidad. La confirmación está firmada para usuario, empresa, acción y conjunto revisado. Bloqueo ordenado y actualizaciones en bloques de 1,000 dentro de una transacción.
- Rama apilada sobre importación en segundo plano. El orden previsto es 0089 → 0090 (importación) → 0091 (gestión masiva). Antes de integrar, conciliar el diario y las fechas de las demás ramas pendientes para que no se omitan migraciones ni se repitan números. No desplegar directamente esta rama.
- Antes de habilitar las bajas, actualizar todos los procesos que se encarguen de campañas. No volver a un código que ignore las marcas mientras existan bajas activas. La reversa manual `scripts/sql/0091-reversa.sql` aborta cuando hay bajas activas y destruye el historial del módulo; exige respaldo y conciliación previos.

## Verificación en ambiente aislado

En PostgreSQL de pruebas con RLS, ejecutar `vitest run -c vitest.db.config.ts tests/db/gestion-masiva-contactos.test.ts tests/db/importacion-segundo-plano.test.ts`. Para la prueba visual: importar 13,000 filas sintéticas, un teléfono repetido y una fila sin teléfono, con alta en el embudo. Pausar por carga y restaurar; enviar a papelera por etiqueta y restaurar; quitar una sola ficha seleccionada y restaurar. Revisar los conteos del embudo y de Contactos tras cada paso, que no haya mensajes ni campañas y que el cuadro no se desborde en escritorio y móvil.
