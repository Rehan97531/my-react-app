const baseUrl = (process.env.PERF_BASE_URL || 'http://127.0.0.1:5001').replace(/\/$/, '');
const iterations = Math.max(1, Math.min(Number(process.env.PERF_ITERATIONS) || 40, 500));
const concurrency = Math.max(1, Math.min(Number(process.env.PERF_CONCURRENCY) || 5, 20));
const maxP95 = Math.max(100, Number(process.env.PERF_MAX_P95_MS) || 1500);

if (!['localhost', '127.0.0.1', '::1'].includes(new URL(baseUrl).hostname) && process.env.ALLOW_REMOTE_PERF !== '1') {
  console.error('Refusing to load-test a remote server. Set ALLOW_REMOTE_PERF=1 only when you have authorization and a safe test window.');
  process.exit(1);
}

const jobs = [
  ...Array.from({ length: iterations }, () => '/api/health'),
  ...Array.from({ length: iterations }, () => '/api/products')
];
const durations = [];
let cursor = 0;
let failures = 0;

async function worker() {
  while (cursor < jobs.length) {
    const path = jobs[cursor++];
    const started = performance.now();
    try {
      const response = await fetch(baseUrl + path, { signal: AbortSignal.timeout(10_000) });
      await response.arrayBuffer();
      durations.push({ path, ms: performance.now() - started });
      if (!response.ok) failures += 1;
    } catch (error) {
      failures += 1;
      durations.push({ path, ms: performance.now() - started, error: error.message });
    }
  }
}

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] || 0;
}

(async () => {
  const started = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsed = performance.now() - started;
  for (const endpoint of ['/api/health', '/api/products']) {
    const samples = durations.filter(item => item.path === endpoint && !item.error).map(item => item.ms).sort((a, b) => a - b);
    if (!samples.length) {
      console.log(`${endpoint}: no successful responses`);
      continue;
    }
    console.log(`${endpoint}: ${samples.length} requests · p50 ${percentile(samples, .50).toFixed(1)} ms · p95 ${percentile(samples, .95).toFixed(1)} ms · max ${samples[samples.length - 1].toFixed(1)} ms`);
  }
  console.log(`Total: ${jobs.length} requests, concurrency ${concurrency}, ${failures} failures, ${(jobs.length / (elapsed / 1000)).toFixed(1)} requests/sec`);
  const productP95 = durations.filter(item => item.path === '/api/products' && !item.error).map(item => item.ms).sort((a, b) => a - b);
  if (failures || !productP95.length || percentile(productP95, .95) > maxP95) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
