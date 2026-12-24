import { createHash } from "node:crypto";
import type { AssistantMessageMeta, AssistantProposal } from "@/lib/assistant-engine";
import type { SessionContext } from "@/lib/auth/session";
import { logger } from "@/lib/log";
import { assistantContext, assistantTools } from "./tools";
import { getAnswerMeta, saveAnswerMeta } from "./threads";

/**
 * Asistente — aplicar (o descartar) lo que PROPUSO. Cada acción pendiente de
 * una respuesta corre con la herramienta del conector, con la sesión de quien
 * pulsa «Aplicar»: los permisos de hoy (no los de cuando se propuso) y la
 * misma puerta del CRM de siempre. Una acción que ya no se puede (el chat ya
 * no es suyo, perdió el permiso) queda «falló» con el motivo; las demás siguen.
 */

const log = logger("asistente");

/** Una respuesta a la vez: dos clics seguidos no aplican dos veces. */
const enCurso = new Set<string>();

type ApplyOutcome =
  | { ok: true; proposals: AssistantProposal[] }
  | { ok: false; status: number; code: string; message: string };

export async function resolveProposals(input: {
  session: SessionContext;
  threadId: string;
  messageId: string;
  action: "apply" | "cancel";
  /** Solo estas (las pendientes); sin lista, todas las pendientes. */
  ids?: string[];
}): Promise<ApplyOutcome> {
  const { session } = input;
  const key = `${session.organizationId}:${input.messageId}`;
  if (enCurso.has(key)) return { ok: false, status: 429, code: "assistant_busy", message: "Ya se están aplicando estos cambios." };
  enCurso.add(key);
  try {
    const meta = await getAnswerMeta(session.organizationId, session.userId, input.threadId, input.messageId);
    if (!meta?.proposals?.length) return { ok: false, status: 404, code: "not_found", message: "No hay cambios pendientes en esa respuesta." };
    const chosen = (p: AssistantProposal) => p.status === "pending" && (!input.ids || input.ids.includes(p.id));
    if (!meta.proposals.some(chosen)) return { ok: false, status: 409, code: "nothing_pending", message: "Esos cambios ya se aplicaron o se descartaron." };

    const tools = input.action === "apply" ? await assistantTools(session) : null;
    const conflict = { ok: false, status: 409, code: "proposal_changed", message: "La respuesta cambió. Actualiza el chat y comprueba los cambios." } as const;
    const save = (next: AssistantMessageMeta, expected: AssistantMessageMeta) =>
      saveAnswerMeta(session.organizationId, input.threadId, input.messageId, next, expected);
    if (input.action === "cancel") {
      const proposals = meta.proposals.map((p) => chosen(p) ? { ...p, status: "cancelled" as const } : p);
      if (!(await save({ ...meta, proposals }, meta))) return conflict;
      return { ok: true, proposals };
    }

    async function perform(p: AssistantProposal) {
      const tool = tools?.write.find((t) => t.name === p.tool);
      if (!tool) {
        p.status = "failed";
        p.result = "Ya no tienes permiso para este cambio.";
        return;
      }
      try {
        const parsed = tool.parse.safeParse(p.args);
        if (!parsed.success) {
          p.status = "failed";
          p.result = "Los datos del cambio ya no son válidos.";
          return;
        }
        const context = assistantContext(session);
        if (p.tool === "create_task") {
          // ID estable de servidor. Ningún parámetro del modelo puede elegirlo.
          context.taskId = proposalTaskId(session.organizationId, input.messageId, p.id);
        }
        const out = await tool.run(context, parsed.data);
        if (out.isError) {
          p.status = "failed";
          p.result = String((out.data as { error?: unknown }).error ?? out.summary ?? "No se pudo aplicar.").slice(0, 200);
        } else {
          p.status = "applied";
          p.result = out.summary.slice(0, 200);
        }
      } catch (err) {
        log.error("falló un cambio propuesto por el asistente", { org: session.organizationId, tool: p.tool, err });
        p.status = "failed";
        p.result = "Resultado por verificar. Comprueba el CRM antes de repetir esta acción.";
      }
    }

    // Reservar solo la siguiente acción y cerrar cada resultado antes de
    // continuar. Si cae el proceso, las demás siguen pendientes.
    let current = meta;
    for (const original of meta.proposals.filter(chosen)) {
      const target = current.proposals?.find(p => p.id === original.id);
      if (!target || !chosen(target)) return conflict;
      const reserved = {
        ...current,
        proposals: current.proposals!.map(p => p.id === target.id ? {
          ...p, status: "failed" as const,
          result: "Resultado por verificar. Comprueba el CRM antes de repetir esta acción.",
        } : p),
      };
      if (!(await save(reserved, current))) return conflict;
      const result = { ...target };
      await perform(result);
      let previous: AssistantMessageMeta = reserved;
      for (let retry = 0; ; retry++) {
        const proposals = previous.proposals!.map(p => p.id === target.id ? result : p);
        const next = { ...previous, proposals };
        if (await save(next, previous)) {
          current = next;
          break;
        }
        if (retry >= 3) return conflict;
        const latest = await getAnswerMeta(session.organizationId, session.userId, input.threadId, input.messageId);
        if (!latest?.proposals) return conflict;
        previous = latest;
      }
    }
    return { ok: true, proposals: current.proposals! };
  } finally {
    enCurso.delete(key);
  }
}

export function proposalTaskId(org: string, message: string, proposal: string): string {
  const id = createHash("sha256").update(JSON.stringify([org, message, proposal])).digest("hex");
  return "tsk_" + id.slice(0, 20);
}
