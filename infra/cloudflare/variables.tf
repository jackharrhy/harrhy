variable "account_id" {
  description = "Personal Cloudflare account ID (Me@jackharrhy.com)."
  type        = string
  default     = "7a5ff04b3bb6b2612f631bfd318cb6ca"
}

variable "bowring_ipv4" {
  description = "Public IPv4 address of bowring (OVH VPS)."
  type        = string
  default     = "51.222.138.167"
}

variable "bowring_ipv6" {
  description = "Public IPv6 address of bowring (OVH VPS)."
  type        = string
  default     = "2607:5300:205:200::c7e2"
}

variable "newport_tailscale_ip" {
  description = "Tailscale IPv4 address of newport (home server)."
  type        = string
  default     = "100.123.66.70"
}

variable "tracks_ipv4" {
  description = "Public IPv4 address for tracks.lat."
  type        = string
  default     = "66.241.125.23"
}

variable "tracks_ipv6" {
  description = "Public IPv6 address for tracks.lat."
  type        = string
  default     = "2a09:8280:1::69:a5b9"
}
