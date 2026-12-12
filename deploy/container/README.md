# Gateway integration files

For an approved production integration, supply a separate reviewed `wrappers/`
tree under `PANTHEON_INTEGRATIONS`. The image's `/home/openclaw/bin/remind*`
entry points link to `/home/openclaw/bin/agents/main/remind*`, which must be the
reviewed executable wrappers for Hermes. Other agents use their own paths under
`/home/openclaw/bin/agents/<id>/`. The overlay does not generate wrappers or
grant exec permissions in OpenClaw. Review the exact paths in each agent's exec
allowlist before activation.

Supply `owner-chat` at the root of `PANTHEON_INTEGRATIONS` as a regular file,
not a symlink, owned by the container's UID 1000 and mode `0600`. The overlay
mounts it read-only at `/home/openclaw/bin/remind-impl/owner-chat`.
