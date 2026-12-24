import { beforeEach, expect, it, vi } from "vitest";
import type { AssistantMessageMeta, AssistantProposal } from "@/lib/assistant-engine";
import type { SessionContext } from "@/lib/auth/session";
import { proposalTaskId, resolveProposals } from "@/server/assistant/apply";

const mocks = vi.hoisted(() => ({
  read: vi.fn(), save: vi.fn(), tools: vi.fn(), created: vi.fn(), run: vi.fn(),
}));
vi.mock("@/server/assistant/threads", () => ({ getAnswerMeta: mocks.read, saveAnswerMeta: mocks.save }));
vi.mock("@/server/assistant/tools", () => ({ assistantTools: mocks.tools, assistantContext: () => ({}) }));
vi.mock("@/server/work/tasks", () => ({ createdTaskIds: mocks.created, viewerOf: () => "viewer" }));

const input = { session: { organizationId: "org", userId: "actor" } as SessionContext, threadId: "hilo", messageId: "mensaje" };
const task: AssistantProposal = { id: "p1", tool: "create_task", label: "Llamar", args: {}, status: "unconfirmed" };
const send: AssistantProposal = { id: "p2", tool: "send_message", label: "Enviar", args: {}, status: "pending" };
const meta: AssistantMessageMeta = { sources: [], flags: [], queryCount: 0, modelCalls: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.tools.mockResolvedValue({
    write: [task, send].map(p => ({ name: p.tool, run: mocks.run, parse: { safeParse: () => ({ success: true, data: {} }) } })),
  });
  mocks.save.mockResolvedValue(true);
});

it("conciliar solo reconoce la tarea propia y deja intactos los envíos pendientes", async () => {
  mocks.read.mockResolvedValue({ ...meta, proposals: [task, send] });
  const taskId = proposalTaskId("org", "mensaje", task.id);
  mocks.created.mockResolvedValue(new Set([taskId]));
  expect(await resolveProposals({ ...input, action: "check" })).toMatchObject({
    ok: true, proposals: [{ status: "applied" }, send],
  });
  expect(mocks.created).toHaveBeenCalledWith("viewer", [taskId]);
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(mocks.run).not.toHaveBeenCalled();
});

it("sin permiso actual no se busca la tarea ni se modifica el resultado", async () => {
  mocks.read.mockResolvedValue({ ...meta, proposals: [task] });
  mocks.tools.mockResolvedValue({ write: [] });
  expect(await resolveProposals({ ...input, action: "check" })).toEqual({ ok: true, proposals: [task] });
  expect(mocks.created).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("un envío interrumpido tras reservar no vuelve a ejecutarse aunque falle la confirmación", async () => {
  let state = { ...meta, proposals: [send] };
  mocks.read.mockImplementation(async () => state);
  mocks.save.mockImplementationOnce(async (_org, _thread, _message, next) => {
    state = next;
    return true;
  }).mockRejectedValueOnce(new Error("desconexión"));
  mocks.run.mockResolvedValue({ summary: "Enviado" });
  await expect(resolveProposals({ ...input, action: "apply" })).rejects.toThrow("desconexión");
  expect(await resolveProposals({ ...input, action: "check" })).toMatchObject({ ok: true, proposals: [{ status: "unconfirmed" }] });
  expect(await resolveProposals({ ...input, action: "apply" })).toMatchObject({ ok: false, status: 409 });
  expect(mocks.run).toHaveBeenCalledOnce();
});
