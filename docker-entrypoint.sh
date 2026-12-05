#!/bin/sh
set -e

# Apply pending migrations before serving; a failure stops the container (ADR 0007).
cd /opt/prisma
node node_modules/prisma/build/index.js migrate deploy

cd /app
exec node server.js
