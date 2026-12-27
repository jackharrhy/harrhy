output "zone_nameservers" {
  description = "Cloudflare nameservers to configure at your registrar for each zone."
  value = {
    for name, z in cloudflare_zone.this : name => z.name_servers
  }
}

output "zone_ids" {
  description = "Cloudflare zone IDs (used by newport DDNS and scripts)."
  value = {
    for name, z in cloudflare_zone.this : name => z.id
  }
}
