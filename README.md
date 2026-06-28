# OpenAI-compatible proxy

A tiny dependency-free reverse proxy for OpenAI-compatible APIs.

## Run

```sh
TARGET_BASE_URL=https://api.sakana.ai \
TARGET_API_KEY=sk-your-upstream-key \
PROXY_API_KEY=local-proxy-key \
npm start
```

Then point OpenAI-compatible clients at:

```txt
http://localhost:3000/v1
```

Use `PROXY_API_KEY` as the client API key. If `PROXY_API_KEY` is unset, any client key is accepted. If `TARGET_API_KEY` is unset, the client's `Authorization` header is forwarded upstream.

## Environment

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Listening port |
| `HOST` | `0.0.0.0` | Listening host |
| `TARGET_BASE_URL` | `https://api.sakana.ai` | Upstream API base URL, without `/v1` for OpenAI-compatible clients |
| `TARGET_API_KEY` | `$OPENAI_API_KEY` | Upstream bearer token |
| `PROXY_API_KEY` | unset | Optional bearer token required from clients |
| `TIMEOUT_MS` | `300000` | Upstream timeout |
| `VERBOSE` | unset | Set to `1` for request logs |

## Examples

```sh
curl http://localhost:3000/v1/models \
  -H 'Authorization: Bearer local-proxy-key'
```

```sh
curl http://localhost:3000/v1/chat/completions \
  -H 'Authorization: Bearer local-proxy-key' \
  -H 'Content-Type: application/json' \
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}],"stream":true}'
```

## Container + quadlet

devenv builds an OCI image; podman/quadlet runs it as a user systemd service.
Requires `podman` installed (quadlet is podman-only).

```sh
build-image                              # devenv container build proxy
load-image                              # copy into podman's containers-storage
systemctl --user daemon-reload          # quadlet generates openai-proxy.service
systemctl --user enable --now openai-proxy.service
loginctl enable-linger "$USER"          # run without an active login session
```

The quadlet unit lives at `~/.config/containers/systemd/openai-proxy.container`.
It uses `Network=host` so the container binds the host's Tailscale IP
(`HOST=tailscale` is resolved at startup). Edit `Environment=` lines there to
set `PORT`, `TARGET_BASE_URL`, `TARGET_API_KEY`, or `PROXY_API_KEY`.
