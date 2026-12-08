import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { sourceDateFromEpoch } from './src/rb09-ui-model.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const packageVersion = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).version;

function resolveSourceDate(){
 const supplied=process.env.SOURCE_DATE_EPOCH;
 if(supplied!==undefined&&supplied!==''){
  const value=sourceDateFromEpoch(supplied);
  if(!value)throw Error('Invalid SOURCE_DATE_EPOCH');
  return value;
 }
 try{return sourceDateFromEpoch(execFileSync('git',['show','-s','--format=%ct','HEAD'],{cwd:new URL('.',import.meta.url),encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim());}
 catch{return null;} // Source export without attested metadata: never use the wall clock.
}
export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(packageVersion),
    // Commit-derived UTC source date, or explicit reproducible-build metadata.
    __APP_BUILD_DATE__: JSON.stringify(resolveSourceDate()),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
