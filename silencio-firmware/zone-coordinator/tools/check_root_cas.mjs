// Checks that an HTTPS server is trusted by the coordinator's built-in roots
// (src/root_cas.h), BEFORE you flash and wonder why it says "certificate
// verify failed".
//
//   node tools/check_root_cas.mjs your-app.up.railway.app
//
// Reads the certificates out of root_cas.h the way the compiler sees them
// (adjacent string literals joined, \n turned into newlines) and connects with
// ONLY those as trusted roots. TRUSTED = the coordinator will accept it.
// REJECTED = add that host's root to WANTED in gen_root_cas.mjs and re-run it.
import fs from "node:fs";
import tls from "node:tls";
import path from "node:path";
import { fileURLToPath } from "node:url";

const host = (process.argv[2] || "")
  .replace(/^https?:\/\//, "")
  .replace(/\/.*$/, "");
if (!host) {
  console.error("usage: node tools/check_root_cas.mjs <host>   e.g. your-app.up.railway.app");
  process.exit(2);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const header = fs.readFileSync(path.join(here, "..", "src", "root_cas.h"), "utf8");
const literals = [...header.matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*$/gm)].map((m) => m[1]);
const roots = literals
  .join("")
  .replace(/\\n/g, "\n")
  .split(/(?=-----BEGIN CERTIFICATE-----)/)
  .filter((s) => s.includes("BEGIN"));
console.log(`built-in roots: ${roots.length}`);

const socket = tls.connect({ host, port: 443, servername: host, ca: roots, timeout: 10000 }, () => {
  let c = socket.getPeerCertificate(true);
  const leaf = c;
  while (c.issuerCertificate && c.issuerCertificate !== c) c = c.issuerCertificate;
  console.log(`${host}: ${socket.authorized ? "TRUSTED" : "REJECTED"}`);
  console.log(`  chain ends at : ${c.subject?.CN}`);
  console.log(`  server cert   : valid until ${leaf.valid_to}`);
  socket.end();
  process.exit(socket.authorized ? 0 : 1);
});
socket.on("error", (e) => {
  console.log(`${host}: REJECTED (${e.code || e.message})`);
  console.log("  The coordinator would fail with 'certificate verify failed'.");
  process.exit(1);
});
socket.on("timeout", () => {
  console.log(`${host}: no answer in 10 s - is the address right and the service running?`);
  process.exit(1);
});
