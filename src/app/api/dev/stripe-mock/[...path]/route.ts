import { randomBytes } from "node:crypto";
import { mockGuard } from "@/lib/dev-guard";

export const dynamic = "force-dynamic";

/**
 * 051 — Stripe de mentira para el self-test. Tras `mockGuard()`: 404
 * incondicional en producción. Imita lo que Dashfort usa —cuenta, aviso
 * (webhook), cliente, sesión de cobro y PaymentIntent— y expone `_state`
 * para que el arnés lea el secreto del aviso y lo que se pidió.
 */

type Ctx = { params: Promise<{ path: string[] }> };

type Session = { id: string; form: Record<string, string>; url: string; version: string | null };
const g = globalThis as unknown as {
  __stripeMock?: {
    n: number;
    canceled?: boolean;
    secret: string | null;
    endpoints: string[];
    sessions: Session[];
    failSessions: boolean;
    noExtraMethods: boolean;
    status: Record<string, "complete_paid" | "complete_unpaid" | "expired">;
  };
};
function state() {
  if (!g.__stripeMock)
    g.__stripeMock = {
      n: 0,
      secret: null,
      endpoints: [],
      sessions: [],
      failSessions: false,
      noExtraMethods: false,
      status: {},
    };
  return g.__stripeMock;
}

function unauthorized(req: Request): Response | null {
  const auth = req.headers.get("authorization") ?? "";
  if (!/^Bearer (sk|rk)_(test|live)_/.test(auth) || /malaLlave/.test(auth)) {
    return Response.json(
      { error: { type: "invalid_request_error", code: "api_key_invalid", message: "Invalid API Key provided" } },
      { status: 401 },
    );
  }
  return null;
}

async function formOf(req: Request): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const text = await req.text();
  for (const [k, v] of new URLSearchParams(text)) out[k] = v;
  return out;
}

