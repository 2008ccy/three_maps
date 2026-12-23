import Link from 'next/link';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { HomeExperience } from './home-experience';
import { ParticleSurface } from './home-particles';
import { TaskAtlas } from '@/components/maps/task-atlas';
import { taskAtlas } from '@/lib/maps/task-atlas';
import { maps } from './home-content';
import styles from './home.module.css';

const summaries = ['任务、概念与工具', '研究者、团队与开源社区', '证据、判断与修正'];

export default function HomePage() {
  return <HomeExperience>
    <section className={styles.hero} aria-labelledby="home-title" data-home-hero>
      <ParticleSurface />
      <div className={styles.copy} data-home-core>
        <p className={styles.eyebrow}>模型构建 / 学习地图</p>
        <h1 id="home-title">三张地图，看懂一个<br />课程答疑助手怎样做出来</h1>
        <p className={styles.description}>围绕语言模型的数据、微调、评测与部署，<br className={styles.desktopBreak} />从知识、协作与判断三个角度展开整理。</p>
      </div>
    </section>
    <nav className={styles.mapGrid} aria-label="探索三张地图">
      {maps.map((map, index) => <Link key={map.id} href={map.href} data-map={map.id} data-home-map={map.id} className={styles.mapLink}>
        <span className={styles.number}><map.icon size={15} />{map.num}</span>
        <div className={styles.mapTitle}><h2>{map.name}</h2><ArrowRight size={22} strokeWidth={1.4} aria-hidden="true" /></div>
        <p className={styles.question}>{map.question}</p>
        <p className={styles.summary}>{summaries[index]}</p>
      </Link>)}
    </nav>
    <TaskAtlas {...taskAtlas()} />
    <footer className={styles.footer}>
      <p>模型构建课程作业 · 更新于 2026-12-23</p>
      <nav aria-label="网站更新与反馈"><Link href="/docs/project/updates">更新记录 <ArrowUpRight size={14} aria-hidden="true" /></Link><Link href="/feedback">反馈 <ArrowUpRight size={14} aria-hidden="true" /></Link></nav>
    </footer>
  </HomeExperience>;
}
