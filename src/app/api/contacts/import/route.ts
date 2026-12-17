import { after } from "next/server";
import { z } from "zod";
import { apiError, withAuth } from "@/lib/api";
import { consentFromForm } from "@/server/contacts-io/consent-form";
import { readCsvForm } from "@/server/contacts-io/csv-form";
import { importContacts } from "@/server/contacts-io/import";
import {
  contactImportResult, enqueueContactImport, latestContactImport, runContactImportWorker,
} from "@/server/contacts-io/jobs";
import { IMPORT_ERROR_STATUS, ImportError } from "@/server/contacts-io/validate";

export const dynamic = "force-dynamic";

const privateHeaders = { "Cache-Control": "private, no-store" };

/** 021: conserva la respuesta inmediata de la API existente. La pantalla pide el modo en segundo plano. */
export const POST = withAuth(
  async (session, req: Request) => {
    const csv = await readCsvForm(req);
    if (!csv.ok) return csv.response;
    const consent = consentFromForm(session, csv.form);
    if (!consent.ok) return consent.response;
    const owner = { organizationId: session.organizationId, actorUserId: session.userId };
    const input = {
      fileName: csv.fileName,
      text: csv.text,
      tagName: String(csv.form.get("tagName") ?? "").trim() || null,
      createLeads: String(csv.form.get("createLeads") ?? "") === "true",
      consentAnswer: consent.answer,
      optOutTreatment: consent.treatment,
    };

    try {
      if (csv.form.get("background") === "true") {
        const key = z.string().regex(/^[A-Za-z0-9_-]{21,64}$/).safeParse(csv.form.get("requestId"));
        if (!key.success) return apiError(422, "invalid_request_id", "Falta el identificador de la importación");
        const job = await enqueueContactImport(owner, key.data, input);
        if (!job) return apiError(409, "import_active", "Ya tienes otra importación en curso. Espera a que termine.");
        after(runContactImportWorker);
        return Response.json({ job }, { status: 202, headers: privateHeaders });
      }
      const summary = await importContacts({ ...owner, ...input });
      return Response.json({ summary }, { headers: privateHeaders });
    } catch (err) {
      if (err instanceof ImportError) {
        return apiError(IMPORT_ERROR_STATUS[err.code], err.code, err.message);
      }
      throw err;
    }
  },
  { permission: "contacts.import" }
);

export const GET = withAuth(
  async (session, req: Request) => {
    const owner = { organizationId: session.organizationId, actorUserId: session.userId };
    const id = new URL(req.url).searchParams.get("result");
    if (id !== null) {
      const summary = await contactImportResult(owner, id);
      if (!summary) return apiError(404, "not_found", "El detalle ya no está disponible");
      return Response.json({ summary }, { headers: privateHeaders });
    }
    const job = await latestContactImport(owner);
    return Response.json({ job }, { headers: privateHeaders });
  },
  { permission: "contacts.import" }
);
