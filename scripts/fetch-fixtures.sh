#!/usr/bin/env bash
# Real-world public-domain fixtures. Output is gitignored (fixtures/external/).
# Committed fixtures in /fixtures are canonical for unit tests; these add
# real-world complexity for integration/manual testing. Run once per machine.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p fixtures/external
UA="endpaper-dev-fixtures/1.0"

echo "-> Standard Ebooks: Alice's Adventures in Wonderland (advanced epub)"
curl -fsSL -A "$UA" -o fixtures/external/se-alice.epub \
  "https://standardebooks.org/ebooks/lewis-carroll/alices-adventures-in-wonderland/john-tenniel/downloads/lewis-carroll_alices-adventures-in-wonderland_john-tenniel.epub" \
  || echo "   SE download failed — URL may have changed; grab any epub from standardebooks.org manually."

echo "-> Project Gutenberg #11 (epub3 with images)"
curl -fsSL -A "$UA" -o fixtures/external/pg11-alice.epub \
  "https://www.gutenberg.org/ebooks/11.epub3.images" \
  || echo "   PG download failed — fetch any .epub3 from gutenberg.org manually."

echo "-> TODO (manual): drop one real public-domain comic CBZ (e.g., a golden-age"
echo "   scan via Digital Comic Museum / archive.org) into fixtures/external/ as"
echo "   real-comic.cbz for panelizer robustness testing. Synthetic CBZ covers unit tests."

ls -la fixtures/external/
