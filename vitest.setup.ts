import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/dom";

// How long findBy… and waitFor keep looking. The 1 s default failed the first dashboard test on a busy machine
// (2026-12-31), like the test limits in vitest.config.ts. Something that never appears still fails.
configure({ asyncUtilTimeout: 5_000 });
