import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';

/**
 * Injects Vite hashed JS/CSS chunks and Rapier `.wasm` assets into built `sw.js`
 * so offline PWA reloads (`context.setOffline(true)`) render the full app cleanly.
 */
function modulusSwPrecachePlugin(): Plugin {
  return {
    name: 'modulus-sw-precache',
    apply: 'build',
    writeBundle(options, bundle) {
      const outDir = options.dir;
      if (!outDir) return;
      const indexPath = path.join(outDir, 'index.html');
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(indexPath) || !fs.existsSync(swPath)) return;

      const precacheUrls = new Set<string>(['/', '/index.html', '/manifest.json']);
      for (const fileName of Object.keys(bundle)) {
        if (/\.(js|css|wasm|png|svg|json|woff2?)$/i.test(fileName) && fileName !== 'sw.js') {
          precacheUrls.add(`/${fileName.replace(/^\/+/, '')}`);
        }
      }

      const sorted = Array.from(precacheUrls).sort();
      const hash = crypto
        .createHash('sha256')
        .update(sorted.join('\n'))
        .digest('hex')
        .slice(0, 10);

      const rawSw = fs.readFileSync(swPath, 'utf8');
      const injectedSw = rawSw
        .replace('/*__MODULUS_PRECACHE_MANIFEST__*/[]', JSON.stringify(sorted))
        .replace('/*__MODULUS_CACHE_NAME__*/modulus-static-v2', `modulus-static-v2-${hash}`);
      fs.writeFileSync(swPath, injectedSw, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cloudflare(),
    modulusSwPrecachePlugin(),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
