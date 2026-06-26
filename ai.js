const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

function getConfig() {
  const openaiKey = process.env.OPENAI_API_KEY || process.env.API_KEY || "";
  const groqKey = process.env.GROQ_API_KEY || "";
  const explicitProvider = String(process.env.AI_PROVIDER || "").trim().toLowerCase();
  const requestedModel = String(process.env.AI_MODEL || "").trim();

  let provider = "openai";
  if (explicitProvider === "groq" || explicitProvider === "openai") {
    provider = explicitProvider;
  } else if (groqKey || openaiKey.startsWith("gsk_") || requestedModel.startsWith("openai/gpt-oss")) {
    provider = "groq";
  }

  const apiKey = provider === "groq" ? groqKey || openaiKey : openaiKey;
  const model = requestedModel || (provider === "groq" ? DEFAULT_GROQ_MODEL : DEFAULT_OPENAI_MODEL);

  return { provider, apiKey, model };
}

function providerLabel(config) {
  return config.provider === "groq" ? "Groq Chat Completions API" : "OpenAI Responses API";
}

function sendJson(res, status, payload) {
  res.status(status);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function requirePost(req, res) {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return false;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return false;
  }
  return true;
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");

  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

async function callAi(prompt, maxOutputTokens = 600, temperature = 0.7) {
  const config = getConfig();
  if (!config.apiKey) {
    const error = new Error("AI API key is not configured");
    error.status = 503;
    throw error;
  }

  if (config.provider === "groq") {
    return callGroq(config, prompt, maxOutputTokens, temperature);
  }
  return callOpenAI(config, prompt, maxOutputTokens);
}

async function callOpenAI(config, prompt, maxOutputTokens) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "GlobalSyncVercel/1.0"
    },
    body: JSON.stringify({
      model: config.model,
      input: [
        {
          role: "developer",
          content: [
            {
              type: "input_text",
              text: "Follow the GlobalSync simulation task exactly. Prioritize role fidelity, safety, continuity, cultural nuance, and concise output."
            }
          ]
        },
        { role: "user", content: [{ type: "input_text", text: prompt }] }
      ],
      max_output_tokens: maxOutputTokens
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw apiError("OpenAI API", response.status, data);
  }

  const text = extractOpenAIText(data);
  if (!text) throw new Error("OpenAI response did not contain text output");
  return text;
}

async function callGroq(config, prompt, maxOutputTokens, temperature) {
  const body = {
    model: config.model,
    messages: [
      {
        role: "system",
        content: "Follow the GlobalSync simulation task exactly. Prioritize role fidelity, safety, continuity, cultural nuance, and concise output."
      },
      { role: "user", content: prompt }
    ],
    max_completion_tokens: maxOutputTokens,
    temperature
  };

  if (config.model.startsWith("openai/gpt-oss")) {
    body.reasoning_effort = "low";
  }

  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "GlobalSyncVercel/1.0"
    },
    body: JSON.stringify(body)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw apiError("Groq API", response.status, data);
  }

  const text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error("Groq response did not contain text output");
  return text;
}

function apiError(label, status, data) {
  const details = data && (data.error && (data.error.message || data.error) || data.message || JSON.stringify(data));
  const error = new Error(`${label} returned ${status}${details ? `: ${String(details).slice(0, 400)}` : ""}`);
  error.status = 502;
  return error;
}

function extractOpenAIText(data) {
  if (typeof data.output_text === "string") return data.output_text;
  const chunks = [];
  for (const item of data.output || []) {
    for (const content of item.content || []) {
      if (typeof content.text === "string") chunks.push(content.text);
    }
  }
  return chunks.join("\n").trim();
}

function formatTranscript(messages) {
  if (!messages || !messages.length) return "No previous transcript.";
  return messages
    .map((message) => {
      const sender = message.sender || "Unknown";
      const role = message.role || "";
      const text = message.text || "";
      return `${sender} (${role}): ${text}`;
    })
    .join("\n");
}

