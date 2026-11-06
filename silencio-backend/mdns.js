// Minimal mDNS responder so the devices can find this server by name.
//
// Why this exists: the firmware used to carry a hardcoded server IP. The PC's
// DHCP lease moved three times during development (192.168.1.15 ->
// 192.168.1.103 -> 192.168.8.102, the last one a different subnet entirely),
// and every move silently broke every device until someone reflashed them.
// A name that resolves at runtime removes the whole class of failure.
//
// Written out rather than pulled from a package for two reasons: it answers
// exactly one question type for exactly one name, and Windows' own responder
// is not usable here — this machine also has a Radmin VPN adapter and a
// VirtualBox host-only adapter, so "MSI.local" answers with three addresses
// and a device has no way to tell which one is reachable. This advertises one
// name bound to one address: the interface that actually routes to the LAN.

import dgram from "node:dgram";
import os from "node:os";

const MDNS_ADDR = "224.0.0.251";
const MDNS_PORT = 5353;
const TYPE_A = 1;
const CLASS_IN = 1;
const FLAG_CACHE_FLUSH = 0x8000;
const TTL_SECONDS = 120;

// Ask the OS which local address it would use to reach the outside world.
// Connecting a UDP socket sends no packets — it just makes the kernel pick a
// route — so this reports the real LAN interface without touching the network,
// and without us having to guess from adapter names.
function primaryLanAddress() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const probe = dgram.createSocket("udp4");
      probe.once("error", () => { try { probe.close(); } catch {} finish(null); });
      probe.connect(53, "8.8.8.8", () => {
        let addr = null;
        try { addr = probe.address().address; } catch {}
        probe.close(() => finish(addr && addr !== "0.0.0.0" ? addr : null));
      });
      setTimeout(() => finish(null), 1000);
    } catch {
      finish(null);
    }
  });
}

const VIRTUAL_ADAPTER = /(virtualbox|vmware|hyper-v|radmin|loopback|bluetooth|wsl|docker|vethernet)/i;

// The name test alone is not enough: Windows names the VirtualBox host-only
// adapter "Ethernet 2" (only its description says VirtualBox, and Node never
// sees the description), so 192.168.56.1 kept getting announced whenever Wi-Fi
// blipped. Exclude the address ranges no table unit can ever reach as well:
// link-local (an adapter with no DHCP lease), VirtualBox's default host-only
// subnet, and Radmin VPN's 26.0.0.0/8.
const UNREACHABLE_RANGE = [/^169\.254\./, /^192\.168\.56\./, /^26\./];

// Real, routable interfaces on this machine, in preference order.
function realLanCandidates() {
  const candidates = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL_ADAPTER.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== "IPv4" || a.internal) continue;
      if (UNREACHABLE_RANGE.some((r) => r.test(a.address))) continue;
      candidates.push({ name, address: a.address });
    }
  }
  // Wi-Fi first: on this machine it is the interface the devices share.
  const wifi = candidates.filter((c) => /wi-?fi|wlan|wireless/i.test(c.name));
  return [...wifi, ...candidates.filter((c) => !wifi.includes(c))];
}

// Fallback when the routing probe fails (no default route, offline bench).
function guessLanAddress() {
  return realLanCandidates()[0]?.address || null;
}

// The routing probe reports whichever interface the OS would use, and while
// Wi-Fi is down that can be a virtual adapter — this machine has VirtualBox on
// 192.168.56.1 and a Radmin VPN, and it briefly announced the VirtualBox
// address mid-reconnect. Announcing an address no device can reach is worse
// than announcing nothing, because the wrong answer gets cached. So a probe
// result only counts if it belongs to a real adapter.
function isRealLanAddress(addr) {
  return Boolean(addr) && realLanCandidates().some((c) => c.address === addr);
}

function encodeName(name) {
  const parts = name.split(".").filter(Boolean);
  const bufs = parts.map((p) => {
    const b = Buffer.from(p, "utf8");
    return Buffer.concat([Buffer.from([b.length]), b]);
  });
  return Buffer.concat([...bufs, Buffer.from([0])]);
}

// Returns { name, offsetAfter } or null if the labels are malformed. Pointers
// (0xC0) are not followed: queries from real clients use plain labels, and a
// malformed pointer must not send us into a loop.
function decodeName(buf, offset) {
  const parts = [];
  let i = offset;
  while (i < buf.length) {
    const len = buf[i];
    if (len === 0) return { name: parts.join("."), offsetAfter: i + 1 };
    if ((len & 0xc0) === 0xc0) return null;
    i += 1;
    if (i + len > buf.length) return null;
    parts.push(buf.toString("utf8", i, i + len));
    i += len;
  }
  return null;
}

