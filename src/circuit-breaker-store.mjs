import fs from "node:fs";
import path from "node:path";

/** Atomic JSON persistence for the circuit-breaker latch. Use a durable volume. */
export class FileCircuitBreakerStore {
  constructor(filePath) {
    if (typeof filePath !== "string" || !filePath.trim()) throw new TypeError("A persistent breaker state path is required");
    this.filePath = path.resolve(filePath);
  }
  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (parsed.version !== 1 || typeof parsed.halted !== "boolean" ||
          !Number.isInteger(parsed.consecutiveReverts) || parsed.consecutiveReverts < 0 ||
          (parsed.reason !== null && typeof parsed.reason !== "string")) {
        throw new Error("Invalid persisted circuit-breaker state");
      }
      return parsed;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw new Error(`Cannot safely load persisted circuit-breaker state: ${error.message}`);
    }
  }
  save(state) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ version:1, ...state }) + "\n", { encoding:"utf8", mode:0o600, flag:"w" });
    fs.renameSync(temp, this.filePath);
  }
}