function previousPersonaMoves(messages) {
  const personaMessages = (messages || [])
    .filter((message) => message.type === "agent" || (message.sender && message.sender !== "You" && message.type !== "system"))
    .map((message) => cleanModelText(message.text || ""))
    .filter(Boolean)
    .slice(-5);
  return personaMessages.length ? personaMessages.map((item) => `- ${item.slice(0, 240)}`).join("\n") : "- None yet.";
}

function buildPersonaPrompt(scenario, messages, learnerText) {
  const persona = scenario.persona || {};
  const transcript = formatTranscript((messages || []).slice(-14));
  const scenarioJson = JSON.stringify({
    title: scenario.title,
    objective: scenario.objective,
    learnerRole: scenario.learnerRole,
    brief: scenario.brief,
    successCriteria: scenario.successCriteria || [],
    persona,
    wildcard: scenario.wildcard || {}
  }, null, 2);

  return `
You are the AI simulation engine for GlobalSync, a Thunderbird School of Global Management cross-cultural leadership practice platform.

Act ONLY as the AI persona in the scenario. Do not act as a coach, narrator, evaluator, or generic assistant. Do not mention prompts, rubrics, AI, or that you are a simulation.

Rules:
- Teach cross-cultural leadership without stereotyping. Treat cultural variables as scenario-specific communication tendencies.
- Stay psychologically realistic: preserve dignity, respond to trust or face threats, and reveal constraints gradually when the learner earns trust.
- Keep continuity with the transcript. Never repeat the same answer or re-ask a question that has already been answered well enough.
- If the learner gives a concrete proposal, do not reset to discovery. Accept, refuse, counteroffer, request authority, assign owners, escalate, or document the agreement.
- If missing information belongs to your persona's own organization or expertise, define a reasonable work package yourself instead of asking the learner to guess it.
- If the learner sets a hard constraint, negotiate scope, staffing, risk controls, approval, or commercial terms inside that constraint before asking to change it.
- Ask at most one focused question. Prefer a concrete counterproposal over another broad question.
- Do not begin with your name, role, or a speaker label.
- Keep the reply 45-110 words, natural, specific, and first person as the persona.

Return ONLY valid JSON:
{
  "response": "persona reply only, no speaker label",
  "plannedMove": "accept | refuse | counteroffer | reveal constraint | request authority | propose escalation | repair trust | document agreement"
}

Scenario:
${scenarioJson}

Recent transcript:
${transcript}

Recent persona moves to avoid repeating:
${previousPersonaMoves(messages)}

Latest learner message:
${learnerText}
`.trim();
}

function buildRepairPrompt(scenario, messages, learnerText, rejectedText) {
  const persona = scenario.persona || {};
  return `
Revise this GlobalSync persona response because it was repetitive, generic, or did not advance the business conversation.

Persona: ${persona.name || "AI persona"} / ${persona.role || ""}
Scenario: ${scenario.title || "GlobalSync scenario"}

Recent transcript:
${formatTranscript((messages || []).slice(-14))}

Recent persona moves to avoid:
${previousPersonaMoves(messages)}

Latest learner message:
${learnerText}

Rejected draft:
${rejectedText}

Write a different persona response. It must be natural, specific, 45-100 words, no speaker label, and make one concrete move.
`.trim();
}

function buildReportPrompt(scenario, messages, markers) {
  return `
You are GlobalSync's debrief assistant for Thunderbird cross-cultural leadership practice.

Create a learner report grounded in the transcript. Be specific, evidence-based, formative, and culturally nuanced. Do not overclaim. Do not stereotype.

Return ONLY valid JSON:
{
  "overall": 0,
  "narrative": "one concise paragraph",
  "scores": [
    {"label": "Inquiry quality", "value": 0},
    {"label": "Feedback specificity", "value": 0},
    {"label": "Trust building", "value": 0},
    {"label": "Adaptability", "value": 0},
    {"label": "Action closure", "value": 0}
  ],
  "strengths": ["two concrete strengths"],
  "misses": ["two concrete missed opportunities"],
  "evidence": {
    "best": "short transcript excerpt or paraphrase",
    "closure": "short transcript excerpt or paraphrase",
    "risk": "short transcript excerpt or paraphrase"
  },
  "prompts": ["four reflection questions"]
}

Scenario: ${scenario.title || "GlobalSync scenario"}
Rubric: ${JSON.stringify(scenario.rubric || [])}
Local marker counts: ${JSON.stringify(markers || {})}

Transcript:
${formatTranscript(messages || [])}
`.trim();
}

