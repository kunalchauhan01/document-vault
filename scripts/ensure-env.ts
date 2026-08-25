/**
 * Creates `.env` from `.env.example` when it is missing.
 *
 * `.env` is gitignored, but Prisma needs DATABASE_URL to exist before `bun run gendb`
 * will run. Without this, the documented one-command setup would fail on a fresh clone.
 * It never overwrites an existing `.env`.
 */
import { copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = `${root}.env`;
const template = `${root}.env.example`;

if (existsSync(target)) {
  console.info("[ensure-env] .env already exists, leaving it untouched.");
} else if (existsSync(template)) {
  copyFileSync(template, target);
  console.info("[ensure-env] created .env from .env.example");
} else {
  console.warn("[ensure-env] .env.example not found; skipping.");
}
