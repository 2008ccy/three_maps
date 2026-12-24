'use client';

import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import type { CatalogNode } from '@/lib/maps/catalog';
import { nodeKey, type Atlas, type NodeRef } from '@/lib/maps/expanded-graph';
import { teachingCase } from '@/lib/maps/teaching-case';
import { feedbackComposeHref } from '@/lib/feedback-contract';
import { DomainLesson, DomainExample, DomainAdvanced } from './domain-lesson';
import styles from './maps.module.css';
import radial from './radial-graph.module.css';

const mapNames: Record<string, string> = { domain: '领域', ecosystem: '生态', cognition: '认知' };

export function KnowledgeStatus({ node }: { node: CatalogNode }) {
  return <span className={styles.knowledgeStatus}>
    <span data-status="learning" data-understanding={node.understanding}>学习状态：{node.understanding}</span>
  </span>;
}

export function MapReading({ node, atlas, sourceTitles, onOpen, remember }: {
  node: CatalogNode; atlas: Atlas; sourceTitles: Record<string, string>; onOpen?: (ref: NodeRef) => void; remember: () => void;
}) {
  const map = atlas.maps.find(map => map.id === node.mapId)!;
  const nodes = atlas.catalogs.get(map.id)!;
  const children = node.collection ? node.children as CatalogNode[] : nodes.filter(child => child.parent === node.id);
  const key = nodeKey({ mapId: node.mapId, nodeId: node.id });
  const related = atlas.edges.filter(edge => edge.kind !== 'hierarchy' && (edge.from === key || edge.to === key));
  const local = related.filter(edge => edge.sourceMap === edge.targetMap);
  const cross = related.filter(edge => edge.sourceMap !== edge.targetMap);
  const dedupeByTarget = (edges: typeof related) => {
    const sorted = [...edges].sort((a, b) => Number(b.from === key) - Number(a.from === key));
    const seen = new Set<string>();
    return sorted.filter(edge => {
      const targetKey = edge.from === key ? edge.to : edge.from;
      if (seen.has(targetKey)) return false;
      seen.add(targetKey);
      return true;
    });
  };
  const orderedRelations = [...dedupeByTarget(local), ...dedupeByTarget(cross)];
  const sourceIds = [...new Set([...node.sources, ...related.flatMap(edge => edge.sources), ...(node.lesson?.example.materials.flatMap(id => teachingCase.materials.find(item => item.id === id)?.sources ?? []) ?? [])])];

  return <>
    {!node.collection && <KnowledgeStatus node={node} />}
    {node.collection && <section className={styles.topicTeaching}><p>{node.detail}</p><strong>原分类：{node.title} · {children.length} 个条目</strong></section>}
    {node.topic && <section className={styles.topicTeaching}><p className={styles.readingSummary}>{node.topic.question}</p><p>{node.topic.overview[0]}</p></section>}
    {node.lesson && <DomainLesson key={key} lesson={node.lesson} profile={node.teamProfile} />}
    {onOpen && !!children.length && <section className={styles.childrenSection} aria-label="主题下的知识点"><div className={styles.sectionHeading}><h3>包含知识点</h3><span>{children.length} 项</span></div><div className={radial.readingChildren}>{children.map(child => <button key={child.id} type="button" onClick={() => onOpen({ mapId: map.id, nodeId: child.id })} aria-label={`打开知识点：${child.title}`}><span><strong>{child.title}</strong><small>{child.summary}</small></span><ArrowRight size={15} /></button>)}</div></section>}
    {!!orderedRelations.length && <section className={styles.lessonRelations} aria-label="关联节点">
      <h3>关联节点 <span>（{orderedRelations.length}）</span></h3>
      <div className={styles.relationList}>
        {orderedRelations.map(edge => {
          const from = atlas.byId.get(edge.from), to = atlas.byId.get(edge.to);
          const target = edge.from === key ? to : from;
          if (!from || !to || !target) return null;
          const isCross = edge.sourceMap !== edge.targetMap;
          return <Link key={edge.id} href={`/docs/${target.mapId}/#node-${target.id}`} className={styles.relationRow} data-cross={isCross || undefined} onClick={event => {
            if (onOpen && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault(); onOpen({ mapId: target.mapId, nodeId: target.id });
            } else remember();
          }}>
            <span className={styles.relationMain}>
              <strong>{target.title}</strong>
              <span>{edge.label}</span>
            </span>
            <span className={styles.relationMeta}>
              {isCross && <em data-map={target.mapId}>{mapNames[target.mapId]}</em>}
              <ArrowUpRight size={14} aria-hidden="true" />
            </span>
          </Link>;
        })}
      </div>
    </section>}
    {node.community && <section className={styles.communityMeta} aria-label="补充节点信息">
      <p>提交者：{node.community.nickname || '匿名访客'}</p>
      {node.community.classifyNote && <p>{node.community.classifyNote}</p>}
      {node.community.referenceUrl && <a href={node.community.referenceUrl} target="_blank" rel="noopener noreferrer">参考链接 <ArrowUpRight size={13} aria-hidden="true" /></a>}
    </section>}
    <div className={styles.lessonExtras}>
      {node.lesson && <DomainExample key={`example-${key}`} lesson={node.lesson} />}
      {node.lesson && <DomainAdvanced key={`advanced-${key}`} lesson={node.lesson} />}
      {!!sourceIds.length && <details key={`sources-${key}`} className={styles.lessonSources}><summary>参考来源（{sourceIds.length}）</summary><nav aria-label="内容来源">{sourceIds.map(id => <Link key={id} href={`/docs/sources/#${id.toLowerCase()}`} onClick={remember}><span>{sourceTitles[id] ?? id}</span><small>{id}<ArrowUpRight size={12} /></small></Link>)}</nav></details>}
    </div>
    {!node.collection && <nav className={styles.feedbackAction} aria-label={node.parent ? '知识点反馈' : '主题反馈'}><Link href={feedbackComposeHref(node.community ? { mapId: node.mapId } : { mapId: node.mapId, nodeId: node.id })} onClick={remember}>{node.parent ? '反馈这个知识点' : '反馈这个主题'}<ArrowUpRight size={14} aria-hidden="true" /></Link></nav>}
  </>;
}
