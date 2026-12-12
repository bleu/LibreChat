const { createLoadConfigModels, listChatGPTModels, fetchModels } = require('@librechat/api');
const { getAppConfig } = require('./app');
const db = require('~/models');

const loadConfigModels = createLoadConfigModels({
  getAppConfig,
  getUserKeyValues: db.getUserKeyValues,
  listChatGPTModels: (userId) => listChatGPTModels(db, userId),
  fetchModels,
});

module.exports = loadConfigModels;
