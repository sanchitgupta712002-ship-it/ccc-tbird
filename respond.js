const {
  buildPersonaPrompt,
  buildRepairPrompt,
  callAi,
  cleanModelText,
  getConfig,
  isRepetitiveResponse,
  parsePersonaPayload,
  providerLabel,
  readBody,
  requirePost,
  sendJson
} = require("../_lib/ai");

module.exports = async function handler(req, res) {
  if (!requirePost(req, res)) return;

  const config = getConfig();
  if (!config.apiKey) {
    sendJson(res, 503, { error: "AI API key is not configured" });
    return;
  }

  try {
    const payload = await readBody(req);
    const scenario = payload.scenario || {};
    const messages = payload.messages || [];
    const learnerText = payload.learnerText || "";

    const raw = await callAi(buildPersonaPrompt(scenario, messages, learnerText), 560, 0.72);
    let text = parsePersonaPayload(raw);

    if (isRepetitiveResponse(text, messages)) {
      const repaired = await callAi(buildRepairPrompt(scenario, messages, learnerText, text), 280, 0.78);
      text = parsePersonaPayload(repaired);
    }

    sendJson(res, 200, {
      text: cleanModelText(text),
      model: config.model,
      provider: providerLabel(config)
    });
  } catch (error) {
    sendJson(res, error.status || 500, { error: error.message || "AI response failed" });
  }
};
