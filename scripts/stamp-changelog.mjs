// prepublishOnly: dates this version's "(unreleased)" CHANGELOG heading, so a published release never says unreleased.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
if (existsSync("CHANGELOG.md")) {
  const day = new Date().toISOString().slice(0, 10);
  const text = readFileSync("CHANGELOG.md", "utf8");
  writeFileSync("CHANGELOG.md", text.replace(`## ${version} (unreleased)`, `## ${version} (${day})`));
}
