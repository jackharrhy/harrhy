#!/usr/bin/env bash
# Zero-dependency Cloudflare DDNS updater for newport (replaces OctoDNS DDNS).
# Updates A records for `home.jackharrhy.dev` and `cheesetown.rocks` to newport's
# current public WAN IPv4 address.
#
# Required env:
#   CF_DDNS_API_TOKEN   Scoped Cloudflare API token (Zone:Zone:Read, Zone:DNS:Edit)
#
# Optional env:
#   CF_DDNS_RECORDS     Space-separated "zone:record" pairs
#                       (default: "jackharrhy.dev:home.jackharrhy.dev cheesetown.rocks:cheesetown.rocks")
#   CF_DDNS_TTL         TTL in seconds (default: 300)

set -euo pipefail

: "${CF_DDNS_API_TOKEN:?CF_DDNS_API_TOKEN must be set}"

RECORDS="${CF_DDNS_RECORDS:-jackharrhy.dev:home.jackharrhy.dev cheesetown.rocks:cheesetown.rocks}"
TTL="${CF_DDNS_TTL:-300}"
API="https://api.cloudflare.com/client/v4"

WAN_IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org | tr -d '[:space:]')"
if [[ ! "${WAN_IP}" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "cf-ddns: invalid WAN IP: ${WAN_IP}" >&2
  exit 1
fi

cf_api() {
  local method="$1"
  local path="$2"
  local data="${3:-}"
  if [[ -n "${data}" ]]; then
    curl -fsS --max-time 15 -X "${method}" "${API}${path}" \
      -H "Authorization: Bearer ${CF_DDNS_API_TOKEN}" \
      -H "Content-Type: application/json" \
      --data "${data}"
  else
    curl -fsS --max-time 15 -X "${method}" "${API}${path}" \
      -H "Authorization: Bearer ${CF_DDNS_API_TOKEN}"
  fi
}

for pair in ${RECORDS}; do
  zone="${pair%%:*}"
  name="${pair#*:}"

  zone_id="$(cf_api GET "/zones?name=${zone}&status=active" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
    process.stdout.write(d.result?.[0]?.id ?? "");
  ')"
  if [[ -z "${zone_id}" ]]; then
    echo "cf-ddns: zone ${zone} not active yet, skipping ${name}" >&2
    continue
  fi

  rec_info="$(cf_api GET "/zones/${zone_id}/dns_records?type=A&name=${name}" | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const r = d.result?.[0];
    process.stdout.write(r ? `${r.id}\t${r.content}` : "");
  ')"

  rec_id="${rec_info%%$'\t'*}"
  rec_ip="${rec_info#*$'\t'}"

  if [[ -n "${rec_id}" && "${rec_ip}" == "${WAN_IP}" ]]; then
    echo "cf-ddns: ${name} already ${WAN_IP}"
    continue
  fi

  payload="{\"type\":\"A\",\"name\":\"${name}\",\"content\":\"${WAN_IP}\",\"ttl\":${TTL},\"proxied\":false}"
  if [[ -n "${rec_id}" ]]; then
    cf_api PUT "/zones/${zone_id}/dns_records/${rec_id}" "${payload}" > /dev/null
    echo "cf-ddns: updated ${name} -> ${WAN_IP}"
  else
    cf_api POST "/zones/${zone_id}/dns_records" "${payload}" > /dev/null
    echo "cf-ddns: created ${name} -> ${WAN_IP}"
  fi
done
