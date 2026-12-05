// RCT Study Assistant server. Keeps the API key and instructions off the page.
import { SYSTEM_PROMPT } from "../../system-prompt.mjs";

// Tried in order; if one is retired the next is used, so a model retirement
// doesn't take the assistant down. Set ANTHROPIC_MODEL in Netlify to override.
const MODELS = [process.env.ANTHROPIC_MODEL, "claude-sonnet-5-5", "claude-sonnet-4-5", "claude-haiku-4-5"].filter(Boolean);
const MAX_MESSAGES = 20;
const MAX_CHARS = 12000;

// Always call Anthropic directly with TCFH's own key (ANTHROPIC_API_KEY in Netlify).
// We deliberately ignore ANTHROPIC_BASE_URL: Netlify's AI Gateway sets it and bills
// usage to Netlify credits, which used up most of the team's monthly allowance.
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function clean(messages) {
  const out = [];
  for (const m of (Array.isArray(messages) ? messages : []).slice(-MAX_MESSAGES)) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") continue;
    const content = m.content.slice(0, MAX_CHARS);
    if (!out.length && m.role !== "user") continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += "\n\n" + content;
    else out.push({ role: m.role, content });
  }
  return out;
}

export default async (req) => {
  if (req.method !== "POST") return json({ status: "ok", service: "RCT Study Assistant" });
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "Missing ANTHROPIC_API_KEY" }, 500);

  let body = {};
  try { body = await req.json(); } catch {}
  const messages = clean(body.messages);
  if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "No question" }, 400);

  let lastError = "";
  for (const model of MODELS) {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1500,
        system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const reply = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      return json({ reply, model });
    }
    lastError = `${res.status} ${data?.error?.type || ""} ${data?.error?.message || ""}`;
    console.error("Anthropic error", model, lastError);
    // Only move on to the next model when this one isn't available
    if (!(res.status === 404 || (res.status === 400 && /model/i.test(lastError)))) break;
  }
  return json({ error: "AI service error", detail: lastError }, 502);
};

export const config = { path: "/api/chat" };