function buildAnswer(name, ip, { unicast = false } = {}) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);            // transaction id — 0 for mDNS
  header.writeUInt16BE(0x8400, 2);       // response, authoritative
  header.writeUInt16BE(0, 4);            // questions
  header.writeUInt16BE(1, 6);            // answers
  header.writeUInt16BE(0, 8);            // authority
  header.writeUInt16BE(0, 10);           // additional

  const nameBuf = encodeName(name);
  const rdata = Buffer.from(ip.split(".").map((n) => parseInt(n, 10)));
  const tail = Buffer.alloc(10);
  tail.writeUInt16BE(TYPE_A, 0);
  // Cache-flush tells listeners to drop any older record for this name, which
  // is what makes a changed IP propagate instead of lingering.
  tail.writeUInt16BE(CLASS_IN | FLAG_CACHE_FLUSH, 2);
  tail.writeUInt32BE(unicast ? 10 : TTL_SECONDS, 4);
  tail.writeUInt16BE(4, 8);

  return Buffer.concat([header, nameBuf, tail, rdata]);
}

export async function startMdnsResponder({ hostname = "silencio", port = 4000 } = {}) {
  const fqdn = `${hostname}.local`;

  // Re-checked on every announce, never cached for the life of the process.
  //
  // This originally resolved the address once at startup. When the PC's DHCP
  // lease moved — which on this network happens whenever the router is
  // reconfigured — the responder kept confidently announcing the old address.
  // That is worse than the hardcoded IP this was meant to replace: a stale
  // constant fails visibly, while a name that resolves to the wrong host looks
  // like it is working right up until nothing arrives.
  const firstProbe = await primaryLanAddress();
  let address = isRealLanAddress(firstProbe) ? firstProbe : guessLanAddress();

  if (!address) {
    console.warn("mDNS: no usable LAN address found — devices must use a fixed IP.");
    return { ok: false, fqdn, address: null, stop() {} };
  }

  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  let announceTimer = null;
  let closed = false;

  socket.on("error", (err) => {
    // Port 5353 is often already held by another responder (Bonjour, a printer
    // utility). That is not fatal for the rest of the backend, so say so and
    // carry on rather than taking the server down.
    console.warn(`mDNS: responder unavailable (${err.message}). Devices must use a fixed IP.`);
    try { socket.close(); } catch {}
  });

  socket.on("message", (msg, rinfo) => {
    if (msg.length < 12) return;
    let questions;
    try { questions = msg.readUInt16BE(4); } catch { return; }
    if (questions < 1) return;

    let offset = 12;
    for (let q = 0; q < questions; q++) {
      const decoded = decodeName(msg, offset);
      if (!decoded) return;
      offset = decoded.offsetAfter;
      if (offset + 4 > msg.length) return;
      const qtype = msg.readUInt16BE(offset);
      const qclassRaw = msg.readUInt16BE(offset + 2);
      offset += 4;

      if (process.env.MDNS_DEBUG) {
        console.log(`mDNS query from ${rinfo.address}: name="${decoded.name}" qtype=${qtype} qclass=0x${qclassRaw.toString(16)}`);
      }

      // Top bit of qclass is the unicast-response request, not part of the class.
      const wantsUnicast = Boolean(qclassRaw & 0x8000);

      if (qtype !== TYPE_A) continue;
      if (decoded.name.toLowerCase() !== fqdn.toLowerCase()) continue;

      const reply = buildAnswer(fqdn, address, { unicast: wantsUnicast });
      if (wantsUnicast) {
        socket.send(reply, rinfo.port, rinfo.address);
      } else {
        socket.send(reply, MDNS_PORT, MDNS_ADDR);
      }
    }
  });

  await new Promise((resolve) => {
    socket.bind({ port: MDNS_PORT, address: "0.0.0.0" }, () => {
      try {
        socket.addMembership(MDNS_ADDR);
        socket.setMulticastTTL(255);
        socket.setMulticastLoopback(true);
      } catch (e) {
        console.warn(`mDNS: could not join multicast group (${e.message}).`);
      }
      resolve();
    });
  });

  // Announce unprompted as well as on request. A device that boots before the
  // server does would otherwise wait for its own query to time out first.
  const announce = () => {
    if (closed || !address) return;
    try { socket.send(buildAnswer(fqdn, address), MDNS_PORT, MDNS_ADDR); } catch {}
  };

  // Pick up address changes and tell the network immediately. The cache-flush
  // bit on the record makes listeners drop the previous answer rather than
  // holding both until the old one expires.
  const refresh = async () => {
    if (closed) return;
    const probed = await primaryLanAddress();
    // Keep the current answer rather than switching to a virtual adapter that
    // no device on the network can reach.
    const found = isRealLanAddress(probed) ? probed : guessLanAddress();
    if (found && found !== address) {
      console.log(`mDNS: address changed ${address} -> ${found}; re-announcing "${fqdn}"`);
      address = found;
      announce();
      setTimeout(announce, 250);   // twice, in case the first is lost
    }
    announce();
  };

  announce();
  setTimeout(announce, 1000);
  announceTimer = setInterval(refresh, 15000);
  if (announceTimer.unref) announceTimer.unref();

  console.log(`mDNS: answering "${fqdn}" with ${address} (devices can use http://${fqdn}:${port})`);

  return {
    ok: true,
    fqdn,
    // A getter, not a snapshot — the address changes while this is running.
    get address() { return address; },
    stop() {
      closed = true;
      if (announceTimer) clearInterval(announceTimer);
      try { socket.close(); } catch {}
    },
  };
}
