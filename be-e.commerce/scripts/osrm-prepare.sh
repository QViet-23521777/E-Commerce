#!/usr/bin/env bash
# Prepare OSRM road data for Vietnam (one-time, ~300 MB download, needs ~10 GB RAM for Docker: extract peaks near 7.2 GB, set WSL memory=12GB in .wslconfig). Run from be-e.commerce:
#   bash scripts/osrm-prepare.sh
# Then start the router with: docker compose --profile osrm up -d osrm
set -euo pipefail
export MSYS_NO_PATHCONV=1

IMAGE=ghcr.io/project-osrm/osrm-backend:v5.27.1
DATA=osrm-data
PBF=vietnam-latest.osm.pbf

if [ -f "$DATA/vietnam-latest.osrm.mldgr" ]; then
  echo "OSRM data already prepared in $DATA/, nothing to do."
  exit 0
fi

mkdir -p "$DATA"
if [ ! -f "$DATA/$PBF" ]; then
  curl -fL --retry 3 -o "$DATA/$PBF.part" "https://download.geofabrik.de/asia/$PBF"
  mv "$DATA/$PBF.part" "$DATA/$PBF"
fi

run() { docker run --rm -v "$PWD/$DATA:/data" "$IMAGE" "$@"; }
run osrm-extract -t 4 -p /opt/car.lua "/data/$PBF"
run osrm-partition /data/vietnam-latest.osrm
run osrm-customize /data/vietnam-latest.osrm
echo "Done. Start with: docker compose --profile osrm up -d osrm"
