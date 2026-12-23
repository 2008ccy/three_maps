export type AiProtocol = 'openai' | 'gemini';

export type AiPresetId = 'openai-compatible' | 'deepseek' | 'zhipu' | 'qwen' | 'gemini';

export type AiPreset = {
  id: AiPresetId;
  label: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  hint: string;
};

export type AiConfig = {
  preset: AiPresetId;
  protocol: AiProtocol;
  apiKey: string;
  baseUrl: string;
  model: string;
};

export const AI_CONFIG_STORAGE_KEY = 'three-maps:ai-config:v1';

export const AI_PRESETS: readonly AiPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    hint: '兼容 OpenAI 接口，填入 DeepSeek API Key 即可使用。',
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    hint: '使用智谱开放平台 API Key（glm-4-flash 通常有免费额度）。',
  },
  {
    id: 'qwen',
    label: '通义千问（DashScope）',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-turbo',
    hint: '使用阿里云百炼 / DashScope 的兼容模式 API Key。',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    hint: '使用 Google AI Studio 申请的 Gemini API Key。',
  },
  {
    id: 'openai-compatible',
    label: '自定义 OpenAI 兼容接口',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    hint: '支持任意 OpenAI /v1/chat/completions 兼容服务或代理地址。',
  },
] as const;

// API Key 默认留空；请勿将真实密钥提交到公开仓库。
// 需要演示时可在页面「接口配置」中临时填入（仅保存在当前标签页 sessionStorage）。
export const DEFAULT_AI_CONFIG: AiConfig = {
  preset: 'deepseek',
  protocol: 'openai',
  apiKey: '',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
};

export function presetById(id: string): AiPreset {
  return AI_PRESETS.find((item) => item.id === id) ?? AI_PRESETS[0];
}

export function loadSessionAiConfig(storage?: Pick<Storage, 'getItem'>): AiConfig {
  const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined);
  if (!store) return { ...DEFAULT_AI_CONFIG };
  try {
    const raw = store.getItem(AI_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AiConfig>;
    const preset = presetById(parsed.preset ?? DEFAULT_AI_CONFIG.preset);
    return {
      preset: preset.id,
      protocol: parsed.protocol === 'gemini' ? 'gemini' : 'openai',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : preset.baseUrl,
      model: typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : preset.model,
    };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveSessionAiConfig(config: AiConfig, storage?: Pick<Storage, 'setItem'>): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined);
  if (!store) return;
  try {
    store.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function clearSessionAiConfig(storage?: Pick<Storage, 'removeItem'>): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.sessionStorage : undefined);
  if (!store) return;
  try {
    store.removeItem(AI_CONFIG_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
