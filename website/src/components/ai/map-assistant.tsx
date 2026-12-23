'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, RotateCcw, Send, Settings2, Square, Trash2, X } from 'lucide-react';
import { withBasePath } from '@/lib/shared';
import { mapLabels, type MapKey } from '@/lib/map-labels';
import {
  AI_PRESETS,
  DEFAULT_AI_CONFIG,
  clearSessionAiConfig,
  loadSessionAiConfig,
  presetById,
  saveSessionAiConfig,
  type AiConfig,
  type AiPresetId,
} from '@/lib/ai/config';
import { parseCitations, retrieveNodes, type AiCorpus, type AiCorpusNode } from '@/lib/ai/corpus';
import { askMapAi, type ChatMessage } from '@/lib/ai/client';
import { DesktopPets } from './desktop-pets';
import styles from './map-assistant.module.css';

type UiMessage = ChatMessage & {
  id: string;
  references?: AiCorpusNode[];
};

const STARTERS = [
  'RAG 和监督微调（SFT）在课程答疑助手里各解决什么问题？',
  '只看 loss 下降，能说明模型回答质量变好了吗？',
  'LoRA 在生态地图里连接了哪些工具或研究来源？',
];

function detectMapFromPath(pathname: string): MapKey | null {
  for (const { id } of mapLabels) {
    if (pathname.includes(`/docs/${id}`)) return id;
  }
  return null;
}

