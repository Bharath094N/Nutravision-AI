const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withInfoPlist, withDangerousMod } = require("@expo/config-plugins");

/**
 * Configure Android & iOS Transport Security cleanly:
 * - Production & staging builds: strict HTTPS-only (<base-config cleartextTrafficPermitted="false" /> and no NSAllowsLocalNetworking).
 * - Development builds: permit local/LAN HTTP endpoints configured dynamically on-device, while keeping debug manifests separate.
 */
module.exports = function withCleartextTraffic(config) {
  const appEnv = (process.env.EXPO_PUBLIC_APP_ENV || "development").trim();
  const isDev = appEnv === "development";

  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults?.manifest?.application?.[0];
    if (app) {
      delete app.$["android:usesCleartextTraffic"];
      app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    }
    return cfg;
  });

  config = withInfoPlist(config, (cfg) => {
    if (isDev) {
      cfg.modResults.NSAppTransportSecurity = {
        NSAllowsArbitraryLoads: false,
        NSAllowsLocalNetworking: true,
      };
    } else {
      delete cfg.modResults.NSAppTransportSecurity;
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const root = cfg.modRequest.platformProjectRoot;
      const mainXmlDir = path.join(root, "app", "src", "main", "res", "xml");
      const debugXmlDir = path.join(root, "app", "src", "debug", "res", "xml");
      fs.mkdirSync(mainXmlDir, { recursive: true });
      fs.mkdirSync(debugXmlDir, { recursive: true });

      const mainXml = isDev
        ? `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n    <base-config cleartextTrafficPermitted="true" />\n</network-security-config>\n`
        : `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n    <base-config cleartextTrafficPermitted="false" />\n</network-security-config>\n`;

      const debugXml = `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n    <base-config cleartextTrafficPermitted="true" />\n</network-security-config>\n`;

      fs.writeFileSync(path.join(mainXmlDir, "network_security_config.xml"), mainXml, "utf8");
      fs.writeFileSync(path.join(debugXmlDir, "network_security_config.xml"), debugXml, "utf8");
      return cfg;
    },
  ]);

  return config;
};
