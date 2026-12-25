'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, RefreshCw, RotateCcw, Send, Square, Trash2, X } from 'lucide-react';
import { withBasePath } from '@/lib/shared';
import { mapLabels, type MapKey } from '@/lib/map-labels';
import { aiService } from '@/lib/ai/config';
import { parseCitations, retrieveNodes, type AiCorpus, type AiCorpusNode } from '@/lib/ai/corpus';
import { AiClientError, AI_BUSY_EVENT, askMapAi, checkAiStatus, type ChatMessage } from '@/lib/ai/client';
import { DesktopPets } from './desktop-pets';
import styles from './map-assistant.module.css';

type UiMessage = ChatMessage & {
  id: string;
  references?: AiCorpusNode[];
};

type ServiceState = 'idle' | 'checking' | 'online' | 'disabled' | 'error';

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
  const [serviceState, setServiceState] = useState<ServiceState>(
    aiService.configured ? 'idle' : 'disabled',
  );
  const [statusError, setStatusError] = useState<string | null>(null);
  const [corpus, setCorpus] = useState<AiCorpusNode[] | null>(null);
  const [currentNodeId, setCurrentNodeId] = useState<string | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [externalBusy, setExternalBusy] = useState(false);
  const [activePetId, setActivePetId] = useState<string>('pet-coral');
  const [error, setError] = useState<string | null>(null);
  const [recallCount, setRecallCount] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const statusAbortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onBusy = (event: Event) => {
      const detail = (event as CustomEvent<{ busy?: boolean }>).detail;
      setExternalBusy(Boolean(detail?.busy));
    };
    window.addEventListener(AI_BUSY_EVENT, onBusy);
    return () => window.removeEventListener(AI_BUSY_EVENT, onBusy);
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

  const refreshStatus = useCallback(async () => {
    if (!aiService.configured) {
      setServiceState('disabled');
      setStatusError(null);
      return;
    }
    statusAbortRef.current?.abort();
    const controller = new AbortController();
    statusAbortRef.current = controller;
    setServiceState('checking');
    setStatusError(null);
    try {
      const status = await checkAiStatus(aiService, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setServiceState(status.enabled ? 'online' : 'disabled');
    } catch (err) {
      if (err instanceof AiClientError && err.code === 'ABORTED') return;
      setServiceState('error');
      setStatusError(err instanceof Error ? err.message : '暂时无法连接问答服务，请稍后重试。');
    } finally {
      if (statusAbortRef.current === controller) statusAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      statusAbortRef.current?.abort();
      return;
    }
    void refreshStatus();
  }, [open, refreshStatus]);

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
    if (open && serviceState === 'online' && !corpus) {
      loadCorpus().catch(() => {
        // Retry lazily when the user sends a question.
      });
    }
  }, [open, serviceState, corpus, loadCorpus]);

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

  const isOnline = serviceState === 'online';

  function stopRequest() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  }

  async function sendQuestion(rawQuestion: string) {
    const question = rawQuestion.trim();
    if (!question || loading || !isOnline) return;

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
        aiService,
        nextHistory.map(({ role, content }) => ({ role, content })),
        matched,
        { currentLocation: currentLocationLabel, signal: controller.signal },
      );
      const { cited } = parseCitations(answer, nodes);
      const refs = cited.length > 0 ? cited : matched.slice(0, 3);
      setMessages((prev) => [...prev, { id: `a-${Date.now()}`, role: 'assistant', content: answer, references: refs }]);
    } catch (err) {
      if (err instanceof AiClientError && err.code === 'ABORTED') return;
      if (err instanceof AiClientError && (err.code === 'AI_DISABLED' || err.code === 'NOT_CONFIGURED')) {
        setServiceState('disabled');
        setError(null);
        return;
      }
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

  const badgeLabel =
    serviceState === 'online'
      ? '在线'
      : serviceState === 'checking'
        ? '连接中…'
        : serviceState === 'error'
          ? '连接异常'
          : '当前未开放';

  return (
    <div className={styles.root} data-map={currentMap ?? undefined}>
      {open && (
        <section className={styles.panel} role="dialog" aria-label="地图 AI 问答" aria-modal="false">
          <header className={styles.header}>
            <div className={styles.heading}>
              <h2>地图问答</h2>
              <span className={styles.badge} data-ready={isOnline || undefined}>
                {badgeLabel}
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

          {currentLocationLabel && isOnline && (
            <div className={styles.contextBar}>当前参考：{currentLocationLabel}</div>
          )}

          <div ref={listRef} className={styles.messages}>
            {serviceState === 'checking' ? (
              <div className={styles.statusBox}>
                <p>正在检查问答服务状态…</p>
              </div>
            ) : serviceState === 'disabled' ? (
              <div className={styles.statusBox}>
                <p>AI 问答当前未开放。</p>
                {aiService.configured && (
                  <button type="button" className={styles.retryBtn} onClick={() => void refreshStatus()}>
                    <RefreshCw size={12} aria-hidden="true" />
                    重新检查
                  </button>
                )}
              </div>
            ) : serviceState === 'error' ? (
              <div className={styles.statusBox}>
                <p>{statusError ?? '暂时无法连接问答服务，请稍后重试。'}</p>
                <button type="button" className={styles.retryBtn} onClick={() => void refreshStatus()}>
                  <RefreshCw size={12} aria-hidden="true" />
                  重试
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className={styles.welcome}>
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

          {isOnline && (
            <form className={styles.composer} onSubmit={handleSubmit}>
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="输入地图相关问题…"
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
          )}
        </section>
      )}

      <DesktopPets
        pathname={pathname}
        open={open}
        configured={isOnline}
        thinking={loading || externalBusy}
        typing={open && isOnline && input.trim().length > 0 && !loading}
        activePetId={activePetId}
        recallCount={recallCount}
        onPetClick={(petId) => {
          if (!open) {
            setActivePetId(petId);
            setOpen(true);
            return;
          }
          if (petId !== activePetId) {
            setActivePetId(petId);
            return;
          }
          if (!loading) {
            setOpen(false);
          }
        }}
      />
    </div>
  );
}
