# Pod Graph

Mapa elegante da infraestrutura em torno de um cluster Kubernetes — **GKE, EKS, AKS** ou qualquer outro — que roda **100% no navegador**.

**[eduardo239.com/podgraph](https://eduardo239.com/podgraph/)** · experimente com os clusters de exemplo ou com o snapshot do seu cluster.

<table>
  <tr>
    <td width="50%"><img src="docs/overview.png" alt="Visão geral de um cluster minikube no tema escuro: cadeia do commit ao tráfego, diagnóstico e saúde dos workloads"></td>
    <td width="50%"><img src="docs/map.png" alt="Mapa no tema claro: Ingress web ligado ao host web.local e ao LoadBalancer do minikube"></td>
  </tr>
  <tr>
    <td align="center"><sub>Visão geral — cluster minikube, tema escuro</sub></td>
    <td align="center"><sub>Mapa — Ingress, host e LoadBalancer</sub></td>
  </tr>
</table>

Junta num só lugar:

| Camada | O que aparece | De onde vem |
|---|---|---|
| Código | repositórios GitHub / GitLab / Azure Repos | builds, Argo CD, Flux, `gh repo view`, anotação `org.opencontainers.image.source` |
| Entrega | pipelines (Cloud Build, GitHub Actions, CodeBuild, Azure Pipelines, GitLab CI), Argo CD, Flux, releases Helm | `gcloud builds list`, `gh run list`, `aws codebuild`, `az pipelines runs list`, CRDs |
| Imagens | imagem + tag + digest em execução, registro (Artifact Registry, ECR, ACR, GHCR, Docker Hub…) e o build exato que a gerou | `containerStatuses[].imageID` × resultados dos builds |
| Workloads | Deployment, StatefulSet, DaemonSet, CronJob, Job, Rollout, pods, HPA | `kubectl` |
| Tráfego | Service → Ingress / HTTPRoute → Gateway / LoadBalancer → domínio | `kubectl` (incl. Gateway API) |
| Dependências | ConfigMaps, Secrets, PVC → disco, ServiceAccount → identidade de nuvem (Workload Identity, IRSA, Entra ID), bancos, caches, buckets, filas, secret managers | anotações, External Secrets, PVs, e strings de conexão em env/args |
| Infra | nós e node pools, capacidade requisitada × alocável | `kubectl get nodes`, `gcloud/aws/az describe` |

Recursos de nuvem são descobertos mesmo sem exportações de nuvem: `proj:região:instância` do Cloud SQL Proxy, hosts `*.rds.amazonaws.com`, `*.postgres.database.azure.com`, `gs://`, `s3://`, `projects/*/topics/*`, `*.vault.azure.net` etc. viram nós no mapa.

## Recursos

- **Mapa em faixas** com cinco perspectivas (Completo, Entrega, Tráfego, Dependências, Infraestrutura), layout que minimiza cruzamentos, zoom/pan, minimapa e busca (`/`).
- **Linhagem**: passe o mouse sobre qualquer recurso para acender tudo o que vem antes (commit → build → imagem → serviço → domínio) e depois (config, identidade, nuvem, pods, nós).
- **Diagnóstico automático**: pods em CrashLoop, réplicas indisponíveis, imagem atrás do último build, pipelines falhando, GitOps fora de sincronia, Service sem endpoints, Ingress apontando para Service inexistente, Secret referenciado que não existe, LoadBalancer público, tag mutável, registro público, falta de requests/limits, containers privilegiados, acesso à nuvem sem identidade de workload, nós com problema.
- Abas de **Visão geral**, **Imagens** (cadeia de suprimentos), **Pipelines** (histórico de execuções), **Inventário** e inspetor com relações, propriedades e manifesto YAML.
- Vários arquivos de uma vez, e **Adicionar arquivos** mescla novas exportações ao mapa aberto.
- Clusters de exemplo para GKE, EKS e AKS; português, inglês e espanhol; tema claro/escuro.

## Coletando dados

Coletor completo (requer `kubectl` e `jq`; usa `gcloud`, `aws`, `az` e `gh` se estiverem instalados e autenticados):

```bash
bash public/collect.sh > snapshot.json
bash public/collect.sh --context prod --repos acme/api,acme/web > snapshot.json
```

O script também é servido pelo app (`./collect.sh`). Ele faz apenas leituras e remove os valores de Secrets antes de gravar.

Só Kubernetes:

```bash
kubectl get deploy,sts,ds,cronjob,job,rs,pod,svc,ing,cm,sa,pvc,pv,node,hpa -A -o json > k8s.json
```

Qualquer combinação destes arquivos também funciona (arraste vários juntos): `gcloud container clusters describe`, `gcloud builds list`, `gcloud sql instances list`, `gcloud storage buckets list`, `gcloud iam service-accounts list`, `gcloud secrets list`, `gcloud pubsub … list`, `aws eks describe-cluster`, `aws rds describe-db-instances`, `aws s3api list-buckets`, `aws ecr describe-repositories`, `aws secretsmanager list-secrets`, `aws codebuild batch-get-builds`, `az aks show`, `az … list` (Postgres, SQL, Storage, Key Vault, identidades, Redis, Service Bus, ACR), `gh run list --json …`, `gh repo list --json …`, manifestos YAML (multi-documento) e o snapshot do coletor (`kind: PodGraphSnapshot`).

## Formato do snapshot

```jsonc
{
  "kind": "PodGraphSnapshot", "version": 1, "generatedAt": "…",
  "cluster": { "name": "…", "provider": "gke|eks|aks|k8s", "region": "…", "nodePools": [] },
  "kubernetes": { "kind": "List", "items": [] },   // saída de kubectl -o json
  "builds": [], "repositories": [], "cloud": [],    // opcionais, já normalizados
  "raw": { "qualquer-nome": <saída JSON de gcloud/aws/az/gh> }
}
```

Recursos de nuvem próprios podem ser declarados em `cloud` com `{ "type": "database", "name": "…", "service": "…", "match": ["strings que ligam workloads a ele"] }`.

## Desenvolvimento

```bash
npm ci
npm run dev        # servidor local
npm test           # ingestão, grafo, diagnóstico, layout e i18n
npm run build      # build de produção em dist/
```

Código em `src/core/` (`ingest.ts` normaliza exportações, `build.ts` monta o grafo, `insights.ts` gera o diagnóstico, `layout.ts` posiciona as faixas), `src/demo/` (clusters de exemplo) e `src/components/`. Textos em `src/i18n/` (`pt.ts` é a referência).
