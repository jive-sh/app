#!/usr/bin/env bash
set -e
bash android-hop/intercept.sh
bun android-hop/hop.ts
