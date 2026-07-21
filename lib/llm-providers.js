/**
 * 职鲸 LLM Provider 预设系统
 */
const LLM_PROVIDERS = {
  deepseek: { name: 'DeepSeek', endpoint: 'https://api.deepseek.com/v1', models: ['deepseek-chat', 'deepseek-reasoner'], defaultModel: 'deepseek-chat', requiresJsonMode: true, authHeader: 'Authorization', authPrefix: 'Bearer ', description: '性价比高，中文能力强', website: 'https://platform.deepseek.com' },
  openai: { name: 'OpenAI', endpoint: 'https://api.openai.com/v1', models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini'], defaultModel: 'gpt-4.1-mini', authHeader: 'Authorization', authPrefix: 'Bearer ', description: '综合能力最强，价格较高', website: 'https://platform.openai.com' },
  claude: { name: 'Claude (API 兼容)', endpoint: 'https://api.anthropic.com/v1', models: ['claude-fable-5', 'claude-sonnet-5', 'claude-haiku-4-5', 'claude-opus-4-8'], defaultModel: 'claude-sonnet-5', authHeader: 'x-api-key', authPrefix: '', description: '深度推理能力强', website: 'https://console.anthropic.com' },
  qwen: { name: '通义千问 (阿里云)', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-turbo', 'qwen-plus', 'qwen-max'], defaultModel: 'qwen-plus', authHeader: 'Authorization', authPrefix: 'Bearer ', description: '阿里云大模型，中文优化', website: 'https://dashscope.console.aliyun.com' },
  zhipu: { name: '智谱 GLM', endpoint: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-4-flash', 'glm-4-plus', 'glm-4-air'], defaultModel: 'glm-4-flash', authHeader: 'Authorization', authPrefix: 'Bearer ', description: '国产大模型，响应快', website: 'https://open.bigmodel.cn' },
  moonshot: { name: 'Moonshot (月之暗面)', endpoint: 'https://api.moonshot.cn/v1', models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'], defaultModel: 'moonshot-v1-32k', authHeader: 'Authorization', authPrefix: 'Bearer ', description: '长文本处理能力强', website: 'https://platform.moonshot.cn' },
  custom: { name: '自定义', endpoint: '', models: [], defaultModel: '', authHeader: 'Authorization', authPrefix: 'Bearer ', description: '手动填写 OpenAI 兼容 API 地址', website: '' },
};
function getChatEndpoint(providerKey, customEndpoint) {
  const provider = LLM_PROVIDERS[providerKey]; if (!provider) return customEndpoint || '';
  const base = (providerKey === 'custom' ? customEndpoint : provider.endpoint) || ''; if (!base) return '';
  const trimmed = base.trim().replace(/\/$/, ''); return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}
function buildHeaders(providerKey, apiKey) {
  const provider = LLM_PROVIDERS[providerKey] || LLM_PROVIDERS.custom;
  const headers = { 'Content-Type': 'application/json' };
  headers[provider.authHeader] = provider.authPrefix + (apiKey || '');
  return headers;
}
function buildRequestBody(providerKey, model, messages, options = {}) {
  const provider = LLM_PROVIDERS[providerKey] || LLM_PROVIDERS.custom;
  const body = { model: model || provider.defaultModel, messages, temperature: options.temperature ?? 0.35, max_tokens: options.maxTokens ?? 1800 };
  if (options.jsonMode && provider.requiresJsonMode) body.response_format = { type: 'json_object' };
  return body;
}
function extractResponseText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.map(part => part?.text || '').join('');
  return content || '';
}
