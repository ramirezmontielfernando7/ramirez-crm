import { describe, expect, it } from "vitest";
import {
  audienceAllows,
  avoidTopicsPrompt,
  hoursAllow,
  matchAvoidedTopic,
  normalizeControls,
  normalizeTopics,
  sameControls,
  MAX_AVOID_TOPICS,
} from "@/lib/agent-controls";
import { agentConfigSchema, emptyConfig, parseStoredConfig, sameConfig, toPromptConfig } from "@/server/agents/config";
import { buildAgentSystemPrompt } from "@/server/ai/prompts";

describe("temas que el agente no toca", () => {
  it("reconoce el tema aunque cambie el acento, el género o el número", () => {
    expect(matchAvoidedTopic("¿Hacen REEMBOLSOS si no me gusta?", ["reembolsos"])).toBe("reembolsos");
    expect(matchAvoidedTopic("quiero un reembolso", ["reembolsos"])).toBe("reembolsos");
    expect(matchAvoidedTopic("Mi papá es diabético", ["diabetes"])).toBe("diabetes");
    expect(matchAvoidedTopic("Quiero una cotización", ["reembolsos"])).toBeNull();
  });

  it("un tema de varias palabras pide casi todas, no una suelta", () => {
    expect(matchAvoidedTopic("¿tienen precios de mayoreo?", ["precios de mayoreo"])).toBe("precios de mayoreo");
    expect(matchAvoidedTopic("¿cuáles son sus precios?", ["precios de mayoreo"])).toBeNull();
  });

  it("sin temas o sin texto no hay coincidencia", () => {
    expect(matchAvoidedTopic("hola", [])).toBeNull();
    expect(matchAvoidedTopic("", ["reembolsos"])).toBeNull();
  });

  it("limpia la lista: sin vacíos, sin repetidos, con tope", () => {
    expect(normalizeTopics(["  Reembolsos ", "reembolsos", "", 5, "Garantías"])).toEqual(["Reembolsos", "Garantías"]);
    expect(normalizeTopics(Array.from({ length: 30 }, (_, i) => `tema ${i}`))).toHaveLength(MAX_AVOID_TOPICS);
  });

  it("el prompt lleva el bloque solo si hay temas", () => {
    expect(avoidTopicsPrompt([])).toBeNull();
    expect(avoidTopicsPrompt(["reembolsos"])).toContain("- reembolsos");
  });
});

describe("horario y audiencia", () => {
  it("horario", () => {
    expect(hoursAllow("always", true) && hoursAllow("always", false)).toBe(true);
    expect(hoursAllow("open", true)).toBe(true);
    expect(hoursAllow("open", false)).toBe(false);
    expect(hoursAllow("closed", false)).toBe(true);
    expect(hoursAllow("closed", true)).toBe(false);
  });
  it("audiencia", () => {
    expect(audienceAllows("all", { hasHumanOutbound: true, fromAd: false })).toBe(true);
    expect(audienceAllows("new", { hasHumanOutbound: false, fromAd: false })).toBe(true);
    expect(audienceAllows("new", { hasHumanOutbound: true, fromAd: true })).toBe(false);
    expect(audienceAllows("ads", { hasHumanOutbound: false, fromAd: true })).toBe(true);
    expect(audienceAllows("ads", { hasHumanOutbound: false, fromAd: false })).toBe(false);
  });
});

describe("controles en la config del agente", () => {
  it("lo guardado antes de PR C se lee como todo abierto", () => {
    const c = parseStoredConfig({ v: 1, displayName: "Ana" });
    expect(c?.controls).toEqual({ avoidTopics: [], audience: "all", hours: "always" });
  });
  it("un valor raro no tumba la lectura", () => {
    expect(normalizeControls({ audience: "x", hours: 3, avoidTopics: "no" })).toEqual({ avoidTopics: [], audience: "all", hours: "always" });
  });
  it("al escribir se validan y se limpian", () => {
    const ok = agentConfigSchema.parse({ displayName: null, controls: { avoidTopics: [" a ", "a"], audience: "ads", hours: "open" } });
    expect(ok.controls).toEqual({ avoidTopics: ["a"], audience: "ads", hours: "open" });
    expect(agentConfigSchema.safeParse({ displayName: null, controls: { audience: "otro" } }).success).toBe(false);
    expect(agentConfigSchema.parse({ displayName: null }).controls.audience).toBe("all");
  });
  it("cambiar un control cuenta como cambio al publicar", () => {
    const a = emptyConfig();
    expect(sameConfig(a, { ...a, controls: { ...a.controls, hours: "open" } })).toBe(false);
    expect(sameControls(a.controls, { ...a.controls })).toBe(true);
  });
  it("el prompt añade los temas solo si hay", () => {
    const base = emptyConfig();
    const sin = buildAgentSystemPrompt({ config: toPromptConfig(base), kb: [], stages: [], agenda: false });
    const con = buildAgentSystemPrompt({
      config: toPromptConfig({ ...base, controls: { ...base.controls, avoidTopics: ["reembolsos"] } }),
      kb: [],
      stages: [],
      agenda: false,
    });
    expect(sin).not.toContain("TEMAS QUE NO TOCAS");
    expect(con).toContain("TEMAS QUE NO TOCAS");
  });
});