async function handle(req: Request, ctx: Ctx): Promise<Response> {
  const denied = mockGuard();
  if (denied) return denied;
  const { path } = await ctx.params;
  const route = path.join("/");
  const s = state();
  const method = req.method;

  if (route === "_state") {
    return Response.json({ secret: s.secret, endpoints: s.endpoints, sessions: s.sessions });
  }
  if (route === "_reset") {
    g.__stripeMock = undefined;
    return Response.json({ ok: true });
  }
  if (route === "_no_extra_methods") {
    s.noExtraMethods = true;
    return Response.json({ ok: true });
  }
  if (route === "_cancel" && method === "POST") {
    s.canceled = true;
    return Response.json({ ok: true });
  }
  if (route === "_fail_sessions") {
    s.failSessions = true;
    return Response.json({ ok: true });
  }
  // El arnés decide cómo «va» una sesión: pagada, con la ficha emitida (sin pagar) o vencida.
  if (route.startsWith("_session/") && method === "POST") {
    const [, id, how] = route.split("/");
    if (id && (how === "complete_paid" || how === "complete_unpaid" || how === "expired")) s.status[id] = how;
    return Response.json({ ok: true });
  }
  if (route.startsWith("checkout/") && method === "GET") {
    return new Response(
      "<!doctype html><title>Stripe de prueba</title><h1>Página de pago de Stripe (de mentira)</h1>",
      {
        headers: { "content-type": "text/html; charset=utf-8" },
      },
    );
  }
  const bad = unauthorized(req);
  if (bad) return bad;

  if (route === "v1/account" && method === "GET") {
    return Response.json({ id: "acct_mock", business_profile: { name: "Negocio de prueba" } });
  }
  if (route === "v1/webhook_endpoints" && method === "POST") {
    s.secret = `whsec_mock_${randomBytes(12).toString("hex")}`;
    const id = `we_mock_${++s.n}`;
    s.endpoints.push(id);
    return Response.json({ id, secret: s.secret });
  }
  if (route.startsWith("v1/webhook_endpoints/") && method === "DELETE") {
    const id = route.split("/")[2] ?? "";
    s.endpoints = s.endpoints.filter((e) => e !== id);
    return Response.json({ id, deleted: true });
  }
  if (route === "v1/customers" && method === "POST") {
    return Response.json({ livemode: false, id: `cus_mock_${++s.n}` });
  }
  if (route === "v1/checkout/sessions" && method === "POST") {
    if (s.failSessions) {
      return Response.json({ error: { type: "api_error", message: "Stripe de mentira caído" } }, { status: 500 });
    }
    const form = await formOf(req);
    // Cuenta nueva sin OXXO/SPEI activados: Stripe rechaza todo lo que no sea tarjeta.
    if (
      s.noExtraMethods &&
      Object.entries(form).some(([k, v]) => k.startsWith("payment_method_types") && v !== "card")
    ) {
      return Response.json(
        { error: { type: "invalid_request_error", message: "The payment method type provided: oxxo is invalid." } },
        { status: 400 },
      );
    }
    const id = `cs_test_mock${++s.n}_${randomBytes(4).toString("hex")}`;
    const base = new URL(req.url).origin;
    const url = `${base}/api/dev/stripe-mock/checkout/${id}`;
    s.sessions.push({ id, form, url, version: req.headers.get("stripe-version") });
    return Response.json({ id, url, expires_at: Math.floor(Date.now() / 1000) + 86_400 });
  }
  if (route.startsWith("v1/checkout/sessions/") && method === "GET") {
    const id = route.split("/")[3] ?? "";
    const how = s.status[id];
    const known = s.sessions.find((x) => x.id === id);
    if (!known)
      return Response.json(
        { error: { type: "invalid_request_error", code: "resource_missing", message: "No such session" } },
        { status: 404 },
      );
    return Response.json({
      id,
      livemode: false,
      currency: "mxn",
      amount_total: Number(known.form["line_items[0][price_data][unit_amount]"]),
      subscription: known.form.mode === "subscription" ? "sub_mock_1" : null,
      mode: known.form.mode ?? "payment",
      status: how === "expired" ? "expired" : how ? "complete" : "open",
      payment_status: how === "complete_paid" ? "paid" : "unpaid",
      payment_intent: how && known.form.mode !== "subscription" ? "pi_" + id : null,
      customer_details: how
        ? {
            email:
              known.form.mode === "subscription"
                ? "suscriptora@example.com"
                : how === "complete_unpaid"
                  ? "clienta@example.com"
                  : "volvio@example.com",
          }
        : null,
    });
  }
  if (route.startsWith("v1/payment_intents/") && method === "GET") {
    const id = route.split("/")[2] ?? "";
    const session = s.sessions.find((r) => "pi_" + r.id === id);
    if (!session) return new Response(null, { status: 404 });
    const paid = s.status[session.id] === "complete_paid";
    const amount = Number(session.form["line_items[0][price_data][unit_amount]"]);
    return Response.json({
      id,
      livemode: false,
      currency: "mxn",
      amount,
      amount_received: paid ? amount : 0,
      status: paid ? "succeeded" : "requires_action",
      latest_charge: paid ? { payment_method_details: { type: "card" } } : null,
      next_action: paid ? null : { type: "oxxo_display_details" },
    });
  }
  if (route === "v1/subscriptions/sub_mock_1" && method === "GET") {
    const session = s.sessions.findLast((r) => r.form.mode === "subscription");
    if (session)
      return Response.json({
        id: "sub_mock_1",
        livemode: false,
        status: s.canceled ? "canceled" : "active",
        metadata: {
          organization_id: session.form["metadata[organization_id]"],
          link_id: session.form["metadata[link_id]"],
        },
        items: {
          data: [
            {
              price: { unit_amount: Number(session.form["line_items[0][price_data][unit_amount]"]) },
              current_period_end: Math.floor(Date.now() / 1000) + 86400,
            },
          ],
        },
      });
  }
  return new Response(null, { status: 404 });
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
