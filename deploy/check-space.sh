#!/bin/sh
# Read-only preflight. Never prune images, containers, volumes or backups here.
set -eu
root=$(docker info --format '{{.DockerRootDir}}')
test -n "$root" && test -d "$root" || { echo 'Não foi possível consultar o armazenamento do Docker.' >&2; exit 1; }
for target in "$PWD" "$root"; do
  free_kb=$(df -Pk "$target" | awk 'NR==2 { print $4 }')
  free_inodes=$(df -Pi "$target" | awk 'NR==2 { print $4 }')
  case "$free_kb:$free_inodes" in *[!0-9:]*|:|*:|:*) echo "Não foi possível verificar o espaço em $target." >&2; exit 1;; esac
  if [ "$free_kb" -lt 2097152 ] || [ "$free_inodes" -lt 5000 ]; then
    echo "Espaço insuficiente em $target: $((free_kb / 1024)) MiB e $free_inodes inodes livres." >&2
    echo 'Libere pelo menos 2 GiB e 5000 inodes antes de instalar. Consulte df -h /, df -i / e docker system df.' >&2
    echo 'Nenhum build, backup ou limpeza foi iniciado. Preserve os volumes e os backups.' >&2
    exit 1
  fi
done
