# doimus-tradfri

IKEA TRADFRI smart lighting via gateway.

## Setup

1. Install via hub: `POST /api/v1/plugins/install` with `"package": "doimushome/doimus-tradfri", "source": "github", "native": true`
2. Requires IKEA TRADFRI Gateway on your LAN.

## Config

| Field | Type | Description |
|---|---|---|
| `gatewayIp` | string | TRADFRI Gateway IP address |
| `securityCode` | string | Security code from gateway sticker |

## Devices

| Device | Capabilities |
|---|---|
| Light | `on`, `brightness`, `color_temp`, `hue`, `saturation` |

## License

MIT — see [LICENSE.md](./LICENSE.md).
Based on the protocol work in [homebridge-ikea-tradfri-gateway](https://github.com/meg768/homebridge-ikea-tradfri-gateway) (GPL-3.0); clean-room reimplementation, no upstream code included.