# Contract Baseline benchmarks

`baseline-provider.bench.ts` measures compatibility-provider overhead separately from runtime rendering. This separation is intentional: registry history is build tooling and must never become a plugin render/startup dependency.

The captured Slice 16 run (`results/slice16-current.json`) measured:

- 10,000 no-provider/no-baseline resolutions: **7.307 ms**
- simulated unavailable registry with a 25 ms configured timeout: **26.179 ms**
- result: development continued with an `unavailable` attempt instead of blocking

Run from a normal workspace install with:

```bash
npm --workspace @plugmatica/plugin-build run benchmark:baseline
```
