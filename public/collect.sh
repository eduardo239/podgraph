#!/usr/bin/env bash
# Pod Graph collector — writes one JSON snapshot of a Kubernetes cluster and the
# infrastructure around it (cloud resources, CI builds, repositories) to stdout.
#
#   bash collect.sh > snapshot.json
#   bash collect.sh --context prod --repos acme/api,acme/web > snapshot.json
#
# Read-only: only `get`, `list` and `describe` calls are made. Secret values are
# removed before anything is written. Requires kubectl and jq; gcloud, aws, az
# and gh are used when present and authenticated.
set -euo pipefail

CONTEXT=""
REPOS=""
NO_CLOUD=0
LIMIT=200
while [[ $# -gt 0 ]]; do
  case "$1" in
    --context) CONTEXT="$2"; shift 2 ;;
    --repos) REPOS="$2"; shift 2 ;;
    --no-cloud) NO_CLOUD=1; shift ;;
    --limit) LIMIT="$2"; shift 2 ;;
    -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; echo "Options: --context NAME  --repos owner/a,owner/b  --no-cloud  --limit N"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

need() { command -v "$1" >/dev/null 2>&1; }
log() { printf '\033[2m· %s\033[0m\n' "$*" >&2; }
need kubectl || { echo "kubectl not found" >&2; exit 1; }
need jq || { echo "jq not found (https://jqlang.org)" >&2; exit 1; }
# jq only ever reads stdin: a jq installed with snap has a private /tmp and
# cannot open files created by this script there.

K=(kubectl)
[[ -n "$CONTEXT" ]] && K+=(--context "$CONTEXT")

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
RAW="$TMP/raw"; mkdir -p "$RAW"

# Saves the output of a command as $RAW/<key>.json when it is valid JSON.
save() {
  local key="$1"; shift
  if "$@" >"$TMP/out" 2>/dev/null && jq -e . <"$TMP/out" >/dev/null 2>&1; then
    mv "$TMP/out" "$RAW/$key.json"; log "$key"
  fi
}

# ------------------------------------------------------------------ Kubernetes
log "kubernetes ($("${K[@]}" config current-context 2>/dev/null || echo default))"
KINDS="deployments,statefulsets,daemonsets,cronjobs,jobs,replicasets,pods,services,ingresses,configmaps,serviceaccounts,persistentvolumeclaims,horizontalpodautoscalers"
"${K[@]}" get "$KINDS" -A -o json >"$TMP/k8s.json"
"${K[@]}" get nodes,persistentvolumes -o json >"$TMP/cluster.json" 2>/dev/null || echo '{"items":[]}' >"$TMP/cluster.json"
# Secrets: metadata, type and key names only.
"${K[@]}" get secrets -A -o json 2>/dev/null \
  | jq '{items: [.items[] | {apiVersion, kind: "Secret", type, metadata: (.metadata | del(.managedFields) | .annotations |= (if . then del(."kubectl.kubernetes.io/last-applied-configuration") else . end)), keys: ((.data // {}) | keys)}]}' \
  >"$TMP/secrets.json" || echo '{"items":[]}' >"$TMP/secrets.json"
# Optional CRDs (Gateway API, Argo CD, Flux, External Secrets) — ignored when not installed.
for r in gateways.gateway.networking.k8s.io httproutes.gateway.networking.k8s.io grpcroutes.gateway.networking.k8s.io \
         applications.argoproj.io rollouts.argoproj.io \
         kustomizations.kustomize.toolkit.fluxcd.io helmreleases.helm.toolkit.fluxcd.io gitrepositories.source.toolkit.fluxcd.io \
         externalsecrets.external-secrets.io secretstores.external-secrets.io clustersecretstores.external-secrets.io; do
  "${K[@]}" get "$r" -A -o json >"$TMP/crd-$r.json" 2>/dev/null && log "$r" || rm -f "$TMP/crd-$r.json"
done
shopt -s nullglob
cat "$TMP"/k8s.json "$TMP"/cluster.json "$TMP"/secrets.json "$TMP"/crd-*.json \
  | jq -s '{apiVersion: "v1", kind: "List", items: ([.[].items[]?] | map(del(.metadata.managedFields)))}' >"$TMP/kubernetes.json"
shopt -u nullglob

PROVIDER_ID="$(jq -r '[.items[] | select(.kind=="Node") | .spec.providerID // ""][0] // ""' <"$TMP/cluster.json")"
REGION="$(jq -r '[.items[] | select(.kind=="Node") | .metadata.labels["topology.kubernetes.io/region"] // ""][0] // ""' <"$TMP/cluster.json")"

