import type { NodeLesson, TeamProfile } from '@/lib/maps/types';
import styles from './maps.module.css';

export function DomainLesson({ lesson, profile }: { lesson: NodeLesson; profile?: TeamProfile }) {
  return <article className={styles.lesson} aria-label="知识点核心内容">
    <div className={styles.lessonBody}>{lesson.explanation.map((text) => <p key={text}>{text}</p>)}</div>
    {profile && <section className={styles.teamProfile} aria-label="团队资料卡"><h3>团队信息</h3><dl><dt>团队与系列</dt><dd>{profile.series}</dd><dt>代表发布物</dt><dd>{profile.release}</dd><dt>官方查证入口</dt><dd>{profile.official.map((link) => <a href={link.href} key={link.href} target="_blank" rel="noreferrer">{link.title} ↗</a>)}</dd><dt>可复用对象</dt><dd>{profile.reusable}</dd><dt>下游依赖</dt><dd>{profile.dependencies}</dd><dt>许可与资源边界</dt><dd>{profile.limits}</dd><dt>尚缺证据</dt><dd>{profile.missingEvidence}</dd></dl></section>}
    {!!lesson.confusions.length && <section className={styles.lessonConfusions}><h3>容易混淆</h3><ul>{lesson.confusions.map((text) => <li key={text}>{text}</li>)}</ul></section>}
  </article>;
}

export function DomainExample({ lesson }: { lesson: NodeLesson }) {
  if (!lesson.example.steps.length && !lesson.example.output) return null;
  return <details className={styles.lessonMore}>
    <summary>应用示例</summary>
    <div className={styles.exampleContent}>
      <p className={styles.exampleInput}><strong>情境</strong>{lesson.example.input}</p>
      <ol>{lesson.example.steps.map((text) => <li key={text}>{text}</li>)}</ol>
      <p className={styles.exampleOutput}><strong>结论</strong>{lesson.example.output}</p>
    </div>
  </details>;
}

export function DomainAdvanced({ lesson }: { lesson: NodeLesson }) {
  if (!lesson.advanced?.length) return null;
  return <details className={styles.lessonMore}><summary>进阶内容</summary>{lesson.advanced.map((block) => <section key={block.title}><h3>{block.title}</h3>
    {block.formula && <div className={styles.lessonFormula} role="math" tabIndex={0} aria-label={block.formula}>{block.formula}</div>}
    {block.paragraphs?.map((text) => <p key={text}>{text}</p>)}
    {block.steps && <ol>{block.steps.map((text) => <li key={text}>{text}</li>)}</ol>}
    {block.table && <div className={styles.lessonTable} tabIndex={0} role="region" aria-label={block.title}><table><thead><tr>{block.table.headers.map((text) => <th key={text} scope="col">{text}</th>)}</tr></thead><tbody>{block.table.rows.map((row, i) => <tr key={i}>{row.map((text, j) => <td key={j}>{text}</td>)}</tr>)}</tbody></table></div>}
  </section>)}</details>;
}
