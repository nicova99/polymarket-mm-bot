import { CONFIG } from "./config";
import { createClient } from "./clob";
import { BookPool } from "./bookPool";
import { MMStrategy } from "./strategy_mm";
import { TestingReporter } from "./testingReporter";
import { MarketManager } from "./marketManager";
import { log } from "./logger";

async function main() {
  log.info(`START mode=${CONFIG.MODE} dry=${CONFIG.DRY_RUN ? 1 : 0} refresh_ms=${CONFIG.REFRESH_MS}`);

  const client = await createClient();
  log.info("CLIENT ready");

  const mm = new MarketManager();

  let pool = new BookPool([]);
  let strat = new MMStrategy(client, pool, []);
  let reporter = new TestingReporter([]);

  let currentSlug: string | null = null;

  // refresca mercado cada 10s
  setInterval(async () => {
    try {
      const active = await mm.refresh();
      if (active.slug !== currentSlug) {
        currentSlug = active.slug;
        const tokenIds = [active.tokenIds[0], active.tokenIds[1]];

        pool.setTokens(tokenIds);
        strat.setTokens(tokenIds);

        reporter.setTokens(tokenIds, currentSlug);

        // conectar callback de quotes (sin crear objetos nuevos)
        // (por eso el strategy ya existe; el reporter también)
        (strat as any).onQuote = (q: any) => reporter.onQuote(q);

        log.info(`ROUND slug=${currentSlug} tokens=${tokenIds.map((t) => t.slice(0, 6) + ".." + t.slice(-4)).join(",")}`);
      }
    } catch (e) {
      log.error("Market refresh error", String(e));
    }
  }, 10_000);

  // poll book 1s
  setInterval(async () => {
    try {
      await pool.pollOnce();
      reporter.onSnapshot();
    } catch (e) {
      log.error("Book poll error", String(e));
    }
  }, 1000);

  // tick estrategia
  setInterval(async () => {
    try {
      await strat.tick();
    } catch (e) {
      log.error("Tick error", String(e));
    }
  }, CONFIG.REFRESH_MS);

  // heartbeat cada 10s
  setInterval(() => {
    reporter.heartbeat();
  }, 10_000);

  // summary cada 60s
  setInterval(() => {
    reporter.summary();
  }, 60_000);

  process.on("SIGINT", () => {
    log.info("Stopping... printing final report");
    reporter.finalReport();
    process.exit(0);
  });
}

main().catch((e) => {
  log.error("Fatal", String(e));
  process.exit(1);
});
