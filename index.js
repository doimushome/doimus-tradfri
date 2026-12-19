const { isIP } = require("node:net");

let savedApi = null;
let log = null;
let client = null;
const devices = new Set();

function extToState(light) {
  if (!light) return {};
  const s = {};
  s.on = light.onOff;
  if (light.dimmer !== undefined) s.brightness = light.dimmer;
  if (light.colorTemperature !== undefined) s.color_temp = light.colorTemperature;
  if (light.hue !== undefined) s.hue = light.hue;
  if (light.saturation !== undefined) s.saturation = light.saturation;
  return s;
}

function registerDevice(device) {
  const id = `tradfri-${device.instanceId}`;
  const l = device.lightList && device.lightList[0];
  const name = device.name || `TRADFRI ${device.instanceId}`;

  savedApi.registerDevice({
    id,
    name,
    type: "light",
    capabilities: ["on", "brightness", "color_temp", "hue", "saturation"],
    state: extToState(l),
  });
  devices.add(device.instanceId);
  log("info", `Registered light: ${name} (${device.instanceId})`);
}

function mapDoimusToIkea(key, value) {
  if (key === "on") return { onOff: value };
  if (key === "brightness") return { dimmer: Math.round(value) };
  if (key === "color_temp") return { colorTemperature: Math.round(value) };
  if (key === "hue") return { hue: Math.round(value) };
  if (key === "saturation") return { saturation: Math.round(value) };
  return null;
}

// Required lazily so an unconfigured/disabled plugin does not pay the
// node-tradfri-client load cost at module load time.
async function connectGateway(gatewayIp, securityCode) {
  const { TradfriClient } = require("node-tradfri-client");
  const tradfri = new TradfriClient(gatewayIp);
  try {
    const { identity, psk } = await tradfri.authenticate(securityCode);
    await tradfri.connect(identity, psk);
    return tradfri;
  } catch (err) {
    try {
      tradfri.destroy();
    } catch {
      /* already gone */
    }
    throw err;
  }
}

// Discovery action: the gateway advertises itself over mDNS (`_coap._udp.local`),
// which the SDK already speaks — no security code needed.
async function discoverCandidates() {
  const { discoverGateway } = require("node-tradfri-client");
  let gateway;
  try {
    gateway = await discoverGateway(5000);
  } catch {
    return [];
  }
  if (!gateway) return [];
  const addresses = Array.isArray(gateway.addresses) ? gateway.addresses : [];
  const ip = addresses.find((addr) => isIP(addr) === 4) || addresses[0] || gateway.host;
  if (!ip) return [];
  const name = gateway.name && gateway.name !== "unknown" ? gateway.name : "TRADFRI Gateway";
  return [{ name, ip }];
}

// Test action: connect with the config the plugin currently holds.
async function testConfig() {
  const config = savedApi?.getConfig?.() || {};
  if (!config.gatewayIp) return { ok: false, message: "Gateway IP is not set. Scan for the gateway or enter its address." };
  if (!config.securityCode) return { ok: false, message: "The gateway security code is required." };

  try {
    const tradfri = await connectGateway(config.gatewayIp, config.securityCode);
    tradfri.destroy();
    return { ok: true, message: `Connected to the TRADFRI gateway at ${config.gatewayIp}.` };
  } catch (err) {
    return { ok: false, message: `Could not connect to the gateway: ${err.message}` };
  }
}

module.exports = {
  async start(config, api) {
    savedApi = api;
    log = (level, msg) => api.log(level, `[TRADFRI] ${msg}`);

    api.onAction(async (action) => {
      if (action === "discover") return { candidates: await discoverCandidates() };
      if (action === "testConfig") return testConfig();
      throw new Error(`unknown action: ${action}`);
    });

    let gatewayIp = config.gatewayIp;
    if (!gatewayIp) {
      log("info", "No TRADFRI gateway IP configured; scanning the LAN...");
      try {
        const candidates = await discoverCandidates();
        if (candidates.length > 0) {
          gatewayIp = candidates[0].ip;
          log("info", `Auto-discovered TRADFRI gateway at ${gatewayIp}`);
        } else {
          log("error", "TRADFRI gateway IP is required. Enter the gateway address or scan for it in the settings.");
          return;
        }
      } catch (err) {
        log("error", `Discovery failed: ${err.message}`);
        return;
      }
    }

    try {
      client = await connectGateway(gatewayIp, config.securityCode);
      log("info", "Connected to TRADFRI gateway");
    } catch (err) {
      log("error", `Failed to connect to gateway: ${err.message}`);
      return;
    }

    client.on("device updated", (device) => {
      if (!devices.has(device.instanceId)) return;
      const doimusId = `tradfri-${device.instanceId}`;
      const l = device.lightList && device.lightList[0];
      if (l) api.updateDeviceState(doimusId, extToState(l));
    });

    client.on("device removed", (instanceId) => {
      if (!devices.has(instanceId)) return;
      const doimusId = `tradfri-${instanceId}`;
      log("info", `Device removed: ${doimusId}`);
      devices.delete(instanceId);
    });

    try {
      const discovered = await client.observeDevices();
      for (const device of discovered) {
        if (device.lightList && device.lightList.length > 0) {
          registerDevice(device);
        }
      }
    } catch (err) {
      log("error", `Device discovery failed: ${err.message}`);
    }

    api.onCommand(async (deviceId, key, value) => {
      if (!deviceId.startsWith("tradfri-")) return;
      const instanceId = Number(deviceId.slice(8));
      if (!instanceId) return;

      const data = mapDoimusToIkea(key, value);
      if (!data) return;

      try {
        await client.updateLight(instanceId, data);
      } catch (err) {
        log("error", `Command error for ${deviceId}: ${err.message}`);
      }
    });

    log("info", `TRADFRI plugin started (${devices.size} lights)`);
  },

  stop() {
    if (client) {
      client.destroy();
      client = null;
    }
    devices.clear();
  },

  setConfig(cfg) {
    this.stop();
    this.start(cfg, savedApi);
  },
};
