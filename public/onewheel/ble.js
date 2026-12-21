// Onewheel over Web Bluetooth (Chrome on Android, desktop Chrome/Edge).
// UUIDs are the community reverse-engineered ones from github.com/ponewheel/android-ponewheel
// (OWDevice.java). The unlock flow follows github.com/TomasHubelbauer/onewheel-web-bluetooth
// and pOnewheel issue #86. Newer firmware may refuse it; the app then stays on manual input.
import { md5 } from "./md5.js";

const u = (x) => `e659${x}-ea98-11e3-ac10-0800200c9a66`;
export const SERVICE = u("f300");
const CH = {
  serial: u("f301"),
  batteryPct: u("f303"),
  firmware: u("f311"),
  voltage: u("f316"),
  hardware: u("f318"),
  uartRead: u("f3fe"),
  uartWrite: u("f3ff"),
};
const UNLOCK_KEY = [0xd9, 0x25, 0x5f, 0x0f, 0x23, 0x35, 0x4e, 0x19, 0xba, 0x73, 0x9c, 0xcd, 0xc4, 0xa9, 0x17, 0x65];

export const bleSupported = () => typeof navigator !== "undefined" && !!navigator.bluetooth;

const u16 = (dv) => (dv && dv.byteLength >= 2 ? dv.getUint16(0, false) : NaN);

export class Onewheel extends EventTarget {
  constructor() { super(); this.device = null; this.chars = {}; this.keepAlive = null; this.poll = null; }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  // Step 1: connect and read the board's identity. The chooser only lists devices
  // advertising the Onewheel service. The app then compares the identifier with the
  // saved board list (boards.json + localStorage) before trusting any voltage.
  async connect() {
    if (!bleSupported()) throw new Error("This browser has no Web Bluetooth. Use Chrome on Android.");
    this.emit("status", { state: "searching", text: "Looking for your board" });
    this.device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
    this.device.addEventListener("gattserverdisconnected", () => this.cleanup("Board disconnected"));
    this.emit("status", { state: "connecting", text: "Connecting" });
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService(SERVICE);
    for (const [k, id] of Object.entries(CH)) {
      try { this.chars[k] = await svc.getCharacteristic(id); } catch { /* not on every model */ }
    }
    const read = async (k) => { try { return this.chars[k] ? u16(await this.chars[k].readValue()) : NaN; } catch { return NaN; } };
    const serial = await read("serial");
    const firmware = await read("firmware");
    const hardware = await read("hardware");
    const id = Number.isFinite(serial) && serial > 0 ? `OW-${serial}` : `BT-${this.device.id}`;
    this.info = { id, name: this.device.name || "Onewheel", serial, firmware, hardware };
    return this.info;
  }

  async readVoltage() {
    if (!this.chars.voltage) return NaN;
    const v = u16(await this.chars.voltage.readValue()) / 10;
    return v > 20 && v < 80 ? v : NaN;
  }

  async unlock(firmware) {
    const { uartRead, uartWrite } = this.chars;
    if (!uartRead || !uartWrite || !this.chars.firmware) throw new Error("no uart");
    const challenge = [];
    const got = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("unlock timeout")), 4000);
      const onVal = (e) => {
        const dv = e.target.value;
        for (let i = 0; i < dv.byteLength; i++) challenge.push(dv.getUint8(i));
        if (challenge.length >= 20) { clearTimeout(t); uartRead.removeEventListener("characteristicvaluechanged", onVal); resolve(); }
      };
      uartRead.addEventListener("characteristicvaluechanged", onVal);
    });
    await uartRead.startNotifications();
    const fw = new Uint8Array([(firmware >> 8) & 0xff, firmware & 0xff]);
    await this.chars.firmware.writeValue(fw);
    await got;
    await uartRead.stopNotifications().catch(() => {});
    const c = challenge.slice(0, 20);
    if (c[0] !== 0x43 || c[1] !== 0x52 || c[2] !== 0x58) throw new Error("unexpected challenge");
    const digest = md5(new Uint8Array([...c.slice(3, 19), ...UNLOCK_KEY]));
    const resp = [0x43, 0x52, 0x58, ...digest];
    resp.push(resp.reduce((x, b) => x ^ b, 0));
    await uartWrite.writeValue(new Uint8Array(resp));
    return fw;
  }

  // Step 2: only called by the app once the identifier matched the saved list.
  async startVoltage(info = this.info) {
    let v = await this.readVoltage().catch(() => NaN);
    if (!Number.isFinite(v)) {
      try {
        const fw = await this.unlock(info.firmware);
        this.keepAlive = setInterval(() => this.chars.firmware?.writeValue(fw).catch(() => {}), 15000);
        v = await this.readVoltage().catch(() => NaN);
      } catch { /* fall through */ }
    }
    if (!Number.isFinite(v)) {
      this.emit("status", { state: "locked", text: "Board verified, but its firmware will not share voltage. Using the slider.", info });
      return;
    }
    this.emit("voltage", v);
    this.poll = setInterval(async () => {
      const x = await this.readVoltage().catch(() => NaN);
      if (Number.isFinite(x)) this.emit("voltage", x);
    }, 2000);
  }

  disconnect() { if (this.device?.gatt?.connected) this.device.gatt.disconnect(); this.cleanup("Disconnected"); }


  cleanup(text) {
    clearInterval(this.keepAlive); clearInterval(this.poll);
    this.keepAlive = this.poll = null; this.chars = {};
    this.emit("status", { state: "idle", text });
  }
}
