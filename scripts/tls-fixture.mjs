import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dir, ip, cfg } from "./fixture.mjs";

// Trust is scoped to the local test process. Nothing is installed in Keychain.
export function tlsConfig() {
  const key = dir + "/test.key",
    cert = dir + "/test.crt",
    conf = dir + "/tls.conf";
  writeFileSync(
    conf,
    "[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=v3\n[dn]\nCN=" +
      ip +
      "\n[v3]\nsubjectAltName=IP:" +
      ip +
      "\nbasicConstraints=critical,CA:true\n",
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-days",
      "1",
      "-keyout",
      key,
      "-out",
      cert,
      "-config",
      conf,
    ],
    { stdio: "ignore" },
  );
  return { ...cfg, pilot: false, domain: ip, key, cert };
}