# ------------------------------------------------------------------ cloud
if [[ $NO_CLOUD -eq 0 ]]; then
  case "$PROVIDER_ID" in
    gce://*)
      PROJECT="$(cut -d/ -f3 <<<"$PROVIDER_ID")"
      if need gcloud; then
        log "gcloud (project $PROJECT)"
        G=(gcloud --project "$PROJECT" --format=json --quiet)
        CLUSTER="$("${G[@]}" container clusters list 2>/dev/null | jq -r --arg r "$REGION" '[.[] | select(.location | startswith($r))][0].name // empty' || true)"
        [[ -n "$CLUSTER" ]] && save gke-cluster "${G[@]}" container clusters describe "$CLUSTER" --location "$REGION"
        save cloudbuild "${G[@]}" builds list --limit="$LIMIT" --region="$REGION"
        [[ -s "$RAW/cloudbuild.json" && "$(jq length <"$RAW/cloudbuild.json")" != 0 ]] || save cloudbuild "${G[@]}" builds list --limit="$LIMIT"
        save artifact-registry "${G[@]}" artifacts repositories list
        save cloudsql "${G[@]}" sql instances list
        save buckets "${G[@]}" storage buckets list
        save service-accounts "${G[@]}" iam service-accounts list
        save secrets "${G[@]}" secrets list
        save pubsub-topics "${G[@]}" pubsub topics list
        save pubsub-subscriptions "${G[@]}" pubsub subscriptions list
        save memorystore "${G[@]}" redis instances list --region="$REGION"
      fi ;;
    aws://*)
      if need aws; then
        AREGION="${REGION:-$(cut -d/ -f4 <<<"$PROVIDER_ID" | sed 's/[a-z]$//')}"
        log "aws ($AREGION)"
        A=(aws --region "$AREGION" --output json)
        CLUSTER="$("${A[@]}" eks list-clusters 2>/dev/null | jq -r '.clusters[0] // empty' || true)"
        if [[ -n "$CLUSTER" ]]; then
          save eks-cluster "${A[@]}" eks describe-cluster --name "$CLUSTER"
          for ng in $("${A[@]}" eks list-nodegroups --cluster-name "$CLUSTER" 2>/dev/null | jq -r '.nodegroups[]' || true); do
            save "eks-ng-$ng" "${A[@]}" eks describe-nodegroup --cluster-name "$CLUSTER" --nodegroup-name "$ng"
          done
        fi
        save ecr "${A[@]}" ecr describe-repositories
        save rds "${A[@]}" rds describe-db-instances
        save rds-clusters "${A[@]}" rds describe-db-clusters
        save s3 "${A[@]}" s3api list-buckets
        save secretsmanager "${A[@]}" secretsmanager list-secrets
        save iam-roles "${A[@]}" iam list-roles
        save sqs "${A[@]}" sqs list-queues
        save elasticache "${A[@]}" elasticache describe-cache-clusters --show-cache-node-info
        PROJECTS="$("${A[@]}" codebuild list-projects 2>/dev/null | jq -r '.projects[]' | head -20 || true)"
        for p in $PROJECTS; do
          IDS="$("${A[@]}" codebuild list-builds-for-project --project-name "$p" 2>/dev/null | jq -r '.ids[:25][]' || true)"
          [[ -n "$IDS" ]] && save "codebuild-$p" "${A[@]}" codebuild batch-get-builds --ids $IDS
        done
      fi ;;
    azure://*)
      if need az; then
        RG="$(sed -n 's#.*/resourceGroups/\([^/]*\)/.*#\1#p' <<<"$PROVIDER_ID" | tr '[:upper:]' '[:lower:]')"
        log "az (node resource group $RG)"
        Z=(az --output json --only-show-errors)
        save aks "${Z[@]}" aks list
        save acr "${Z[@]}" acr list
        save postgres "${Z[@]}" postgres flexible-server list
        save mysql "${Z[@]}" mysql flexible-server list
        save sql "${Z[@]}" sql server list
        save storage "${Z[@]}" storage account list
        save keyvault "${Z[@]}" keyvault list
        save identities "${Z[@]}" identity list
        save redis "${Z[@]}" redis list
        save servicebus "${Z[@]}" servicebus namespace list
        save cosmos "${Z[@]}" cosmosdb list
      fi ;;
  esac
fi

# ------------------------------------------------------------------ GitHub
if [[ -n "$REPOS" ]] && need gh; then
  IFS=',' read -ra LIST <<<"$REPOS"
  for r in "${LIST[@]}"; do
    key="gh-$(tr '/' '_' <<<"$r")"
    save "$key-repo" gh repo view "$r" --json nameWithOwner,url,description,primaryLanguage,defaultBranchRef,visibility
    save "$key-runs" gh run list -R "$r" -L 50 --json databaseId,workflowName,status,conclusion,headBranch,headSha,createdAt,startedAt,updatedAt,url
  done
fi

# ------------------------------------------------------------------ bundle
CTX_NAME="${CONTEXT:-$("${K[@]}" config current-context 2>/dev/null || echo cluster)}"
jq --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg name "$CTX_NAME" \
  '{kind: "PodGraphSnapshot", version: 1, generatedAt: $at, cluster: {name: $name}, kubernetes: ., raw: {}}' <"$TMP/kubernetes.json" >"$TMP/snap.json"
for f in "$RAW"/*.json; do
  [[ -e "$f" ]] || continue
  k="$(basename "$f" .json)"
  cat "$TMP/snap.json" "$f" | jq -s --arg k "$k" '.[0].raw[$k] = .[1] | .[0]' >"$TMP/snap2.json" && mv "$TMP/snap2.json" "$TMP/snap.json"
done
cat "$TMP/snap.json"
log "done — open the file in Pod Graph"
