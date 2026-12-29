// The layout sliders' limits (limits.ts), apart from the case build so they come back while a build runs. The newest design wins.
import Module from 'manifold-3d';
import wasm from 'manifold-3d/manifold.wasm?url';
import { limits } from './limits';
import type { Design } from './state';

const ready = Module({ locateFile: () => wasm }).then(m => (m.setup(), m));
let latest = 0;
onmessage = async (e: MessageEvent<{ n: number; p: Design }>) => {
  const { n, p } = e.data, m = await ready;
  latest = n;
  const lim = await limits(m, p, () => latest !== n);
  if (lim) postMessage({ n, lim });
};