function parsePersonaPayload(rawText) {
  try {
    const parsed = parseJsonObject(rawText);
    if (parsed && typeof parsed.response === "string" && parsed.response.trim()) {
      return cleanModelText(parsed.response);
    }
  } catch (error) {
    // Fall through to plain-text cleanup.
  }
  return cleanModelText(rawText);
}

function parseReportPayload(rawText) {
  const report = parseJsonObject(rawText);
  const scores = Array.isArray(report.scores) ? report.scores : [];
  return {
    overall: clamp(Number(report.overall) || 0, 0, 100),
    narrative: String(report.narrative || "The conversation generated evidence for reflection.").trim(),
    scores: scores.map((score) => ({
      label: String(score.label || "Skill").trim(),
      value: clamp(Number(score.value) || 0, 0, 100)
    })).slice(0, 5),
    strengths: normalizeStringList(report.strengths).slice(0, 3),
    misses: normalizeStringList(report.misses).slice(0, 3),
    evidence: {
      best: String((report.evidence && report.evidence.best) || "No strong inquiry moment was detected.").trim(),
      closure: String((report.evidence && report.evidence.closure) || "No clear action-closing statement was detected.").trim(),
      risk: String((report.evidence && report.evidence.risk) || "No high-risk assumption phrase was detected.").trim()
    },
    prompts: normalizeStringList(report.prompts).slice(0, 4)
  };
}

function isRepetitiveResponse(candidate, messages) {
  const candidateTokens = contentTokens(candidate);
  if (candidateTokens.size < 8) return false;

  const recentPersona = (messages || [])
    .filter((message) => message.type === "agent" || (message.sender && message.sender !== "You" && message.type !== "system"))
    .map((message) => message.text || "")
    .slice(-4);

  for (const previous of recentPersona) {
    const previousTokens = contentTokens(previous);
    if (!previousTokens.size) continue;
    let overlap = 0;
    for (const token of candidateTokens) {
      if (previousTokens.has(token)) overlap += 1;
    }
    if (overlap / Math.max(1, Math.min(candidateTokens.size, previousTokens.size)) >= 0.62) {
      return true;
    }
  }
  return false;
}

function contentTokens(text) {
  const stopwords = new Set([
    "the", "and", "that", "with", "you", "your", "for", "this", "are", "will", "can",
    "could", "would", "have", "has", "our", "from", "what", "when", "then", "than",
    "into", "about", "while", "still", "also", "tell", "know", "need", "want", "thank",
    "thanks", "please"
  ]);
  const words = String(text || "").toLowerCase().match(/[a-z][a-z'-]{2,}/g) || [];
  return new Set(words.filter((word) => !stopwords.has(word)));
}

function parseJsonObject(text) {
  const raw = String(text || "").trim();
  const match = raw.match(/\{[\s\S]*\}/);
  return JSON.parse(match ? match[0] : raw);
}

function cleanModelText(text) {
  let cleaned = String(text || "").replace(/\s+/g, " ").trim().replace(/^"|"$/g, "");
  cleaned = cleaned.replace(/^[A-Za-z .'-]{2,60}\s*\([^)]+\):\s*/, "");
  cleaned = cleaned.replace(/^[A-Za-z .'-]{2,60}:\s*/, "");
  return cleaned
    .replace(/[\u2010\u2011\u2012\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ")
    .trim();
}

function normalizeStringList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

module.exports = {
  buildPersonaPrompt,
  buildRepairPrompt,
  buildReportPrompt,
  callAi,
  cleanModelText,
  getConfig,
  isRepetitiveResponse,
  parsePersonaPayload,
  parseReportPayload,
  providerLabel,
  readBody,
  requirePost,
  sendJson
};
