export type AiServiceConfig = {
  configured: boolean;
  baseUrl: string;
  message: string;
};

const DISABLED_MESSAGE = 'AI 问答当前未开放。';

/**
 * Pure-cloud AI proxy configuration.
 * Only holds the public Cloudflare Worker URL (never any API key or secret).
 */
export function aiServiceConfig(rawUrl: string | undefined): AiServiceConfig {
  const value = rawUrl?.trim();
  if (!value) {
    return { configured: false, baseUrl: '', message: DISABLED_MESSAGE };
  }
  try {
    const url = new URL(value);
    const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    const validProtocol = url.protocol === 'https:' || (isLocal && url.protocol === 'http:');
    if (!validProtocol || url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid AI proxy URL');
    }
    return {
      configured: true,
      baseUrl: url.toString().replace(/\/+$/, ''),
      message: '',
    };
  } catch {
    return { configured: false, baseUrl: '', message: DISABLED_MESSAGE };
  }
}

export const aiService: AiServiceConfig = aiServiceConfig(process.env.NEXT_PUBLIC_AI_PROXY_URL);
