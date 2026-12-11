#!/bin/sh
set -eu
if [ "${JIVE_DEPLOY_ENVIRONMENT}" = Preview ]; then
  if [ "${GITHUB_EVENT_NAME:-}" != pull_request ] || [ ! -f paired-preview.json ]; then
    echo '{"deploy":false}'
    exit 0
  fi
fi
exec jive-app-expo cicd deploy-plan
