const { createChatGPTPlanRouter } = require('@librechat/api');
const { requireJwtAuth, requireSameOrigin, configMiddleware } = require('~/server/middleware');
const db = require('~/models');

module.exports = createChatGPTPlanRouter({
  db,
  serverHostId: process.env.CHATGPT_PLAN_HOST_ID,
  isPrincipalActive: db.isAgentTriggerPrincipalActive,
  requireJwtAuth,
  requireSameOrigin,
  configMiddleware,
});
