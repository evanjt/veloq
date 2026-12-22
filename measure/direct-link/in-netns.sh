#!/bin/sh
# Run a command in a network namespace of its own whose loopback carries
# multicast, so a name question and its answer never leave the machine.
#   ./in-netns.sh sh -c '...'
exec unshare -Urn sh -c 'ip link set lo up multicast on && ip route add 224.0.0.0/4 dev lo && exec "$@"' sh "$@"
