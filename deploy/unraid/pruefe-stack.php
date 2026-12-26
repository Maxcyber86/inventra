<?php
// Prüft eine Compose-Datei, bevor inventra-deploy sie übernimmt: pruefe-stack.php DATEN COMPOSE < docker compose config --format json
// Erlaubt ist nur, was Inventra braucht. Alles Unbekannte wird abgelehnt.
[, $data, $dir] = $argv;
function no(string $why): never { fwrite(STDERR, "Compose-Datei abgelehnt: $why\n"); exit(1); }
$c = json_decode(stream_get_contents(STDIN), true);
if (!is_array($c) || empty($c['services'])) no('nicht lesbar');
foreach (array_keys($c) as $k) if (!in_array($k, ['name', 'services', 'networks'], true) && !str_starts_with($k, 'x-')) no("Abschnitt $k");
if (($c['name'] ?? '') !== 'inventra') no('Projektname');
$keys = ['command', 'entrypoint', 'container_name', 'cpuset', 'mem_limit', 'pids_limit', 'depends_on', 'environment', 'healthcheck', 'image', 'init', 'labels', 'logging', 'networks',
  'read_only', 'restart', 'security_opt', 'cap_drop', 'cap_add', 'shm_size', 'stop_grace_period', 'tmpfs', 'user', 'volumes'];
$mounts = ["$data/files", "$data/db", "$data/backups", "$data/backups/vor-update", "$dir/backup.sh", "$dir/db-init.sh"];
foreach ($c['services'] as $n => $s) {
  if (!preg_match('/^inventra-[a-z]{2,12}$/D', $n) || ($s['container_name'] ?? '') !== $n) no("Dienst $n");
  foreach ($s as $k => $v) if ($v !== null && !in_array($k, $keys, true)) no("$n: $k");
  if (!preg_match('#^(' . preg_quote('@IMAGE@', '#') . ':(stable|\d+\.\d+\.\d+(-[0-9a-z.]{1,20})?)|postgres:\d\d-alpine)$#D', $s['image'] ?? '')) no("$n: Image");
  if (($s['security_opt'] ?? []) !== ['no-new-privileges:true'] || ($s['cap_drop'] ?? []) !== ['ALL']) no("$n: Schutzoptionen fehlen");
  if (array_diff($s['cap_add'] ?? [], ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID'])) no("$n: Rechte");
  if (($s['logging']['driver'] ?? '') !== 'json-file') no("$n: Protokollierung");
  if (array_diff(array_keys($s['networks'] ?? ['?' => 1]), ['internal', 'egress', 'proxy'])) no("$n: Netz");
  foreach ($s['volumes'] ?? [] as $v) {
    $from = $v['source'] ?? '';
    if (($v['type'] ?? '') !== 'bind' || !in_array($from, $mounts, true)) no("$n: Verzeichnis $from");
    if (is_link($from)) no("$n: $from ist eine Verknüpfung");
  }
}
foreach ($c['networks'] ?? [] as $n => $v) {
  if (!in_array($n, ['internal', 'egress', 'proxy'], true) || isset($v['driver']) || !empty($v['driver_opts'])) no("Netz $n");
  foreach ($v['ipam'] ?? [] as $k => $i) if ($k !== 'config' || $n === 'proxy') no("Netz $n: ipam");
  foreach ($v['ipam']['config'] ?? [] as $i) {
    // Nur kleine private Bereiche, damit kein Netz des Betreibers überdeckt wird
    if (array_keys($i) !== ['subnet'] || !preg_match('#^(10\.\d+|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+/(2[4-8])$#D', $i['subnet'])) no("Netz $n: Subnetz");
    echo $i['subnet'], "\n";
  }
  if ($n === 'internal' && ($v['internal'] ?? false) !== true) no('Das interne Netz muss abgeschottet bleiben');
  if ($n !== 'proxy' && (!empty($v['external']) || ($v['name'] ?? '') !== "inventra_$n")) no("Netz $n");
  if ($n === 'proxy' && ($v['name'] ?? '') !== '@PROXY_NETWORK@') no('Netz des Reverse Proxys');
}
