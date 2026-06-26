const {
  buildReportPrompt,
  callAi,
  getConfig,
  parseReportPayload,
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
    const markers = payload.markers || {};
    const raw = await callAi(buildReportPrompt(scenario, messages, markers), 900, 0.45);

    sendJson(res, 200, {
      report: parseReportPayload(raw),
      model: config.model,
      provider: providerLabel(config)
    });
  } catch (error) {
    sendJson(res, error.status || 500, { error: error.message || "AI report failed" });
  }
};
