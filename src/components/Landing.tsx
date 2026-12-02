import { useRef, useState } from 'react'
import type { DemoId } from '../demo/demo'
import { t } from '../i18n'
import { IconAlert, IconCheck, IconCopy, IconDownload, IconGraph, IconLayers, IconPulse, IconShield, IconUpload, Logo } from './Icons'
import { KindIcon, ProviderBadge } from './Kind'

interface Props {
  onFiles: (f: File[]) => void
  onDemo: (id: DemoId) => void
  error: string | null
  topActions: React.ReactNode
}

const KUBECTL = 'kubectl get deploy,sts,ds,cronjob,job,rs,pod,svc,ing,cm,sa,pvc,pv,node,hpa -A -o json > k8s.json'
const EXTRAS = [
  'gcloud container clusters describe CLUSTER --location REGION --format=json > gke.json',
  'gcloud builds list --limit=300 --format=json > cloudbuild.json',
  'aws eks describe-cluster --name CLUSTER > eks.json',
  'az aks show -g RG -n CLUSTER > aks.json',
  'gh run list -R OWNER/REPO -L 100 --json databaseId,workflowName,status,conclusion,headBranch,headSha,createdAt,updatedAt,url > runs.json',
]

const RECOGNISED = ['Kubernetes', 'Gateway API', 'Argo CD', 'Flux', 'Helm', 'External Secrets', 'Cloud Build', 'GitHub Actions', 'CodeBuild', 'Azure Pipelines', 'GitLab CI', 'Artifact Registry', 'ECR', 'ACR', 'GHCR', 'Cloud SQL', 'RDS', 'Azure Database', 'Memorystore', 'ElastiCache', 'Cloud Storage', 'S3', 'Blob Storage', 'Pub/Sub', 'SQS', 'Service Bus', 'Secret Manager', 'Key Vault', 'IAM', 'Workload Identity', 'IRSA']

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button className="btn ghost icon sm" title={t(done ? 'collect.copied' : 'collect.copy')} aria-label={t('collect.copy')}
      onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1400) }, () => {}) }}>
      {done ? <IconCheck size={14} /> : <IconCopy size={14} />}
    </button>
  )
}

