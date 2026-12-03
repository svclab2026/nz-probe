const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");
const { spawn } = require("child_process");
const AdmZip = require("adm-zip");

const SERVER = process.env.NZ_SERVER || "natde5.bytevirt.net:16052";
const SECRET = process.env.NZ_CLIENT_SECRET || "7EdcmRROQzIaZWBVjwS7Yci72XuLONbk";
const TLS = String(process.env.NZ_TLS || "false") === "true";
const DIR = process.env.NZ_DIR || "/tmp/nz";
const BIN = path.join(DIR, "nezha-agent");
const CFG = path.join(DIR, "config.yml");
const ARCH = process.arch === "arm64" ? "arm64" : process.arch === "ia32" ? "386" : "amd64";
const URL = `https://github.com/nezhahq/agent/releases/latest/download/nezha-agent_linux_${ARCH}.zip`;

function fetch(url, dest, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error("too many redirects"));
    https.get(url, { headers: { "User-Agent": "nz-probe" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetch(res.headers.location, dest, depth + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("HTTP " + res.statusCode));
      }
      const f = fs.createWriteStream(dest);
      res.pipe(f);
      f.on("finish", () => f.close(() => resolve(dest)));
      f.on("error", reject);
    }).on("error", reject);
  });
}

function writeConfig() {
  const cfg = [
    `server: ${SERVER}`,
    `client_secret: ${SECRET}`,
    `tls: ${TLS}`,
    `disable_auto_update: true`,
    `disable_force_update: true`,
    `report_delay: 4`,
    ""
  ].join("\n");
  fs.writeFileSync(CFG, cfg);
}

function runAgent() {
  try { writeConfig(); } catch (e) { console.log("cfg error", e.message); }
  console.log("starting agent", BIN, "->", SERVER, "tls=" + TLS);
  const child = spawn(BIN, ["-c", CFG], { stdio: "inherit" });
  child.on("error", (e) => console.log("agent spawn error", e.message));
  child.on("exit", (code, sig) => {
    console.log("agent exited", code, sig);
    setTimeout(runAgent, 15000);
  });
}

async function ensureAgent() {
  fs.mkdirSync(DIR, { recursive: true });
  if (!fs.existsSync(BIN)) {
    const zip = path.join(DIR, "agent.zip");
    console.log("downloading", URL);
    await fetch(URL, zip);
    new AdmZip(zip).extractAllTo(DIR, true);
    try { fs.unlinkSync(zip); } catch (e) {}
  }
  fs.chmodSync(BIN, 0o755);
  runAgent();
}

ensureAgent().catch((e) => {
  console.log("ensureAgent failed", e.message);
  setTimeout(() => ensureAgent().catch((x) => console.log("retry failed", x.message)), 20000);
});

const handler = (req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("nz-probe alive\n");
};
const ports = [...new Set([process.env.PORT, 3000, 80, 8080].filter(Boolean))];
for (const port of ports) {
  try {
    const srv = http.createServer(handler);
    srv.on("error", (e) => console.log("listen fail", port, e.message));
    srv.listen(port, () => console.log("listening", port, "pid", process.pid));
  } catch (e) {
    console.log("listen exception", port, e.message);
  }
}

