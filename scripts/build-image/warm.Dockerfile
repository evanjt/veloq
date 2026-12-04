# syntax=docker/dockerfile:1
#
# A warm layer: a toolchain image with the repository of one commit installed
# and built in /work. Built twice over, by the same script:
#   published   BASE is the toolchain layer; built in CI from a push to main
#               that changes a pin or the lockfile (.github/workflows/build-image.yml)
#   local       BASE is the published layer; built from this host's main by
#               scripts/build-warm-image.sh, tagged by the native fingerprint
#
# The build context is a clean checkout of the commit, submodules included.
# It carries no key, no .env and no corpus: the context's own ignore file
# leaves them out and the workflow's check refuses an image holding any.
ARG BASE
FROM ${BASE}

COPY --chmod=a+rwX . /work
COPY --chmod=a+rx scripts/build-image/warm.sh /usr/local/bin/warm-tree
RUN warm-tree deps
RUN warm-tree rust
RUN warm-tree android && rm /usr/local/bin/warm-tree
