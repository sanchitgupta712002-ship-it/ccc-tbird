const { getConfig, providerLabel, sendJson } = require("./_lib/ai");

module.exports = function handler(req, res) {
  const config = getConfig();
  sendJson(res, 200, {
    configured: Boolean(config.apiKey),
    model: config.apiKey ? config.model : null,
    provider: config.apiKey ? providerLabel(config) : "Local fallback"
  });
};
