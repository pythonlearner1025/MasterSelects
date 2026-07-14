# Vendored: screen-studio-effects

This directory is a verbatim vendored copy of the **screen-studio-effects**
library (https://github.com/pythonlearner1025/Screen-Studio-Effects), MIT
licensed.

It contains only the core, dependency-free math — spring-mass-damper physics,
cursor smoothing, auto-zoom segment detection, and the per-frame zoom evaluator.
No files here import anything from MasterSelects; the bridge that adapts these
algorithms to the timeline lives in `../AutoZoomService.ts`.

Because the upstream package ships its build in `dist/` (not published as a
resolvable dependency in this workspace), the TypeScript source is vendored
directly so it type-checks and bundles through Vite like the rest of `src/`.

If you update this copy, re-copy the files from upstream `src/` unchanged and
keep the adaptation logic in `AutoZoomService.ts`.

The algorithms are themselves ported from [Cap](https://github.com/CapSoftware/Cap).