/** Small animated preview of the map used as the hero illustration. */
function HeroGraph() {
  const cols = [
    { kind: 'Repository', label: 'aurora-labs/api', lane: 'source' },
    { kind: 'Pipeline', label: 'api-main', lane: 'delivery', data: { system: 'cloudbuild' } },
    { kind: 'Image', label: 'api:1.32.1', lane: 'artifact' },
    { kind: 'Deployment', label: 'api', lane: 'workload' },
    { kind: 'Service', label: 'api', lane: 'network' },
    { kind: 'Ingress', label: 'storefront', lane: 'edge' },
    { kind: 'Host', label: 'aurora.shop', lane: 'entry' },
  ] as const
  const deps = [
    { kind: 'ServiceAccount', label: 'api', lane: 'identity', col: 3.5 },
    { kind: 'Cloud SQL', label: 'shop-pg', lane: 'cloud', data: { cloudType: 'database' }, col: 4.5 },
  ] as const
  const W = 132, GAP = 26
  const x = (c: number) => c * (W + GAP)
  return (
    <div className="hero-graph" aria-hidden>
      <div className="hg-inner" style={{ width: x(6) + W }}>
        <svg className="hg-edges" width={x(6) + W} height={130}>
          {cols.slice(1).map((_, i) => <path key={i} className="hg-edge" d={`M${x(i) + W},24 C${x(i) + W + 16},24 ${x(i + 1) - 16},24 ${x(i + 1)},24`} />)}
          <path className="hg-edge" d={`M${x(3) + W / 2},44 C${x(3) + W / 2},80 ${x(3.5)},96 ${x(3.5) + 10},96`} />
          <path className="hg-edge" d={`M${x(3.5) + W},96 L${x(4.5)},96`} />
        </svg>
        {cols.map((c, i) => (
          <div key={i} className="hg-node" style={{ left: x(i), top: 6, animationDelay: `${i * 70}ms` }}>
            <KindIcon node={c as never} size={22} /><span>{c.label}</span>
          </div>
        ))}
        {deps.map((c, i) => (
          <div key={i} className="hg-node" style={{ left: x(c.col), top: 78, animationDelay: `${(i + 7) * 70}ms` }}>
            <KindIcon node={c as never} size={22} /><span>{c.label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Landing({ onFiles, onDemo, error, topActions }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return (
    <main className="landing">
      <div className="landing-top">
        <div className="brand"><span className="brand-mark"><Logo size={17} /></span>Pod Graph</div>
        {topActions}
      </div>
      <section className="hero">
        <h1>{t('hero.title1')} <em>{t('hero.em')}</em>{t('hero.title2')}</h1>
        <p>{t('hero.sub')}</p>
      </section>
      <HeroGraph />
      <div
        className={`drop${over ? ' active' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); onFiles([...e.dataTransfer.files]) }}
      >
        <div className="drop-icon"><IconUpload size={26} /></div>
        <h2>{t('drop.title')}</h2>
        <p>{t('drop.sub')}</p>
        <button className="btn primary" onClick={() => input.current?.click()}>{t('drop.button')}</button>
        <input ref={input} type="file" multiple accept=".json,.yaml,.yml,.ndjson,.jsonl,.txt" hidden
          onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; onFiles(fs) }} />
      </div>
      {error && (
        <div className="error-card" role="alert">
          <IconAlert size={18} />
          <div><strong>{t('error.title')}</strong><p>{error}</p></div>
        </div>
      )}

      <section className="samples">
        <h3>{t('demo.title')}</h3>
        <div className="demo-grid">
          {(['gke', 'eks', 'aks'] as DemoId[]).map((id) => (
            <button className="demo" key={id} onClick={() => onDemo(id)}>
              <ProviderBadge provider={id} size={38} />
              <span><strong>{t(`provider.${id}`)}</strong><small>{t(`demo.${id}`)}</small></span>
            </button>
          ))}
        </div>
      </section>

      <section className="collect">
        <h3>{t('collect.title')}</h3>
        <div className="collect-card">
          <div className="collect-row">
            <div>
              <b>{t('collect.script')}</b>
              <code className="cmd">bash collect.sh &gt; snapshot.json</code>
            </div>
            <a className="btn sm" href="./collect.sh" download="collect.sh"><IconDownload size={14} />collect.sh</a>
          </div>
          <div className="collect-row">
            <div>
              <b>{t('collect.kubectl')}</b>
              <code className="cmd">{KUBECTL}</code>
            </div>
            <Copy text={KUBECTL} />
          </div>
          <details className="collect-extra">
            <summary>{t('collect.extra')}</summary>
            {EXTRAS.map((c) => (
              <div className="collect-row" key={c}><code className="cmd">{c}</code><Copy text={c} /></div>
            ))}
          </details>
          <p className="collect-note"><IconShield size={14} />{t('collect.note')}</p>
        </div>
      </section>

      <div className="formats" aria-label={t('sources.title')}>
        {RECOGNISED.map((r) => <span className="chip" key={r}>{r}</span>)}
      </div>

      <section className="features">
        <div className="feature"><IconShield size={20} /><h4>{t('feature.private.title')}</h4><p>{t('feature.private.text')}</p></div>
        <div className="feature"><IconGraph size={20} /><h4>{t('feature.lineage.title')}</h4><p>{t('feature.lineage.text')}</p></div>
        <div className="feature"><IconPulse size={20} /><h4>{t('feature.insights.title')}</h4><p>{t('feature.insights.text')}</p></div>
        <div className="feature"><IconLayers size={20} /><h4>{t('feature.multi.title')}</h4><p>{t('feature.multi.text')}</p></div>
      </section>
      <p className="footer">{t('footer')}</p>
    </main>
  )
}
