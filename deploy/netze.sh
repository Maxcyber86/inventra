# shellcheck shell=bash
# Sucht freie Subnetze für die Docker-Netze von Inventra. Wird von setup.sh, installer.sh und inventra-deploy eingebunden.
# Netze, die der Host nur über sein Standardgateway erreicht (Heimnetz, VPN, zweiter Standort), sind hier nicht sichtbar.

netz_bereich() { # A.B.C.D/N → erste und letzte Adresse als Zahl
  local a b c d n ip
  [[ $1 =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})(/([0-9]{1,2}))?$ ]] || return 1
  a=$((10#${BASH_REMATCH[1]})) b=$((10#${BASH_REMATCH[2]})) c=$((10#${BASH_REMATCH[3]})) d=$((10#${BASH_REMATCH[4]})) n=$((10#${BASH_REMATCH[6]:-32}))
  ((a < 256 && b < 256 && c < 256 && d < 256 && n <= 32)) || return 1
  ip=$(((a << 24) + (b << 16) + (c << 8) + d)); ip=$((ip & ~((1 << (32 - n)) - 1)))
  echo "$ip $((ip + (1 << (32 - n)) - 1))"
}
netz_belegt() { # Subnetze aller Docker-Netze und Routen des Hosts, ohne die eigenen Netze von Inventra
  local own all
  all=$(docker network ls -q | xargs -r docker network inspect --format '{{$n := .Name}}{{range .IPAM.Config}}{{$n}} {{.Subnet}}{{"\n"}}{{end}}') || return 1
  own=$(awk '$1 ~ /^inventra(_internal|_egress|-proxy)$/ {print $2}' <<< "$all")
  { awk '$1 !~ /^inventra(_internal|_egress|-proxy)$/ {print $2}' <<< "$all"; if command -v ip > /dev/null; then ip -4 route show table all | awk '$1 ~ /^[0-9]/ {print $1}'; fi; } |
    grep -E '^[0-9.]+(/[0-9]+)?$' | grep -vxF -e "${own:-keins}" | sort -u
}
netz_kollision() { # netz_kollision SUBNETZ BELEGT: gibt das erste überschneidende Netz aus, sonst Fehlercode 1
  local from to a b net
  read -r from to <<< "$(netz_bereich "$1")"
  for net in $2; do
    read -r a b <<< "$(netz_bereich "$net")"
    if ((from <= b && a <= to)); then echo "$net"; return 0; fi
  done
  return 1
}
netz_waehlen() { # Gibt die ersten drei Stellen eines freien /24 aus, zum Beispiel 172.31.120
  local used i block
  used=$(netz_belegt) || return 1
  for i in {120..239}; do for block in "172.31.$i" "10.213.$i"; do netz_kollision "$block.0/24" "$used" > /dev/null || { echo "$block"; return 0; }; done; done
  return 1
}
netz_zeilen() { printf 'INVENTRA_SUBNET_INTERNAL=%s.0/26\nINVENTRA_SUBNET_EGRESS=%s.64/26\nINVENTRA_SUBNET_PROXY=%s.128/26\n' "$1" "$1" "$1"; }
