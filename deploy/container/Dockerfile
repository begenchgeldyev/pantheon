FROM ubuntu:24.04 AS base
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        bash bsdextrautils ca-certificates curl jq libstdc++6 python3 tzdata util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && if getent passwd ubuntu >/dev/null; then userdel ubuntu; fi \
    && if getent group ubuntu >/dev/null; then groupdel ubuntu; fi \
    && groupadd --gid 1000 openclaw \
    && useradd --uid 1000 --gid 1000 --home-dir /home/openclaw --no-create-home openclaw \
    && install -d -m 0755 /home/openclaw

FROM base AS runtime
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential git xz-utils \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 1000 -g 1000 -m 0700 /build /build/artifacts
COPY deploy/runtime.py deploy/native_images.py deploy/native-images.mjs deploy/photo-context.mjs deploy/agent-profiles.mjs deploy/releases.json /source/
USER 1000:1000
RUN --mount=type=bind,from=artifacts,target=/incoming \
    set -eu; \
    for package in node openclaw; do \
        file="$(jq -er --arg package "$package" '.[$package].file' /source/releases.json)"; \
        cp -- "/incoming/$file" /build/artifacts/; \
    done
RUN python3 /source/runtime.py --gateway-only /build/artifacts /build/runtime

FROM base AS helpers
COPY bin/install-pantheon-helpers bin/install-remind-wrappers bin/standup-intake bin/pantheon-state bin/pantheon-status bin/pantheon-check /source/bin/
COPY bin/remind-impl/remind bin/remind-impl/remind-in bin/remind-impl/remind-cron bin/remind-impl/remind-list bin/remind-impl/remind-rm bin/remind-impl/remind-lib /source/bin/remind-impl/
COPY bin/pantheon_ops/__init__.py bin/pantheon_ops/state.py bin/pantheon_ops/native.py bin/pantheon_ops/monitor.py /source/bin/pantheon_ops/
COPY server/pantheon-check.service server/pantheon-check.timer /source/server/
RUN bash /source/bin/install-pantheon-helpers server /helpers /unused-units

FROM base
ENV HOME=/home/openclaw \
    PATH=/usr/local/bin:/opt/pantheon/runtime/node/bin:/home/openclaw/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    PANTHEON_NATIVE_EXECUTABLE=/opt/pantheon/runtime/node/bin/openclaw \
    OPENCLAW_STATE_DIR=/home/openclaw/.openclaw \
    OPENCLAW_NO_AUTO_UPDATE=1 \
    OPENCLAW_DISABLE_BONJOUR=1
COPY --from=runtime --chown=0:0 /build/runtime/ /opt/pantheon/runtime/
COPY --from=helpers /helpers/ /home/openclaw/bin/
COPY --chmod=0755 deploy/container/openclaw /usr/local/bin/openclaw
COPY --chmod=0755 deploy/container/gateway-entrypoint /usr/local/bin/pantheon-gateway
COPY deploy/container/openclaw.rehearsal.json /opt/pantheon/config/rehearsal.json
RUN install -d -m 0755 /opt/pantheon/private /run/pantheon /home/openclaw/.local/state /home/openclaw/bin/agents \
    && install -d -o 1000 -g 1000 -m 0700 /home/openclaw/.openclaw /home/openclaw/.local/state/pantheon /home/openclaw/.cache \
    && for name in remind remind-in remind-list remind-rm remind-cron; do \
        ln -s "agents/main/$name" "/home/openclaw/bin/$name" || exit 1; \
    done
WORKDIR /home/openclaw
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/pantheon-gateway"]