function readHashNodeId(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.hash.match(/^#node-([a-z0-9-]+)$/i);
  return match ? match[1].toLowerCase() : null;
}

export function MapAssistant() {
  const pathname = usePathname() ?? '/';
  const currentMap = detectMapFromPath(pathname);

  const [open, setOpen] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [config, setConfig] = useState<AiConfig>(() => ({ ...DEFAULT_AI_CONFIG }));
  const [draft, setDraft] = useState<AiConfig>(() => ({ ...DEFAULT_AI_CONFIG }));
  const [corpus, setCorpus] = useState<AiCorpusNode[] | null>(null);
  const [currentNodeId, setCurrentNodeId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recallCount, setRecallCount] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = loadSessionAiConfig();
    setConfig(saved);
    setDraft(saved);
  }, []);

  useEffect(() => {
    const syncHash = () => setCurrentNodeId(readHashNodeId());
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, loading, error]);

  const loadCorpus = useCallback(async (): Promise<AiCorpusNode[]> => {
    if (corpus) return corpus;
    const res = await fetch(withBasePath('/api/ai-corpus.json'));
    if (!res.ok) throw new Error('无法加载本站地图语料，请刷新重试。');
    const data = (await res.json()) as AiCorpus;
    const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
    setCorpus(nodes);
    return nodes;
  }, [corpus]);

  useEffect(() => {
    if (open && !corpus) {
      loadCorpus().catch(() => {
        // Retry lazily when the user sends a question.
      });
    }
  }, [open, corpus, loadCorpus]);

  const currentNode = useMemo(
    () => (currentNodeId && corpus ? corpus.find((node) => node.id === currentNodeId) ?? null : null),
    [corpus, currentNodeId],
  );

  const currentLocationLabel = useMemo(() => {
    const mapLabel = mapLabels.find((item) => item.id === currentMap)?.title;
    if (mapLabel && currentNode) return `${mapLabel} · ${currentNode.title}`;
    if (mapLabel) return mapLabel;
    return undefined;
  }, [currentMap, currentNode]);

  const hasKey = config.apiKey.trim().length > 0;

  function handlePresetChange(presetId: AiPresetId) {
    const preset = presetById(presetId);
    setDraft((prev) => ({
      ...prev,
      preset: preset.id,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      model: preset.model,
    }));
  }

  function handleSaveConfig(event: React.FormEvent) {
    event.preventDefault();
    const next: AiConfig = {
      ...draft,
      apiKey: draft.apiKey.trim(),
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
    };
    setConfig(next);
    setDraft(next);
    saveSessionAiConfig(next);
    setError(null);
    setShowConfig(false);
  }

  function handleClearConfig() {
    clearSessionAiConfig();
    const fresh = { ...DEFAULT_AI_CONFIG };
    setConfig(fresh);
    setDraft(fresh);
    setError(null);
  }

  function stopRequest() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  }

  async function sendQuestion(rawQuestion: string) {
    const question = rawQuestion.trim();
    if (!question || loading) return;

    if (!config.apiKey.trim()) {
      setShowConfig(true);
      setError('API Key 当前为空，请先在上方「接口配置」中填入你的 API Key。');
      return;
    }

    setError(null);
    setInput('');
    const userMessage: UiMessage = { id: `u-${Date.now()}`, role: 'user', content: question };
    const nextHistory = [...messages, userMessage];
    setMessages(nextHistory);
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const nodes = await loadCorpus();
      const matched = retrieveNodes(nodes, question, { currentMap, currentNodeId, limit: 5 });
      const answer = await askMapAi(
        config,
        nextHistory.map(({ role, content }) => ({ role, content })),
        matched,
        { currentLocation: currentLocationLabel, signal: controller.signal },
      );
      const { cited } = parseCitations(answer, nodes);
      const refs = cited.length > 0 ? cited : matched.slice(0, 3);
      setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: answer, references: refs }]);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : '问答请求失败，请稍后重试。');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setLoading(false);
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    void sendQuestion(input);
  }

  function handleComposerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendQuestion(input);
    }
  }

  const activePreset = presetById(draft.preset);

  return (
    <div className={styles.root} data-map={currentMap ?? undefined}>
      {open && (
        <section className={styles.panel} role="dialog" aria-label="地图 AI 问答" aria-modal="false">
          <header className={styles.header}>
            <div className={styles.heading}>
              <h2>地图问答</h2>
              <span className={styles.badge} data-ready={hasKey || undefined}>
                {hasKey ? config.model : '未填 API Key'}
              </span>
            </div>
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setRecallCount((n) => n + 1)}
                aria-label="召回桌宠到当前横线"
                title="召回桌宠"
              >
                <RotateCcw size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={styles.textBtn}
                aria-pressed={showConfig}
                onClick={() => setShowConfig((v) => !v)}
              >
                <Settings2 size={13} aria-hidden="true" />
                配置
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => {
                    stopRequest();
                    setMessages([]);
                    setError(null);
                  }}
                  aria-label="清空对话"
                  title="清空对话"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setOpen(false)}
                aria-label="关闭地图问答"
                title="关闭"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </header>

          {currentLocationLabel && (
            <div className={styles.contextBar}>当前参考：{currentLocationLabel}</div>
          )}

          {showConfig && (
            <form className={styles.config} onSubmit={handleSaveConfig}>
              <label>
                服务商预设
                <select
                  value={draft.preset}
                  onChange={(event) => handlePresetChange(event.target.value as AiPresetId)}
                >
                  {AI_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                API Key
                <div className={styles.keyField}>
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={draft.apiKey}
                    onChange={(event) => setDraft((prev) => ({ ...prev, apiKey: event.target.value }))}
                    placeholder="暂未填写，粘贴你的 API Key"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button type="button" className={styles.keyToggle} onClick={() => setShowKey((v) => !v)}>
                    {showKey ? '隐藏' : '显示'}
                  </button>
                </div>
              </label>

              <div className={styles.configRow}>
                <label>
                  接口地址（Base URL）
                  <input
                    type="url"
                    value={draft.baseUrl}
                    onChange={(event) => setDraft((prev) => ({ ...prev, baseUrl: event.target.value }))}
                    placeholder="https://..."
                    spellCheck={false}
                  />
                </label>
                <label>
                  模型名称
                  <input
                    type="text"
                    value={draft.model}
                    onChange={(event) => setDraft((prev) => ({ ...prev, model: event.target.value }))}
                    placeholder="例如 deepseek-chat"
                    spellCheck={false}
                  />
                </label>
              </div>

              <p className={styles.configHint}>
                {activePreset.hint} API Key 仅保存在当前标签页会话（sessionStorage），关闭页面即清除，不会写入仓库。
              </p>

              <div className={styles.configActions}>
                <button type="button" className={styles.secondaryBtn} onClick={handleClearConfig}>
                  清除配置
                </button>
                <button type="submit" className={styles.primaryBtn}>
                  保存配置
                </button>
              </div>
            </form>
          )}

          <div ref={listRef} className={styles.messages}>
            {messages.length === 0 ? (
              <div className={styles.welcome}>
                <p>围绕三张地图的知识点提问，回答会自动检索站内节点并附上跳转链接。</p>
                {!hasKey && !showConfig && (
                  <div className={styles.notice}>
                    API Key 当前留空，提问前请先临时填入。
                    <button type="button" onClick={() => setShowConfig(true)}>
                      填写 API Key
                    </button>
                  </div>
                )}
                <div className={styles.starters}>
                  <small>可以这样问</small>
                  {STARTERS.map((q) => (
                    <button key={q} type="button" onClick={() => void sendQuestion(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((message) => {
                if (message.role === 'user') {
                  return (
                    <div key={message.id} className={styles.message}>
                      <div className={styles.userMsg}>{message.content}</div>
                    </div>
                  );
                }
                const parsed = parseCitations(message.content, corpus ?? []);
                return (
                  <div key={message.id} className={styles.message}>
                    <div className={styles.assistantMsg}>
                      <div>
                        {parsed.segments.map((segment, idx) =>
                          segment.type === 'text' ? (
                            <span key={idx}>{segment.value}</span>
                          ) : (
                            <Link
                              key={`${segment.node.id}-${idx}`}
                              href={segment.node.url}
                              data-map={segment.node.mapId}
                              className={styles.nodeLink}
                              onClick={() => setOpen(false)}
                            >
                              {segment.node.title}
                            </Link>
                          ),
                        )}
                      </div>
                      {message.references && message.references.length > 0 && (
                        <div className={styles.refs}>
                          <span>参考节点</span>
                          {message.references.map((node) => (
                            <Link
                              key={node.id}
                              href={node.url}
                              data-map={node.mapId}
                              onClick={() => setOpen(false)}
                            >
                              {node.title}
                              <ArrowUpRight size={11} aria-hidden="true" />
                            </Link>
                          ))}
                        </div>
                      )}
                      <p className={styles.disclaimer}>AI 生成，依据本站地图资料，可能有误。</p>
                    </div>
                  </div>
                );
              })
            )}
            {loading && <p className={styles.thinking}>正在检索地图节点并生成回答…</p>}
            {error && <div className={styles.error}>{error}</div>}
          </div>

          <form className={styles.composer} onSubmit={handleSubmit}>
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder={hasKey ? '输入地图相关问题…' : '请先在上方填入 API Key…'}
              maxLength={500}
              rows={1}
              aria-label="输入问题"
            />
            {loading ? (
              <button type="button" className={styles.sendBtn} onClick={stopRequest}>
                <Square size={12} aria-hidden="true" />
                停止
              </button>
            ) : (
              <button type="submit" className={styles.sendBtn} disabled={!input.trim()}>
                <Send size={12} aria-hidden="true" />
                发送
              </button>
            )}
          </form>
        </section>
      )}

      <DesktopPets
        pathname={pathname}
        open={open}
        configured={hasKey}
        thinking={loading}
        recallCount={recallCount}
        onToggleOpen={() => setOpen((v) => !v)}
      />
    </div>
  );
}
