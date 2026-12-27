// Writes the first example of each README to a file that can be run. Usage: node readme.mjs <language> <file>
import { readFileSync, writeFileSync } from "node:fs";

const [language, file] = process.argv.slice(2);
const readmes = { js: "js/tabkoala", python: "python/tabkoala", csharp: "csharp", java: "java", go: "go" };
const readme = readFileSync(new URL(`../${readmes[language]}/README.md`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
let code = readme.match(new RegExp(`\`\`\`${language}\n(.*?)\`\`\``, "s"))[1];
// The Java example is the body of a method.
if (language === "java") {
  const lines = code.split("\n");
  const imports = lines.filter((line) => line.startsWith("import ")).join("\n");
  const body = lines.filter((line) => !line.startsWith("import ")).join("\n");
  code = `${imports}\n\npublic class Readme {\n  public static void main(String[] args) {\n${body}\n  }\n}\n`;
}
writeFileSync(file, code);
