import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
export const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

export function need(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export function setOutput(name, value) {
  console.log(`${name}=${value}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

export function addSummary(markdown) {
  console.log(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

export async function runCommand(commands) {
  const name = process.argv[2];
  try {
    if (!Object.hasOwn(commands, name)) throw new Error(`unknown command "${name}"; use one of: ${Object.keys(commands).join(", ")}`);
    await commands[name]();
  } catch (e) {
    const message = String(e.message || e);
    if (process.env.GITHUB_ACTIONS) {
      console.log(`::error::${message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
      addSummary(`\n### Stopped\n\n${message}\n`);
    } else console.error(message);
    process.exitCode = 1;
  }
}
